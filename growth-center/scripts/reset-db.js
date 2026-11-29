// Reset the database to the original dataset + seed app data.   npm run reset
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || path.join(here, '..', 'data');
const store = new Store({ dbPath: path.join(dataDir, 'growth.db'), sourceXlsx: path.join(here, '..', 'data', 'source', 'attendee_dataset.xlsx') });
store.resetToOriginal('cli');
console.log(`Reset ${path.join(dataDir, 'growth.db')} to the original dataset.`);
