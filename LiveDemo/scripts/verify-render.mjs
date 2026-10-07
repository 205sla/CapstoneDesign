import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

/** Pixel regression check for this blank level's white text. Not OCR; inspect Korean PNGs too. */
export async function verifyRender(report) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const jobs = report.results.filter((result) => result.test === 'HTTP -> WebSocket -> Unreal -> ACK');
    const expiration = report.results.find((result) => result.test === '10-second display then screen cleared');
    const images = jobs.map((job, i) => ({ path: job.screenshot, expected: i + 1 }));
    images.push({ path: expiration.screenshot, expected: 4 }, { path: expiration.cleared_screenshot, expected: 0 });
    for (const image of images) {
      const encoded = (await readFile(image.path)).toString('base64');
      image.bands = await page.evaluate(async (base64) => {
        const img = new Image(); img.src = `data:image/png;base64,${base64}`; await img.decode();
        const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, img.width, img.height);
        const bands = [];
        let lastInk = -100;
        for (let y = 30; y < img.height; y++) {
          let ink = 0;
          for (let x = 20; x < img.width - 20; x++) {
            const p = (y * img.width + x) * 4;
            if (data[p] > 160 && data[p + 1] > 160 && data[p + 2] > 160) ink++;
          }
          if (ink < 8) continue;
          // Korean glyphs can contain 6-8 empty pixel rows within the same text line.
          if (y - lastInk > 10) bands.push({ top: y, bottom: y });
          bands.at(-1).bottom = y; lastInk = y;
        }
        return bands;
      }, encoded);
      assert.equal(image.bands.length, image.expected, `Visible text rows in ${image.path}: ${JSON.stringify(image.bands)}`);
    }
    return images;
  } finally { await browser.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = fileURLToPath(new URL('../../Saved/GPTLiveDemo/unreal-report.json', import.meta.url));
  const images = await verifyRender(JSON.parse(await readFile(path, 'utf8')));
  console.log(`PASS pixel regression: ${images.length} actual Unreal screenshots`);
}
