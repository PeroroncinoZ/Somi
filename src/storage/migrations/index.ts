import { migration0001 } from './0001_initial';
import { migration0002 } from './0002_input_requests';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: readonly Migration[] = [migration0001, migration0002];
