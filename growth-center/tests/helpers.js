import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';
import { GrowthService } from '../src/service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SOURCE = path.join(here, '..', 'data', 'source', 'attendee_dataset.xlsx');

/** Fresh store + service on a throwaway database. */
export function freshService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'growth-test-'));
  const store = new Store({ dbPath: path.join(dir, 'test.db'), sourceXlsx: SOURCE });
  return { store, service: new GrowthService(store), dir };
}
