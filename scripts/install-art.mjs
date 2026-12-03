#!/usr/bin/env node
/**
 * npm run install-art — copies Somi's character art into the installed app's
 * data folder (~/Library/Application Support/Somi/character/), where the
 * art-free packaged app loads it at runtime (D-034, M7). The art is
 * third-party and local only: it is never bundled, committed or shared.
 * Uses the downscaled copies from `npm run art:copy` (made first if missing).
 * `--dev` targets the development data folder ("Somi Dev") instead.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src/renderer/src/assets/character');
const folder = process.argv.includes('--dev') ? 'Somi Dev' : 'Somi';
const dest = join(homedir(), 'Library', 'Application Support', folder, 'character');
const STEM = /^[a-z0-9][a-z0-9-]{0,40}\.png$/;

const pngs = () => (existsSync(src) ? readdirSync(src).filter((f) => STEM.test(f)) : []);
if (pngs().length === 0) {
  console.log('No processed art yet; running npm run art:copy first …');
  execFileSync(process.execPath, [join(root, 'scripts/copy-character-art.mjs')], { stdio: 'inherit' });
}
const files = pngs();
if (files.length === 0) {
  console.error('No character art to install (somi_images/ is missing). Somi will keep using the plain portrait.');
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const f of files) copyFileSync(join(src, f), join(dest, f));
console.log(`Copied ${files.length} images to ~/Library/Application Support/${folder}/character/. Quit and reopen Somi to use them.`);
