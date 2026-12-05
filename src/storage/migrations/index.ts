import { migration0001 } from './0001_initial';
import { migration0002 } from './0002_input_requests';
import { migration0003 } from './0003_model_usage';
import { migration0004 } from './0004_calendar_workflows';
import { migration0005 } from './0005_heads_ups';
import { migration0006 } from './0006_message_speech';
import { migration0007 } from './0007_task_parent';
import { migration0008 } from './0008_focus';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: readonly Migration[] = [migration0001, migration0002, migration0003, migration0004, migration0005, migration0006, migration0007, migration0008];
