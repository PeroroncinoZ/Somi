/**
 * Push-to-talk helpers (M6). Electron's global shortcuts report a press but
 * never a release, so main focuses Somi's input on the press and watches that
 * window's own key events for the release (D-056).
 */
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { UsageStore, VoiceUsage } from './service';

export interface KeyInput {
  type: string;
  key: string;
  code: string;
}

const MODIFIER_KEYS: Record<string, string[]> = {
  CommandOrControl: ['Meta', 'Control'],
  CmdOrCtrl: ['Meta', 'Control'],
  Command: ['Meta'],
  Cmd: ['Meta'],
  Super: ['Meta'],
  Meta: ['Meta'],
  Control: ['Control'],
  Ctrl: ['Control'],
  Alt: ['Alt'],
  Option: ['Alt'],
  Shift: ['Shift'],
};

/** KeyboardEvent.code for the accelerator's main key. */
function codeFor(key: string): string[] {
  if (/^[A-Z]$/.test(key)) return [`Key${key}`];
  if (/^[0-9]$/.test(key)) return [`Digit${key}`];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return [key];
  const named: Record<string, string> = { Space: 'Space', Tab: 'Tab', Enter: 'Enter', Escape: 'Escape', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Plus: 'Equal' };
  if (named[key]) return [named[key]];
  const punct: Record<string, string> = { '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash', '\\': 'Backslash' };
  return punct[key] ? [punct[key]] : [];
}

/** True when this key event releases any key of the push-to-talk chord. */
export function isPttRelease(accelerator: string, input: KeyInput): boolean {
  if (input.type !== 'keyUp') return false;
  const parts = accelerator.split('+');
  const main = parts[parts.length - 1] ?? '';
  const mods = parts.slice(0, -1).flatMap((m) => MODIFIER_KEYS[m] ?? []);
  return codeFor(main).includes(input.code) || mods.includes(input.key);
}

const Usage = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), ttsChars: z.number().int().nonnegative(), sttSeconds: z.number().nonnegative() });

/** This month's usage estimate as a small JSON file in the data directory (counts only, no text or audio). */
export class FileUsageStore implements UsageStore {
  constructor(private readonly dir: string) {}
  private get path(): string {
    return join(this.dir, 'voice-usage.json');
  }
  load(): VoiceUsage | null {
    try {
      const parsed = Usage.safeParse(JSON.parse(readFileSync(this.path, 'utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  save(u: VoiceUsage): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(u), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
