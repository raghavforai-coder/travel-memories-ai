// Downloads the latin subset of Fraunces + Inter woff2 from Google Fonts
// so the app is fully self-contained (zero third-party network requests).
import { writeFileSync, mkdirSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const FAMILIES = [
  'Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400;1,9..144,500',
  'Inter:wght@400;500;600;700;800',
];

mkdirSync('public/fonts', { recursive: true });
const seen = new Set();
for (const fam of FAMILIES) {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${fam}&display=swap`, { headers: { 'User-Agent': UA } })).text();
  // Split into subset blocks: /* subset */ @font-face { ... }
  const blocks = css.split(/\/\*\s*/).slice(1);
  for (const block of blocks) {
    const subset = block.split('*/')[0].trim();
    if (subset !== 'latin') continue;
    const body = block.slice(block.indexOf('@font-face'));
    const get = (re) => body.match(re)?.[1];
    const family = get(/font-family:\s*'([^']+)'/);
    const style = get(/font-style:\s*(\w+)/);
    const weight = get(/font-weight:\s*([\d ]+)/)?.trim();
    const url = get(/url\((https:[^)]+\.woff2)\)/);
    if (!family || !url) continue;
    const fname = `${family.toLowerCase()}-${style}-${weight.replace(/\s/g, '-')}.woff2`;
    if (seen.has(fname)) continue;
    seen.add(fname);
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    writeFileSync(`public/fonts/${fname}`, buf);
    console.log(fname, buf.length, 'bytes');
  }
}
console.log('done:', [...seen].join(', '));
