/**
 * Sanitized diagnostics export (M7). Built from an allowlist of fields: app
 * and macOS versions, connection states, task states, and recent error
 * strings. It never includes keys, tokens, emails, phone numbers, sheet IDs,
 * chat text, transcripts, task titles or requests, or agent results. A final
 * redaction pass runs over every string as a second line of defense.
 */
import type { RuntimeSnapshot, ShellState } from '../shared/schemas';
import { zipStore } from './zip';

export interface DiagnosticsInput {
  now: Date;
  versions: { app: string; electron: string; chrome: string; node: string; macOS: string; arch: string };
  packaged: boolean;
  shell: ShellState;
  snapshot: RuntimeSnapshot | null;
  /** Error strings main saw recently (redacted again here). */
  mainErrors: string[];
}

const RULES: [RegExp, string | ((m: string) => string)][] = [
  [/sk-ant-[A-Za-z0-9_-]{8,}/g, '[key]'],
  [/\bsk_[A-Za-z0-9]{8,}/g, '[key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[key]'],
  [/\bya29\.[0-9A-Za-z._-]+/g, '[token]'],
  [/\b1\/\/[0-9A-Za-z_-]{20,}/g, '[token]'],
  [/\bBearer\s+\S+/gi, 'Bearer [token]'],
  [/https?:\/\/\S+/gi, '[url]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  // Phone numbers: 10+ digits with separators; ISO dates and times are left alone.
  [/\+?\(?\d[\d\s().-]{8,}\d/g, (m) => (m.replace(/\D/g, '').length >= 10 && !/^\d{4}-\d{2}-\d{2}/.test(m) ? '[phone]' : m)],
  [/\/Users\/[^/\s]+/g, '~'],
  // Long ID-like runs (Google Sheet IDs, OAuth codes, hex keys); timestamps and plain words survive.
  [/\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}\b/g, '[id]'],
  [/\b[a-f0-9]{32,}\b/gi, '[id]'],
];

export function redactText(text: string): string {
  let out = text;
  for (const [re, sub] of RULES) out = typeof sub === 'string' ? out.replace(re, sub) : out.replace(re, sub);
  return out.slice(0, 500);
}

/** Every string anywhere in the value goes through redactText. */
function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)]));
  return value;
}

/** Status words only (an unknown value becomes "other", so free text can't slip through). */
const word = (v: string | null | undefined, allowed: readonly string[]) => (v && allowed.includes(v) ? v : v ? 'other' : null);

export function buildDiagnostics(input: DiagnosticsInput): Record<string, unknown> {
  const { shell, snapshot } = input;
  const p = snapshot?.preferences;
  const counts: Record<string, number> = {};
  for (const t of snapshot?.tasks ?? []) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const report = {
    format: 'somi-diagnostics/1',
    generatedAt: input.now.toISOString(),
    app: { ...input.versions, packaged: input.packaged, effectiveMode: shell.effectiveMode, forcedDemo: shell.forcedDemo },
    runtime: { available: shell.runtimeAvailable, error: shell.runtimeError },
    connections: {
      model: { keyStored: shell.model.configured, secureStorage: shell.model.secureStorageAvailable, provider: snapshot?.modelUsage?.provider ?? null, callsLast24h: snapshot?.modelUsage?.calls ?? null },
      google: { clientConfigured: shell.google.clientConfigured, connected: shell.google.connected, connecting: shell.google.connecting, error: shell.google.error },
      spotify: { clientConfigured: shell.spotify.clientConfigured, connected: shell.spotify.connected, appInstalled: shell.spotify.appInstalled, error: shell.spotify.error },
      voice: { mode: shell.voice.mode, keyStored: shell.voice.keyConfigured, mic: shell.voice.mic, pttRegistered: shell.voice.ptt.registered, phase: shell.voice.phase, message: shell.voice.message },
      desktopTools: { available: shell.desktopToolsAvailable },
      shortcut: { registered: shell.shortcut.registered },
      adapters: (snapshot?.connections ?? []).map((c) => ({ id: c.id, mode: c.mode })),
      headsUpWatch: snapshot?.headsUpWatch ? { state: snapshot.headsUpWatch.state, lastCheckAt: snapshot.headsUpWatch.lastCheckAt } : null,
      // Focus guard (D-074): counts and states only; no domains, usage or "for school" reasons.
      focus: {
        polling: shell.focus.polling,
        blocking: shell.focus.block !== null,
        browsers: Object.fromEntries(Object.entries(shell.focus.browsers).map(([id, st]) => [id.replace(/[^A-Za-z0-9.]/g, ''), word(st, ['unknown', 'ok', 'denied', 'error'])])),
        tickMs: shell.focus.tickMs,
        rules: snapshot?.focus?.rules.length ?? 0,
        rulesOn: snapshot?.focus?.rules.filter((r) => r.enabled).length ?? 0,
        sessionActive: Boolean(snapshot?.focus?.session),
      },
    },
    settings: p
      ? {
          liveMode: p.liveMode,
          displayMode: p.displayMode,
          chatStyle: p.chatStyle,
          companionStyle: p.companionStyle,
          askBefore: p.askBefore,
          taskSheetSet: Boolean(p.muse.spreadsheetId),
          museAddressesSet: Boolean(p.muse.museEmail && p.muse.senderEmail),
          doorbell: p.instinct.doorbell,
          doorbellHandleSet: Boolean(p.instinct.handle),
          calendarSet: Boolean(p.calendarName),
          headsUps: p.headsUps.enabled,
          speakReplies: p.voice.speakReplies,
          ttsModel: p.voice.ttsModel,
          preferredBrowserSet: Boolean(p.preferredBrowser),
          setupDone: p.setup.done,
          launchAtLogin: shell.app.launchAtLogin,
          artInstalled: shell.app.artInstalled,
        }
      : null,
    tasks: {
      counts,
      // Newest 20: kind of work and states only (no titles, requests, reasons or results).
      recent: (snapshot?.tasks ?? []).slice(0, 20).map((t) => ({
        status: t.status,
        mode: t.connectionMode,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        policy: word(t.policy ?? null, ['policy:auto', 'policy:auto_notify', 'policy:never_ask', 'policy:saved_calendar']),
        needsInput: t.inputRequest ? word(t.inputRequest.code, ['approval', 'permission', 'needs_input', 'duo', 'clarify', 'calendar']) : null,
        steps: t.steps.map((s) => ({ capability: s.capability, status: s.status, attempts: s.attempts })),
      })),
    },
    recentErrors: input.mainErrors.slice(-20),
  };
  return redactDeep(report) as Record<string, unknown>;
}

export function diagnosticsZip(input: DiagnosticsInput): Buffer {
  const report = buildDiagnostics(input);
  const readme =
    'Somi diagnostics\n\nThis file was written by Somi\'s "Export diagnostics" button. It holds app and macOS versions, connection states, ' +
    'task states and recent error messages. Somi removes keys, tokens, email addresses, phone numbers, sheet IDs, links, chat text, ' +
    'transcripts and agent results before writing it. Read diagnostics.json before sharing it.\n';
  return zipStore([
    { name: 'diagnostics.json', data: Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8') },
    { name: 'README.txt', data: Buffer.from(readme, 'utf8') },
  ], input.now);
}
