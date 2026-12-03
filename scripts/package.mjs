#!/usr/bin/env node
/**
 * npm run package — builds Somi.app (and a .dmg) for this Mac (arm64), for
 * personal use (M7, docs/INSTALL.md). Not notarized.
 *
 * 1. Builds with SOMI_EXCLUDE_ART=1, so no character art is bundled (D-034).
 * 2. Signs with a stable identity from your login keychain, so macOS
 *    permissions and Keychain access survive rebuilds. Order: $SOMI_SIGN_IDENTITY
 *    (a hash or exact name), a "Somi Local Signing" self-signed certificate,
 *    then an "Apple Development" certificate. The identity's name is never
 *    written to the repository; it is looked up here on each build.
 * 3. Verifies: zero character-art images inside the app, the signature, and the
 *    Info.plist usage strings.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const run = (file, args, opts = {}) => execFileSync(file, args, { cwd: root, encoding: 'utf8', ...opts });

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  console.error('npm run package builds the arm64 macOS app and must run on an Apple silicon Mac.');
  process.exit(1);
}

// ---- 1. Signing identity ----------------------------------------------------
function findIdentity() {
  const lines = run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'])
    .split('\n')
    .map((l) => /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ hash: m[1], name: m[2] }));
  const wanted = process.env.SOMI_SIGN_IDENTITY?.trim();
  if (wanted) return lines.find((l) => l.hash === wanted || l.name === wanted) ?? null;
  return lines.find((l) => l.name === 'Somi Local Signing') ?? lines.find((l) => l.name.startsWith('Apple Development:')) ?? null;
}
const identity = findIdentity();
if (!identity) {
  console.error(
    'No code-signing identity found. Create the "Somi Local Signing" certificate once (docs/INSTALL.md → One-time signing setup), ' +
      'or set SOMI_SIGN_IDENTITY. Somi will not ad-hoc sign: an ad-hoc signature changes every build and resets macOS permissions.',
  );
  process.exit(1);
}
const kind = identity.name.startsWith('Apple Development:') ? 'Apple Development certificate' : identity.name === 'Somi Local Signing' ? 'self-signed "Somi Local Signing"' : 'certificate from SOMI_SIGN_IDENTITY';
console.log(`Signing with: ${kind} (${identity.hash.slice(0, 8)}…)`);

// ---- 2. Art-free build ------------------------------------------------------
console.log('Building with SOMI_EXCLUDE_ART=1 …');
run(join(root, 'node_modules/.bin/electron-vite'), ['build'], { env: { ...process.env, SOMI_EXCLUDE_ART: '1' }, stdio: 'inherit' });
const builtPngs = readdirSync(join(root, 'out/renderer/assets')).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
if (builtPngs.length > 0) {
  console.error(`Refusing to package: out/renderer/assets has images (${builtPngs.join(', ')}).`);
  process.exit(1);
}

// ---- 3. Package -------------------------------------------------------------
function plistStrings(path) {
  const xml = readFileSync(path, 'utf8');
  const out = {};
  for (const m of xml.matchAll(/<key>([A-Za-z]+)<\/key>\s*<string>([^<]*)<\/string>/g)) out[m[1]] = m[2].replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return out;
}
const extendInfo = plistStrings(join(root, 'build/mac-info.plist'));
const electronVersion = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version;

const { build, Platform, Arch } = require('electron-builder');
await build({
  targets: Platform.MAC.createTarget(['dmg'], Arch.arm64),
  publish: 'never',
  config: {
    appId: 'dev.somi.companion',
    productName: 'Somi',
    copyright: 'Personal build — not for distribution',
    directories: { output: 'release', buildResources: 'build' },
    // Only the built app and production dependencies. Never somi_images/, images/, src/, docs/ or tests/.
    files: ['out/**/*', '!out/**/*.map', 'package.json'],
    electronVersion,
    electronDist: join(root, 'node_modules/electron/dist'),
    asar: true,
    // "Hey Somi" (D-068): the native detector addon and its dylibs load from disk, not from inside app.asar,
    // and the wake-word model ships as plain files in Resources/wake.
    asarUnpack: ['node_modules/sherpa-onnx-node/**', 'node_modules/sherpa-onnx-darwin-arm64/**'],
    extraResources: [{ from: 'resources/wake', to: 'wake', filter: ['*.onnx', 'tokens.txt', 'README.md'] }],
    mac: {
      category: 'public.app-category.productivity',
      identity: identity.hash,
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: 'build/entitlements.mac.plist',
      entitlementsInherit: 'build/entitlements.mac.inherit.plist',
      notarize: false,
      extendInfo,
      minimumSystemVersion: '13.0',
    },
    dmg: { title: 'Somi' },
  },
});

// ---- 4. Verify --------------------------------------------------------------
const app = join(root, 'release/mac-arm64/Somi.app');
if (!existsSync(app)) {
  console.error(`Expected ${relative(root, app)} after packaging.`);
  process.exit(1);
}
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const IMAGE = /\.(png|jpe?g|webp|gif|icns|tiff?)$/i;
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
// Hashes of every art file that must never ship: originals and processed copies.
const forbidden = new Set();
for (const dir of ['somi_images', 'images', 'src/renderer/src/assets/character']) for (const f of walk(join(root, dir))) if (IMAGE.test(f)) forbidden.add(sha(readFileSync(f)));
const asar = require('@electron/asar');
const archive = join(app, 'Contents/Resources/app.asar');
const asarImages = asar.listPackage(archive, { isPack: false }).filter((f) => IMAGE.test(f));
const fileImages = walk(app).filter((f) => IMAGE.test(f));
const leaks = [
  ...fileImages.filter((f) => forbidden.has(sha(readFileSync(f)))).map((f) => relative(app, f)),
  ...asarImages.filter((f) => forbidden.has(sha(asar.extractFile(archive, f.replace(/^[/\\]/, ''))))).map((f) => `app.asar${f}`),
];
console.log(`Images in the app bundle: ${fileImages.length} files (Electron's own icons), ${asarImages.length} inside app.asar. Matching somi_images/images/art copies: ${leaks.length}.`);
if (asarImages.length > 0 || leaks.length > 0) {
  console.error(`Character art found in the app: ${[...asarImages, ...leaks].join(', ')}`);
  process.exit(1);
}
// The wake-word detector (D-068): model files present, addon unpacked and loadable by the signed app binary.
for (const f of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
  if (!existsSync(join(app, 'Contents/Resources/wake', f))) throw new Error(`The wake-word model file ${f} is missing from the app.`);
}
const unpacked = join(app, 'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node');
if (!existsSync(unpacked)) throw new Error('The wake-word detector addon was not unpacked from app.asar.');
const probe = spawnSync(join(app, 'Contents/MacOS/Somi'), ['-e', `require(${JSON.stringify(join(app, 'Contents/Resources/app.asar/node_modules/sherpa-onnx-node'))}).KeywordSpotter ? process.exit(0) : process.exit(3)`], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  encoding: 'utf8',
  timeout: 30_000,
});
if (probe.status !== 0) throw new Error(`The packaged app could not load the wake-word detector: ${(probe.stderr || probe.stdout || '').slice(0, 400)}`);
console.log('Wake word: model in Resources/wake; the detector addon loads in the signed app.');
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
// codesign -dv reports on stderr. The authority line holds the certificate's name (an email for Apple Development), so it isn't printed.
const dv = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', app], { encoding: 'utf8' }).stderr;
const authority = /Authority=(.+)/.exec(dv)?.[1] ?? '';
const flags = /flags=0x[0-9a-f]+\(([^)]*)\)/.exec(dv)?.[1] ?? 'none';
if (authority !== identity.name) throw new Error('The app is not signed with the chosen identity.');
console.log(`Signed with the chosen identity; code-signing flags: ${flags}.`);
const info = run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')]);
const plist = JSON.parse(info);
for (const key of Object.keys(extendInfo)) if (!plist[key]) throw new Error(`Info.plist is missing ${key}`);
console.log(`Signature verified (codesign --verify --deep --strict). Info.plist has ${Object.keys(extendInfo).join(', ')}.`);
console.log(`Done: ${relative(root, app)} and release/Somi-${plist.CFBundleShortVersionString}-arm64.dmg. Install: docs/INSTALL.md.`);
