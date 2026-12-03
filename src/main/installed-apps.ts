/**
 * The apps installed on this Mac are the open_app allowlist (DECISIONS D-060).
 * Main scans the standard application folders (and one level of subfolders)
 * for .app bundles and reads each bundle's name and CFBundleIdentifier from
 * its Info.plist. The list lives in memory only.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { hasControlChars, type InstalledApp } from '../shared/desktop';

export function applicationRoots(home = homedir()): string[] {
  return ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', join(home, 'Applications')];
}

const MAX_APPS = 3000;
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.\-_]{0,254}$/;
const isPlainName = (s: string) => s.length >= 1 && s.length <= 200 && !s.includes('/') && !hasControlChars(s);

async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return []; // a missing or unreadable folder is just empty
  }
}

/** Scans `roots` in order; the first copy of a path wins. */
export async function scanInstalledApps(roots: readonly string[] = applicationRoots()): Promise<InstalledApp[]> {
  const bundles: string[] = [];
  const seen = new Set<string>();
  const add = (p: string) => {
    if (!seen.has(p)) {
      seen.add(p);
      bundles.push(p);
    }
  };
  for (const root of roots) {
    for (const entry of (await list(root)).sort()) {
      if (entry.startsWith('.')) continue;
      const p = join(root, entry);
      if (entry.endsWith('.app')) {
        if (await isDir(p)) add(p);
      } else if (await isDir(p)) {
        for (const inner of (await list(p)).sort()) {
          if (inner.endsWith('.app') && !inner.startsWith('.') && (await isDir(join(p, inner)))) add(join(p, inner));
        }
      }
      if (bundles.length >= MAX_APPS) break;
    }
  }
  const apps = await Promise.all(bundles.map(readBundle));
  return apps.filter((a): a is InstalledApp => a !== null);
}

async function readBundle(path: string): Promise<InstalledApp | null> {
  const name = basename(path).replace(/\.app$/, '');
  if (!isPlainName(name)) return null;
  let info: Record<string, string> = {};
  try {
    info = parseInfoPlist(await readFile(join(path, 'Contents', 'Info.plist')));
  } catch {
    // No readable Info.plist: still launchable by path.
  }
  const id = info.CFBundleIdentifier;
  const aliases = [info.CFBundleDisplayName, info.CFBundleName]
    .filter((a): a is string => typeof a === 'string' && isPlainName(a) && a !== name)
    .filter((a, i, all) => all.indexOf(a) === i);
  return { name, aliases, bundleId: id && BUNDLE_ID.test(id) ? id : null, path };
}

const WANTED = new Set(['CFBundleIdentifier', 'CFBundleName', 'CFBundleDisplayName']);

/** The top-level string entries we need from an XML or binary Info.plist. */
export function parseInfoPlist(buf: Buffer): Record<string, string> {
  if (buf.subarray(0, 8).toString('latin1') === 'bplist00') return parseBinaryPlist(buf);
  const xml = buf.toString('utf8');
  const out: Record<string, string> = {};
  for (const m of xml.matchAll(/<key>([^<]{1,64})<\/key>\s*<string>([^<]{0,1024})<\/string>/g)) {
    const key = m[1]!;
    if (WANTED.has(key) && !(key in out)) out[key] = decodeXml(m[2]!).trim();
  }
  return out;
}

function decodeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos);/g, (_, e: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[e]!);
}

/** Minimal bplist00 reader: the top-level dictionary's string values only. */
function parseBinaryPlist(buf: Buffer): Record<string, string> {
  if (buf.length < 40) return {};
  const t = buf.length - 32;
  const offsetSize = buf[t + 6]!;
  const refSize = buf[t + 7]!;
  const numObjects = Number(buf.readBigUInt64BE(t + 8));
  const top = Number(buf.readBigUInt64BE(t + 16));
  const tableAt = Number(buf.readBigUInt64BE(t + 24));
  if (numObjects > 100_000 || tableAt + numObjects * offsetSize > t || refSize < 1 || refSize > 8 || offsetSize < 1 || offsetSize > 8) return {};
  const uint = (at: number, size: number): number => {
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + buf[at + i]!;
    return v;
  };
  const offsetOf = (ref: number) => (ref < numObjects ? uint(tableAt + ref * offsetSize, offsetSize) : -1);
  /** [count, position after the count] for an object starting at `at`. */
  const count = (at: number): [number, number] => {
    const info = buf[at]! & 0x0f;
    if (info !== 0x0f) return [info, at + 1];
    const intMarker = buf[at + 1]!;
    if (intMarker >> 4 !== 0x1) return [0, at + 1];
    const size = 1 << (intMarker & 0x0f);
    return [uint(at + 2, size), at + 2 + size];
  };
  const str = (ref: number): string | null => {
    const at = offsetOf(ref);
    if (at < 0 || at >= t) return null;
    const type = buf[at]! >> 4;
    const [n, start] = count(at);
    if (type === 0x5 && start + n <= t) return buf.toString('latin1', start, start + n);
    if (type === 0x6 && start + n * 2 <= t) {
      const chars: number[] = [];
      for (let i = 0; i < n; i++) chars.push(buf.readUInt16BE(start + i * 2));
      return String.fromCharCode(...chars);
    }
    return null;
  };
  const at = offsetOf(top);
  if (at < 0 || buf[at]! >> 4 !== 0xd) return {};
  const [n, start] = count(at);
  const out: Record<string, string> = {};
  for (let i = 0; i < n && i < 1000; i++) {
    const key = str(uint(start + i * refSize, refSize));
    if (!key || !WANTED.has(key)) continue;
    const value = str(uint(start + (n + i) * refSize, refSize));
    if (value !== null) out[key] = value;
  }
  return out;
}

/** In-memory catalog with refresh; one scan at a time. */
export class InstalledAppCatalog {
  private apps: InstalledApp[] = [];
  private scanning: Promise<InstalledApp[]> | null = null;
  scannedAt: Date | null = null;

  constructor(private readonly scan: () => Promise<InstalledApp[]> = () => scanInstalledApps()) {}

  list(): readonly InstalledApp[] {
    return this.apps;
  }

  refresh(): Promise<InstalledApp[]> {
    this.scanning ??= this.scan()
      .then((apps) => {
        this.apps = apps;
        this.scannedAt = new Date();
        return apps;
      })
      .finally(() => {
        this.scanning = null;
      });
    return this.scanning;
  }

  /** The current list, scanning first if nothing was scanned yet. */
  async ready(): Promise<readonly InstalledApp[]> {
    if (!this.scannedAt) await this.refresh();
    return this.apps;
  }
}
