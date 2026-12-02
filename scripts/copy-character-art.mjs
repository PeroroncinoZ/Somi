#!/usr/bin/env node
/**
 * Copies the character art Somi uses from somi_images/character_assets into
 * the gitignored renderer folder, downscaled with macOS `sips`. The originals
 * are only read, never modified. The app builds and runs without this step
 * (it falls back to the vector portrait). See docs/DECISIONS.md D-034.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'somi_images/character_assets');
const dest = join(root, 'src/renderer/src/assets/character');

/** file stem → longest side in px */
const FILES = {
  'capri-cutout': 900,
  'face-look': 384, 'face-laugh': 384, 'face-aside': 384, 'face-wide': 384,
  'face-smug': 384, 'capri-face': 384,
  'cutin-look': 640, 'cutin-laugh': 640,
  'intro-grab': 640, 'intro-smear': 640, 'intro-wave1': 640, 'intro-wave2': 640, 'intro-wave3': 640,
  'intro-happy': 640, 'intro-mouth1': 640, 'intro-mouth2': 640, 'intro-mouth3': 640,
};

if (process.platform !== 'darwin') {
  console.error('copy-character-art uses macOS `sips`; run it on a Mac.');
  process.exit(1);
}
if (!existsSync(src)) {
  console.error(`No art found at ${src}. Somi will use the vector portrait.`);
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
let copied = 0;
for (const [stem, size] of Object.entries(FILES)) {
  const from = join(src, `${stem}.png`);
  if (!existsSync(from)) {
    console.warn(`missing ${stem}.png — skipped`);
    continue;
  }
  execFileSync('/usr/bin/sips', ['-Z', String(size), from, '--out', join(dest, `${stem}.png`)], { stdio: 'ignore' });
  copied++;
}
// Construct designs from images/ (also gitignored): Sera is already a cutout;
// Seori sits on a flat dark background with a caption, so her copy is keyed
// to transparency and cropped (the original is only read).
const constructs = join(root, 'images');
const sera = join(constructs, 'Ice-blue ponytail geometric character.png');
const seori = join(constructs, 'Seori’s Flowing Ice-Blue Melody.png');
if (existsSync(sera)) {
  execFileSync('/usr/bin/sips', ['-Z', '900', sera, '--out', join(dest, 'sera-cutout.png')], { stdio: 'ignore' });
  copied++;
} else console.warn('images/: Sera design not found — the board uses a recoloured face');
if (existsSync(seori)) {
  execFileSync('/usr/bin/swift', [join(root, 'scripts/key-background.swift'), seori, join(dest, 'seori-cutout.png'), '900', '0.86'], { stdio: 'ignore' });
  copied++;
} else console.warn('images/: Seori design not found — the board uses a recoloured face');
console.log(`Copied ${copied} images to ${dest} (gitignored).`);
