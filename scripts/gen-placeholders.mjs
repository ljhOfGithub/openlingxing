// Generates simple product placeholder SVGs (web/public/img/products/<spu>.svg) for the demo catalog.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'web/public/img/products');
mkdirSync(out, { recursive: true });

const palettes = [
  ['#dbeafe', '#60a5fa', '#1d4ed8'],
  ['#dcfce7', '#4ade80', '#15803d'],
  ['#fef3c7', '#fbbf24', '#b45309'],
  ['#fce7f3', '#f472b6', '#be185d'],
  ['#ede9fe', '#a78bfa', '#6d28d9'],
  ['#ffedd5', '#fb923c', '#c2410c'],
  ['#cffafe', '#22d3ee', '#0e7490'],
  ['#f1f5f9', '#94a3b8', '#334155'],
];
const products = [
  ['SH-CK01', 'Collapsible Cup', 0],
  ['SH-TR01', 'Travel Organizer', 4],
  ['SH-KM01', 'Silicone Utensils', 2],
  ['SH-KM02', 'Insulated Lunch Box', 5],
  ['SH-PM01', 'Pet Fountain', 6],
  ['SH-PM02', 'Cat Scratcher', 3],
  ['SH-PM03', 'Pet Brush', 1],
  ['TN-CN01', 'Camping Chair', 1],
  ['TN-TN01', 'Ultralight Tent', 3],
  ['TN-SL01', 'Sleeping Pad', 1],
  ['SH-YG01', 'Yoga Mat', 3],
  ['SH-YG02', 'Yoga Block Set', 6],
  ['SH-OF01', 'Laptop Stand', 7],
  ['SH-OF02', 'Cable Box', 7],
  ['SH-EA01', 'Power Bank', 0],
  ['SH-EA02', 'Braided Cable', 4],
  ['SH-TY01', 'STEM Blocks', 2],
  ['SH-BB01', 'Baby Bibs', 3],
  ['SH-BE01', 'Makeup Brushes', 3],
  ['SH-TL01', 'Tool Kit', 7],
  ['SH-CB01', 'Pet Combo', 6],
];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
for (const [spu, name, pi] of products) {
  const [bg, mid, dark] = palettes[pi % palettes.length];
  const initials = name.split(/\s+/).map((w) => w[0]).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" role="img" aria-label="${esc(name)}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs>
  <rect width="300" height="300" fill="url(#g)"/>
  <circle cx="150" cy="128" r="62" fill="${dark}" opacity="0.9"/>
  <text x="150" y="150" text-anchor="middle" font-family="Inter,Segoe UI,PingFang SC,sans-serif" font-size="44" font-weight="700" fill="#fff">${initials}</text>
  <text x="150" y="238" text-anchor="middle" font-family="Inter,Segoe UI,PingFang SC,sans-serif" font-size="18" font-weight="600" fill="${dark}">${esc(name)}</text>
  <text x="150" y="262" text-anchor="middle" font-family="Inter,Segoe UI,PingFang SC,sans-serif" font-size="12" fill="${dark}" opacity="0.7">${spu}</text>
</svg>`;
  writeFileSync(path.join(out, `${spu}.svg`), svg);
}
console.log(`wrote ${products.length} placeholders to ${path.relative(root, out)}`);
