import { join } from 'node:path';
import { openDatabase, type Db } from '../storage/database';
import { DemoCalendarAdapter, type DemoEventStore } from '../adapters/demo-calendar';
import { FixtureAcademicAdapter } from '../adapters/fixture-academic';
import { MuseBridgeAdapter, type GoogleBridge } from '../adapters/muse-bridge';
import { STATIC_CONNECTIONS, adapterConnection, instinctConnection, museConnection } from '../adapters/registry';
import type { DemoPacing } from '../agents/demo-planner';
import { GoogleStatusValue } from '../shared/muse';
import type { MessagesBridge } from '../shared/messages';
import type { ModelBridge } from '../shared/model';
import { TaskEngine, type DesktopBridge } from './engine';
import { systemClock, type Clock } from './clock';
import { randomIds, type IdGenerator } from './ids';
import { Repository } from './repository';
import { HeadsUpWatcher } from './heads-up-watch';

export const DB_FILENAME = 'somi.db';

export interface RuntimeOptions {
  dataDir: string;
  desktop: DesktopBridge;
  /** Google operations executed by main (credential broker). */
  google?: GoogleBridge;
  /** iMessage sends executed by main (automatic Instinct doorbell). */
  messages?: MessagesBridge;
  /** Somi's model calls, executed by main (M2). Used only in live mode. */
  model?: ModelBridge;
  /** Force demo mode regardless of the saved preference (npm run demo, tests). */
  forceDemo?: boolean;
  /** Explicit mode override (tests). */
  mode?: 'demo' | 'live';
  clock?: Clock;
  ids?: IdGenerator;
  pacing?: DemoPacing;
  autoSchedule?: boolean;
  random?: () => number;
  randomBytes?: (n: number) => Buffer;
  onChange?: () => void;
}

export interface Runtime {
  db: Db;
  engine: TaskEngine;
  /** Standing watch on the Heads-ups tab (D-052). Started by start(), stopped by close(). */
  headsUps: HeadsUpWatcher;
  /** Starts the engine and the heads-up watch. */
  start(): void;
  calendar: DemoCalendarAdapter;
  close(): Promise<void>;
}

const NO_MESSAGES: MessagesBridge = {
  send: async () => ({ ok: false, code: 'demo_mode', message: 'Demo mode never sends messages.' }),
};

/** Bridge used when main provides none: refuses everything without any network. */
const NO_GOOGLE: GoogleBridge = {
  execute: async () => ({ ok: false, code: 'demo_mode', message: 'Google access is not available.' }),
};

export function sqliteDemoEventStore(db: Db): DemoEventStore {
  return {
    findByKey: (key) =>
      db.prepare('SELECT external_id AS externalId, created_at AS createdAt FROM demo_calendar_events WHERE idempotency_key = ?').get(key) as
        | { externalId: string; createdAt: string }
        | undefined,
    insert: (row) =>
      void db
        .prepare('INSERT INTO demo_calendar_events (external_id, idempotency_key, payload_json, created_at) VALUES (?, ?, ?, ?)')
        .run(row.externalId, row.idempotencyKey, row.payloadJson, row.createdAt),
  };
}

/**
 * Wires the runtime: database, adapters, engine. The runtime itself never
 * makes network requests; live Google calls are executed by main.
 */
export function createRuntime(opts: RuntimeOptions): Runtime {
  const clock = opts.clock ?? systemClock;
  const db = openDatabase(join(opts.dataDir, DB_FILENAME));
  const prefsRepo = new Repository(db);
  prefsRepo.migrateDoorbellDefault(clock.now().toISOString());
  const mode: 'demo' | 'live' = opts.mode ?? (opts.forceDemo ? 'demo' : prefsRepo.getPreferences().liveMode ? 'live' : 'demo');
  // In demo mode the Muse adapter gets a bridge that refuses everything.
  const google = mode === 'live' ? (opts.google ?? NO_GOOGLE) : NO_GOOGLE;

  const academic = new FixtureAcademicAdapter(clock);
  const calendar = new DemoCalendarAdapter(sqliteDemoEventStore(db), clock);
  const messages = mode === 'live' ? (opts.messages ?? NO_MESSAGES) : NO_MESSAGES;
  const muse = new MuseBridgeAdapter(google, () => prefsRepo.getPreferences().muse, clock, opts.random, messages, () => prefsRepo.getPreferences().instinct);
  const headsUps = new HeadsUpWatcher({
    db, repo: prefsRepo, google, clock, mode, prefs: () => prefsRepo.getPreferences(), onChange: opts.onChange, autoSchedule: opts.autoSchedule,
  });
  const engine = new TaskEngine({
    db,
    clock,
    mode,
    ids: opts.ids ?? randomIds,
    adapters: [academic, calendar, muse],
    connections: (m, prefs) => [
      adapterConnection(academic, 'Academic (demo fixtures)', 'Fictional fixture course; no network or account.'),
      adapterConnection(calendar, 'Calendar (simulated)', 'Simulated calendar; receipts are labeled DEMO and nothing real changes.'),
      museConnection(m, prefs.muse),
      instinctConnection(m, prefs.muse, prefs.instinct),
      ...STATIC_CONNECTIONS,
    ],
    museReadiness: async () => {
      const res = await google.execute({ op: 'status' });
      if (!res.ok) return { ok: false, reason: res.message };
      const status = GoogleStatusValue.safeParse(res.value);
      if (!status.success || !status.data.connected) return { ok: false, reason: 'Google is not connected (Settings → Google account).' };
      if (!status.data.scopesOk) return { ok: false, reason: 'Google access is missing Sheets or Gmail-send permission; reconnect.' };
      return { ok: true };
    },
    desktop: opts.desktop,
    // Demo mode never gets a model bridge, so it can never construct or call a model client.
    model: mode === 'live' ? opts.model : undefined,
    pacing: opts.pacing,
    random: opts.random,
    autoSchedule: opts.autoSchedule,
    randomBytes: opts.randomBytes,
    onChange: opts.onChange,
    extraSnapshot: () => ({ headsUps: prefsRepo.listHeadsUps(), headsUpWatch: headsUps.status }),
    onPreferencesChanged: () => headsUps.resetHeader(),
  });
  return {
    db,
    engine,
    headsUps,
    start() {
      engine.start();
      headsUps.start();
    },
    calendar,
    async close() {
      headsUps.stop();
      await engine.stop();
      db.close();
    },
  };
}
