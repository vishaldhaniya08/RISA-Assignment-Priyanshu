// Independent recomputation of the headline numbers straight from the raw workbook rows, using
// deliberately simple code that does NOT use the analytics engine — then compares with the engine.
//   npm run verify

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, sheetToObjects } from '../src/xlsx.js';
import { importWorkbook } from '../src/importer.js';
import { buildIndex, computeSnapshot } from '../src/analytics.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', 'data', 'source', 'attendee_dataset.xlsx');
const buf = fs.readFileSync(file);

// ---- independent path: raw sheets, Excel serials, manual de-dup
const raw = readXlsx(buf);
const rows = (sheet) => sheetToObjects(raw[sheet]);
const dedupe = (list, key) => [...new Map(list.map((r) => [r[key], r])).values()];
const people = rows('People');
const type = new Map(people.map((p) => [p.person_id, p.person_type]));
const regs = rows('Registrations');
const checkins = dedupe(rows('Check-ins'), 'event_id');
const daily = dedupe(rows('Daily Marketing'), 'activity_id');
const hist = dedupe(rows('Registration History'), 'history_id');
const latest = new Map();
for (const h of hist) { const c = latest.get(h.registration_id); if (!c || h.effective_at > c.effective_at) latest.set(h.registration_id, h); }
const extRegs = regs.filter((r) => type.get(r.person_id) === 'external');
const visitors = new Set(checkins.filter((c) => c.result === 'admitted' && c.verification === 'verified' && type.get(c.person_id) === 'external').map((c) => c.person_id));
const registeredPeople = new Set(extRegs.map((r) => r.person_id));
const independent = {
  identified_external: people.filter((p) => p.person_type === 'external').length,
  registrations: new Set(extRegs.map((r) => r.person_id)).size,
  confirmed: extRegs.filter((r) => latest.get(r.registration_id)?.status === 'confirmed').length,
  cancelled: extRegs.filter((r) => latest.get(r.registration_id)?.status === 'cancelled').length,
  visitors: visitors.size,
  registered_visitors: [...visitors].filter((p) => registeredPeople.has(p)).length,
  walk_in_visitors: [...visitors].filter((p) => !registeredPeople.has(p)).length,
  spend: daily.reduce((s, d) => s + d.marketing_spend_inr, 0),
  paid_social_spend: daily.filter((d) => d.campaign_id === 'C02').reduce((s, d) => s + d.marketing_spend_inr, 0),
};

// ---- engine path
const { tables } = importWorkbook(buf);
const snap = computeSnapshot(buildIndex(tables), tables.event[0].history_end);
const t = snap.totals;
const engine = {
  identified_external: t.identified_external,
  registrations: t.registrations,
  confirmed: t.status.confirmed,
  cancelled: t.status.cancelled,
  visitors: t.visitors,
  registered_visitors: t.registered_visitors,
  walk_in_visitors: t.walk_in_visitors,
  spend: t.spend,
  paid_social_spend: snap.campaigns.find((c) => c.campaign_id === 'C02').spend,
};

let ok = true;
console.log(`As of ${snap.as_of} (end of day IST)\n`);
console.log('metric'.padEnd(24), 'independent'.padStart(12), 'engine'.padStart(12), '  match');
for (const k of Object.keys(independent)) {
  const m = independent[k] === engine[k];
  ok &&= m;
  console.log(k.padEnd(24), String(independent[k]).padStart(12), String(engine[k]).padStart(12), m ? '  ✓' : '  ✗ MISMATCH');
}
console.log(ok ? '\nAll headline numbers match.' : '\nMismatch found!');
process.exit(ok ? 0 : 1);
