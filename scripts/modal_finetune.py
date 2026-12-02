# Saccade reference-model fine-tune on Modal.
#
# What this does (one command, uses Modal free credits):
#   python3 -m modal run scripts/modal_finetune.py
#
# 1. render  — runs the SAME deterministic generator the app uses
#              (scripts/render-synthetic-dataset.mjs, plain Node) inside the
#              container and writes N labeled PNGs + train.jsonl to a Volume.
#              No dataset download: the images are generated on the machine
#              that trains on them.
# 2. train   — LoRA fine-tune of Qwen/Qwen2-VL-2B-Instruct on the rendered
#              tasks (chat-style SFT: image + question -> one-word/number).
# 3. eval    — accuracy on a held-out slice of fresh seeds, per skill type,
#              written to /vol/eval.json.
#
# Output: /vol/adapter (LoRA weights) + /vol/eval.json — both on a Modal
# Volume that survives across runs. Download with:
#   modal volume get saccade-finetune /adapter <local-dir>

import json
import modal

app = modal.App("saccade-finetune")

volume = modal.Volume.from_name("saccade-finetune", create_if_missing=True)

N_TRAIN = 6000
N_EVAL = 240
EPOCHS = 2
BASE_MODEL = "Qwen/Qwen2-VL-2B-Instruct"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("nodejs")
    .pip_install(
        "torch==2.5.1",
        "transformers==4.46.3",
        "peft==0.13.2",
        "accelerate==1.1.1",
        "pillow==11.0.0",
        "qwen-vl-utils==0.0.8",
        "huggingface_hub",
    )
    .add_local_dir(
        "/Users/souvikchakraborty/shippa/imaginativ/scripts",
        remote_path="/repo/scripts",
    )
    .add_local_dir(
        "/Users/souvikchakraborty/shippa/imaginativ/public/synthetic.mjs",
        remote_path="/repo/public/synthetic.mjs",
    )
)


@app.function(image=image, gpu="A10G", timeout=3 * 3600, volumes={"/vol": volume})
def render_and_train():
    import subprocess, os, glob, random

    os.makedirs("/vol/dataset/images", exist_ok=True)

    # ---------- 1. render ----------
    if not os.path.exists("/vol/dataset/train.jsonl"):
        subprocess.run(
            ["node", "/repo/scripts/render-synthetic-dataset.mjs",
             str(N_TRAIN + N_EVAL), "/vol/dataset"],
            check=True,
        )
    rows = [json.loads(l) for l in open("/vol/dataset/train.jsonl")]
    random.Random(0).shuffle(rows)
    eval_rows, train_rows = rows[:N_EVAL], rows[N_EVAL:]
    print(f"dataset: {len(train_rows)} train / {len(eval_rows)} eval")

    # ---------- 2. train (LoRA SFT) ----------
    import torch
    from PIL import Image
    from peft import LoraConfig, get_peft_model
    from transformers import (
        AutoProcessor, AutoModelForVision2Seq, Trainer, TrainingArguments,
    )

    processor = AutoProcessor.from_pretrained(BASE_MODEL, min_pixels=256 * 28 * 28, max_pixels=512 * 28 * 28)

    class SFT(torch.utils.data.Dataset):
        def __init__(self, rows, root):
            self.rows, self.root = rows, root
        def __len__(self):
            return len(self.rows)
        def __getitem__(self, i):
            r = self.rows[i]
            img = Image.open(os.path.join(self.root, r["image"])).convert("RGB")
            messages = [{"role": "user", "content": [
                {"type": "image"}, {"type": "text", "text": r["question"]}]}]
            prompt = processor.apply_chat_template(messages, add_generation_prompt=True)
            inputs = processor(text=prompt, images=img, return_tensors="pt")
            tgt = processor.tokenizer(
                r["answer"] + processor.tokenizer.eos_token,
                truncation=True, max_length=16, return_tensors="pt",
            )
            labels = tgt.input_ids
            labels[labels == processor.tokenizer.pad_token_id] = -100
            inputs["labels"] = labels
            return {k: v.squeeze(0) for k, v in inputs.items()}

    model = AutoModelForVision2Seq.from_pretrained(
        BASE_MODEL, torch_dtype=torch.bfloat16, device_map="auto",
    )
    lora = LoraConfig(
        r=16, lora_alpha=32, lora_dropout=0.05, bias="none",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, lora)
    model.print_trainable_parameters()

    args = TrainingArguments(
        output_dir="/vol/ckpt",
        per_device_train_batch_size=4,
        gradient_accumulation_steps=4,
        num_train_epochs=EPOCHS,
        learning_rate=1e-4,
        bf16=True,
        logging_steps=25,
        save_strategy="no",
        report_to=[],
        remove_unused_columns=False,
        dataloader_num_workers=4,
    )

    def collate(batch):
        keys = batch[0].keys()
        out = {}
        for k in keys:
            seqs = [b[k] for b in batch]
            if k == "labels":
                out[k] = torch.nn.utils.rnn.pad_sequence(seqs, batch_first=True, padding_value=-100)
            else:
                out[k] = torch.nn.utils.rnn.pad_sequence(seqs, batch_first=True, padding_value=0)
        return out

    trainer = Trainer(model=model, args=args, train_dataset=SFT(train_rows, "/vol/dataset"),
                      data_collator=collate)
    trainer.train()

    model.save_pretrained("/vol/adapter")
    processor.save_pretrained("/vol/adapter")
    print("adapter saved -> /vol/adapter")

    # ---------- 3. eval ----------
    model.eval()
    from collections import defaultdict
    score = defaultdict(lambda: [0, 0])
    for r in eval_rows:
        img = Image.open(os.path.join("/vol/dataset", r["image"])).convert("RGB")
        messages = [{"role": "user", "content": [
            {"type": "image"}, {"type": "text", "text": r["question"]}]}]
        prompt = processor.apply_chat_template(messages, add_generation_prompt=True)
        inputs = processor(text=prompt, images=img, return_tensors="pt").to(model.device)
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=8, do_sample=False)
        text = processor.tokenizer.decode(out[0][inputs.input_ids.shape[1]:], skip_special_tokens=True).strip().lower()
        ok = (text == str(r["answer"]).lower()) or (
            r["type"] == "extent" and text[:6].replace('.', '').isdigit()
            and abs(float(''.join(c for c in text if c.isdigit() or c == '.')[:6] or 1e9) - float(r["answer"])) <= 5
        )
        score[r["type"]][1] += 1
        score[r["type"]][0] += int(ok)
    eval_out = {k: {"correct": v[0], "total": v[1]} for k, v in score.items()}
    json.dump(eval_out, open("/vol/eval.json", "w"), indent=1)
    print("eval:", json.dumps(eval_out))


@app.function(image=image, timeout=3600, volumes={"/vol": volume})
def status():
    import os, json
    out = {"adapter": os.path.exists("/vol/adapter"), "eval": None}
    if os.path.exists("/vol/eval.json"):
        out["eval"] = json.load(open("/vol/eval.json"))
    print(json.dumps(out, indent=1))
