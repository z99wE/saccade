// Records a clean, automated walkthrough of Saccade using Playwright.
// Usage:
//   npm install -D playwright && npx playwright install chromium
//   node scripts/record-demo.mjs [url]
// Default URL: https://saccade.festiya.workers.dev (or http://127.0.0.1:8787)

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'demo-video');
const TARGET_URL = process.argv[2] ?? 'https://saccade.festiya.workers.dev';

mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: OUT_DIR, size: { width: 1280, height: 800 } },
});

const page = await context.newPage();
console.log(`Recording demo from ${TARGET_URL}...`);
await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

// Scroll to Skin Check Reality Check & click through the 3 clinical cases
const rc = page.locator('#reality-check');
if (await rc.count()) {
  await rc.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  const tabs = page.locator('#rc-tabs button');
  const count = await tabs.count();
  for (let i = 0; i < count; i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(1400);
  }
}

// Visit Benchmark & Leaderboard sections
for (const hash of ['#/benchmark', '#/leaderboard', '#/run']) {
  await page.locator(`.top-nav a[href="${hash}"]`).first().click();
  await page.waitForTimeout(2000);
}

await context.close();
await browser.close();
console.log(`Demo video saved in ${OUT_DIR}/`);
