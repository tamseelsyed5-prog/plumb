// Draws every icon from one shape. Run `pnpm icons` after changing it.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const OUT = new URL('../apps/web/public/icons/', import.meta.url);
const [PAPER, INK] = ['#0f1011', '#eceded'];

/** The mark on a 64-unit tile: a string from the top edge and a bob that is also a candle. */
const mark = (color, scale = 1) => {
  const at = `translate(${32 - 32 * scale} ${32 - 32 * scale}) scale(${scale})`;
  // The string always starts beyond the edge, however small the bob is drawn.
  return `<g transform="${at}" fill="${color}"><path d="M30.200-64h3.600v88h-3.600z"/><path d="M21.500 22h21v15.500L32 55 21.500 37.500z"/></g>`;
};
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;
const tile = (radius, scale) =>
  svg(
    `<defs><clipPath id="t"><rect width="64" height="64" rx="${radius}"/></clipPath></defs>` +
      `<g clip-path="url(#t)"><rect width="64" height="64" fill="${PAPER}"/>${mark(INK, scale)}</g>`,
  );

const icons = [
  { name: 'icon-192.png', size: 192, art: tile(14) },
  { name: 'icon-512.png', size: 512, art: tile(14) },
  // Android cuts these to any shape it likes, so the bob stays inside the middle.
  { name: 'maskable-512.png', size: 512, art: tile(0, 0.78) },
  // iOS rounds the corners itself.
  { name: 'apple-touch-icon.png', size: 180, art: tile(0, 0.9) },
  // Android only uses the outline of this one, in the status bar.
  { name: 'badge-96.png', size: 96, art: svg(mark('#fff')) },
];

await mkdir(OUT, { recursive: true });
await writeFile(new URL('icon.svg', OUT), `${tile(14)}\n`);
const browser = await chromium.launch();
try {
  for (const { name, size, art } of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${art}`);
    await writeFile(new URL(name, OUT), await page.screenshot({ omitBackground: true }));
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`Wrote ${icons.length + 1} icons`);
