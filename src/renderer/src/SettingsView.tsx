import { useState } from 'react';
import { TuckAfterMinutes, type AppState, type CompanionStyle, type DisplayMode } from '../../shared/schemas';
import { ApprovalsSection, CalendarSection, GoogleSection, HeadsUpSection, InstinctSection, ModeSection, ModelSection, MuseSection } from './SettingsLive';
import { DataSection } from './SettingsData';
import { DesktopSection } from './SettingsDesktop';
import { RoutingSection } from './SettingsRouting';
import { FocusSection } from './SettingsFocus';
import { RoutinesSection } from './SettingsRoutines';
import { SpotifySection } from './SettingsSpotify';
import { VoiceSection, voiceConnectionReason } from './SettingsVoice';

const TIME_ZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['America/Los_Angeles', 'America/New_York', 'UTC'];
  }
})();

/** Settings groups, in bar order. Similar settings live together; only the chosen group shows. */
export const SETTINGS_GROUPS = [
  { id: 'general', label: 'General', hint: 'Character, chat style, shortcut and time zone.' },
  { id: 'connections', label: 'Connections', hint: 'Demo or live, the Claude key, your Google account, and what is connected.' },
  { id: 'agents', label: 'Sera & Seori', hint: 'The task sheet, how Sera is woken, the calendar Seori uses, and heads-ups.' },
  { id: 'voice', label: 'Voice', hint: 'Push-to-talk, spoken replies and "Hey Somi".' },
  { id: 'automation', label: 'Automation', hint: 'When Somi asks first, who handles what, and routines.' },
  { id: 'focus', label: 'Focus', hint: 'Site limits, schedules and focus sessions: Somi nags, then covers the site.' },
  { id: 'desktop', label: 'Desktop', hint: 'Apps, browser and Spotify.' },
  { id: 'data', label: 'Data & privacy', hint: 'Setup checklist, launch at login, diagnostics, deleting data, and what leaves this Mac.' },
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]['id'];

export function SettingsView({ state, group = 'general', onGroup }: { state: AppState; group?: SettingsGroup; onGroup?: (g: SettingsGroup) => void }) {
  const [own, setOwn] = useState<SettingsGroup>(group);
  // Controlled by the chat window when it passes onGroup (so the choice survives tab switches); otherwise local.
  const current = onGroup ? group : own;
  const choose = onGroup ?? setOwn;
  const meta = SETTINGS_GROUPS.find((g) => g.id === current)!;

  return (
    <div className="settings" data-testid="settings">
      <nav
        className="settings-nav"
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const i = SETTINGS_GROUPS.findIndex((g) => g.id === current);
          const next = SETTINGS_GROUPS[(i + (e.key === 'ArrowRight' ? 1 : SETTINGS_GROUPS.length - 1)) % SETTINGS_GROUPS.length]!.id;
          choose(next);
          (e.currentTarget.querySelector(`[data-testid="settings-nav-${next}"]`) as HTMLButtonElement | null)?.focus();
        }}
      >
        {SETTINGS_GROUPS.map((g) => (
          <button
            key={g.id}
            role="tab"
            aria-selected={current === g.id}
            tabIndex={current === g.id ? 0 : -1}
            className={current === g.id ? 'active' : ''}
            onClick={() => choose(g.id)}
            data-testid={`settings-nav-${g.id}`}
          >
            {g.label}
          </button>
        ))}
      </nav>
      <p className="muted settings-hint" data-testid="settings-hint">
        {meta.hint}
      </p>
      <div role="tabpanel" aria-label={meta.label} data-testid={`settings-group-${current}`}>
        {current === 'general' && (
          <>
            <CharacterSection state={state} />
            <ShortcutSection state={state} />
            <TimeZoneSection state={state} />
          </>
        )}
        {current === 'connections' && (
          <>
            <ModeSection state={state} />
            <ConnectionsSection state={state} />
            <ModelSection state={state} />
            <GoogleSection state={state} />
          </>
        )}
        {current === 'agents' && (
          <>
            <MuseSection state={state} />
            <InstinctSection state={state} />
            <CalendarSection state={state} />
            <HeadsUpSection state={state} />
          </>
        )}
        {current === 'voice' && <VoiceSection state={state} />}
        {current === 'automation' && (
          <>
            <ApprovalsSection state={state} />
            <RoutingSection state={state} />
            <RoutinesSection state={state} />
          </>
        )}
        {current === 'focus' && <FocusSection state={state} />}
        {current === 'desktop' && (
          <>
            <DesktopSection state={state} />
            <SpotifySection state={state} />
          </>
        )}
        {current === 'data' && (
          <>
            <DataSection state={state} />
            <PrivacySection />
          </>
        )}
      </div>
    </div>
  );
}

function CharacterSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  return (
    <section>
      <h2>Character</h2>
      <div className="segmented" role="radiogroup">
        {(['companion', 'compact', 'hidden'] as DisplayMode[]).map((m) => (
          <button key={m} role="radio" aria-checked={prefs?.displayMode === m} className={prefs?.displayMode === m ? 'active' : ''} onClick={() => void window.somi.setDisplayMode(m)} data-testid={`mode-${m}`}>
            {m[0]!.toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={prefs?.companionAlwaysOnTop ?? true} onChange={(e) => void window.somi.updatePreferences({ companionAlwaysOnTop: e.target.checked })} />
        Keep companion above other windows
      </label>
      <div className="field">
        <label id="style-label">Look</label>
        <div className="segmented" role="radiogroup" aria-labelledby="style-label">
          {(
            [
              ['character', 'Character'],
              ['box', 'Box'],
            ] as [CompanionStyle, string][]
          ).map(([v, text]) => (
            <button
              key={v}
              role="radio"
              aria-checked={prefs?.companionStyle === v}
              className={prefs?.companionStyle === v ? 'active' : ''}
              onClick={() => void window.somi.updatePreferences({ companionStyle: v })}
              data-testid={`style-${v}`}
            >
              {text}
            </button>
          ))}
        </div>
        <span className="muted">Character stands free on your desktop; Box shows close-up faces in a frame. Compact peeks from the screen edge.</span>
      </div>
      <div className="field">
        <label id="chat-style-label">Chat</label>
        <div className="segmented" role="radiogroup" aria-labelledby="chat-style-label">
          {(
            [
              ['window', 'Chat window'],
              ['bubbles', 'Speech bubbles'],
            ] as const
          ).map(([v, text]) => (
            <button
              key={v}
              role="radio"
              aria-checked={(prefs?.chatStyle ?? 'window') === v}
              className={(prefs?.chatStyle ?? 'window') === v ? 'active' : ''}
              onClick={() => void window.somi.updatePreferences({ chatStyle: v })}
              data-testid={`chat-style-${v}`}
            >
              {text}
            </button>
          ))}
        </div>
        <span className="muted">
          Speech bubbles: Somi answers in bubbles beside the character; click Somi or press the shortcut to type. The chat window still opens from the menu bar. Not shown in Hidden mode.
        </span>
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={prefs?.reduceMotion ?? false}
          onChange={(e) => void window.somi.updatePreferences({ reduceMotion: e.target.checked })}
          data-testid="reduce-motion"
        />
        Reduce motion
      </label>
      <p className="muted">Still poses only: no greeting, bobbing, or sliding banners. Also on whenever macOS Reduce Motion is on.</p>
      <div className="field">
        <label htmlFor="tuck">Tuck away while you work</label>
        <select
          id="tuck"
          value={prefs?.tuckAfterMinutes ?? 45}
          onChange={(e) => {
            const v = TuckAfterMinutes.safeParse(Number(e.target.value));
            if (v.success) void window.somi.updatePreferences({ tuckAfterMinutes: v.data });
          }}
          data-testid="tuck-select"
        >
          <option value={0}>Never</option>
          <option value={20}>After 20 min of continuous use</option>
          <option value={45}>After 45 min of continuous use</option>
          <option value={90}>After 90 min of continuous use</option>
        </select>
        <span className="muted">Somi peeks from the screen edge until you take a 2-minute break, something needs you, or you click it.</span>
      </div>
      <p className="muted">
        Hiding the character never pauses tasks. Closing the chat window only hides it; Somi stays in the menu bar. Quit (menu bar → Quit) saves state and stops local monitoring. Tasks also
        pause while the Mac sleeps and resume on the next launch or wake.
      </p>
    </section>
  );
}

function ShortcutSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  const [shortcut, setShortcut] = useState(state.shell.shortcut.accelerator || prefs?.shortcut || '');
  const [shortcutMsg, setShortcutMsg] = useState<string | null>(null);
  async function applyShortcut() {
    const res = await window.somi.setShortcut(shortcut.trim());
    setShortcutMsg(res.ok ? null : res.error);
  }
  return (
    <section>
      <h2>Show/hide shortcut</h2>
      <div className="row">
        <input value={shortcut} onChange={(e) => setShortcut(e.target.value)} placeholder="CommandOrControl+Shift+Space" data-testid="shortcut-input" />
        <button onClick={() => void applyShortcut()} data-testid="shortcut-apply">
          Apply
        </button>
      </div>
      <p className={state.shell.shortcut.registered ? 'ok' : 'warn-text'} data-testid="shortcut-status">
        {state.shell.shortcut.registered ? `Active: ${state.shell.shortcut.accelerator}` : 'No global shortcut is active.'}
      </p>
      {state.shell.shortcut.error && <div className="alert warn">{state.shell.shortcut.error}</div>}
      {shortcutMsg && <div className="alert error">{shortcutMsg}</div>}
    </section>
  );
}

function TimeZoneSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  return (
    <section>
      <h2>Time zone</h2>
      <select value={prefs?.timeZone} onChange={(e) => void window.somi.updatePreferences({ timeZone: e.target.value })}>
        {TIME_ZONES.map((z) => (
          <option key={z} value={z}>
            {z}
          </option>
        ))}
      </select>
    </section>
  );
}

function ConnectionsSection({ state }: { state: AppState }) {
  const snap = state.snapshot;
  const modelMode = state.shell.effectiveMode === 'live' && state.shell.model.configured ? 'live' : 'unconfigured';
  return (
    <section>
      <h2>Connections</h2>
      <ul className="connections">
        {snap?.connections.map((c) => (
          <li key={c.id}>
            <div className="conn-head">
              <strong>{c.label}</strong>
              <span className={`badge badge-mode-${c.mode}`}>{c.mode}</span>
            </div>
            <div className="muted">{c.reason}</div>
          </li>
        ))}
        <li data-testid="model-connection">
          <div className="conn-head">
            <strong>Language model (Claude Haiku 5.5)</strong>
            <span className={`badge badge-mode-${modelMode}`}>{modelMode}</span>
          </div>
          <div className="muted">
            {state.shell.effectiveMode !== 'live'
              ? 'Demo mode uses the deterministic planner and sends nothing to any provider.'
              : state.shell.model.configured
                ? 'claude-haiku-5-5 through the Anthropic API, called from the main process with your key. One planning call per message; one short call to phrase a finished agent result.'
                : 'Add a Claude API key in Settings → Model. Until then Somi understands fixed commands only.'}
          </div>
        </li>
        <li data-testid="voice-connection">
          <div className="conn-head">
            <strong>Voice (ElevenLabs)</strong>
            <span className={`badge badge-mode-${state.shell.voice.mode}`}>{state.shell.voice.mode}</span>
          </div>
          <div className="muted">{voiceConnectionReason(state)}</div>
        </li>
        <li>
          <div className="conn-head">
            <strong>Desktop tools (apps, links, private windows)</strong>
            <span className={`badge badge-mode-${state.shell.desktopToolsAvailable ? 'live' : 'unsupported'}`}>{state.shell.desktopToolsAvailable ? 'local' : 'unsupported'}</span>
          </div>
          <div className="muted">{state.shell.desktopToolsReason ?? 'Opens http(s) pages, private windows, and any app installed on this Mac. No shell commands.'}</div>
        </li>
      </ul>
    </section>
  );
}

function PrivacySection() {
  return (
    <section>
      <h2>Privacy</h2>
      <p className="muted">
        Demo mode sends nothing to any provider. In live mode, the Muse bridge sends task text to Google (Sheets and Gmail) and, by email, to Muse. Google credentials are encrypted with a
        key held in the macOS Keychain and used only by Somi&apos;s background process — never shown in this window. Voice recordings go to ElevenLabs only while you hold
        push-to-talk; Somi keeps no audio.
      </p>
    </section>
  );
}
