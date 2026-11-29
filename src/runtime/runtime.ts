import { join } from 'node:path';
import { openDatabase, type Db } from '../storage/database';
import { DemoCalendarAdapter, type DemoEventStore } from '../adapters/demo-calendar';
import { FixtureAcademicAdapter } from '../adapters/fixture-academic';
import { STATIC_CONNECTIONS, adapterConnection } from '../adapters/registry';
import type { DemoPacing } from '../agents/demo-planner';
import { TaskEngine, type DesktopBridge } from './engine';
import { systemClock, type Clock } from './clock';
import { randomIds, type IdGenerator } from './ids';

export const DB_FILENAME = 'somi.db';

export interface RuntimeOptions {
  dataDir: string;
  desktop: DesktopBridge;
  clock?: Clock;
  ids?: IdGenerator;
  pacing?: DemoPacing;
  autoSchedule?: boolean;
  onChange?: () => void;
}

export interface Runtime {
  db: Db;
  engine: TaskEngine;
  calendar: DemoCalendarAdapter;
  close(): Promise<void>;
}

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

/** Wires the demo runtime: database, demo adapters, engine. No network. */
export function createRuntime(opts: RuntimeOptions): Runtime {
  const clock = opts.clock ?? systemClock;
  const db = openDatabase(join(opts.dataDir, DB_FILENAME));
  const academic = new FixtureAcademicAdapter(clock);
  const calendar = new DemoCalendarAdapter(sqliteDemoEventStore(db), clock);
  const engine = new TaskEngine({
    db,
    clock,
    ids: opts.ids ?? randomIds,
    adapters: [academic, calendar],
    connections: [
      adapterConnection(academic, 'Academic (demo fixtures)', 'Fictional fixture course; no network or account.'),
      adapterConnection(calendar, 'Calendar (simulated)', 'Simulated calendar; receipts are labeled DEMO and nothing real changes.'),
      ...STATIC_CONNECTIONS,
    ],
    desktop: opts.desktop,
    pacing: opts.pacing,
    autoSchedule: opts.autoSchedule,
    onChange: opts.onChange,
  });
  return {
    db,
    engine,
    calendar,
    async close() {
      await engine.stop();
      db.close();
    },
  };
}
