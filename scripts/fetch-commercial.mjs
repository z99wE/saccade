// Fetches 5,000 commercially licensable colon-cancer pathology images
// from MedMNIST v2 PathMNIST (CC BY 4.0) on Zenodo into public/commercial/pathmnist/
// and writes public/commercial-tasks.json.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, '.cache');
const OUT_DIR = join(ROOT, 'public/commercial/pathmnist');
const NPZ_PATH = join(CACHE_DIR, 'pathmnist.npz');
const URL = 'https://zenodo.org/records/10519652/files/pathmnist.npz?download=1';
const TARGET_COUNT = parseInt(process.env.COMMERCIAL_COUNT ?? '10000', 10);

mkdirSync(CACHE_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

if (!existsSync(NPZ_PATH)) {
  console.log(`Downloading PathMNIST (CC BY 4.0) from Zenodo...`);
  execFileSync('curl', ['-L', '-o', NPZ_PATH, URL], { stdio: 'inherit' });
}

console.log(`Extracting ${TARGET_COUNT} images to ${OUT_DIR}...`);
const py = `
import json, os, numpy as np
from PIL import Image

data = np.load(${JSON.stringify(NPZ_PATH)})
imgs = np.concatenate([data['test_images'], data['val_images']], axis=0)
labels = np.concatenate([data['test_labels'].flatten(), data['val_labels'].flatten()], axis=0)
n = min(${TARGET_COUNT}, len(imgs))

classes = {
  0: "adipose", 1: "background", 2: "debris", 3: "lymphocytes",
  4: "mucus", 5: "smooth muscle", 6: "normal colon mucosa",
  7: "cancer-associated stroma", 8: "colorectal adenocarcinoma epithelium"
}

tasks = []
for i in range(n):
  fname = f"path_{i:05d}.png"
  out_p = os.path.join(${JSON.stringify(OUT_DIR)}, fname)
  if not os.path.exists(out_p):
    Image.fromarray(imgs[i]).resize((64, 64), Image.NEAREST).save(out_p, optimize=True)
  lbl = int(labels[i])
  is_cancer = lbl in (7, 8)
  tasks.append({
    "id": f"pm_{i:05d}",
    "type": "triage",
    "question": "Does this colon tissue patch show cancer or cancer-associated stroma? Answer yes or no.",
    "answer": "yes" if is_cancer else "no",
    "images": [f"/commercial/pathmnist/{fname}"],
    "meta": {"source": "MedMNIST-PathMNIST", "license": "CC-BY-4.0", "dx": classes[lbl]}
  })

with open(${JSON.stringify(join(ROOT, 'public/commercial-tasks.json'))}, "w") as f:
  json.dump({"license": "CC-BY-4.0", "count": len(tasks), "tasks": tasks}, f)
print(f"Done: {len(tasks)} commercial cancer tasks written.")
`;

execFileSync('python3', ['-c', py], { stdio: 'inherit' });
