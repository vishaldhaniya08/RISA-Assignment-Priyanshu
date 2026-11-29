// Import + normalization of source data (xlsx workbook or per-table CSV).
// - coerces types by schema (Excel date serials and ISO text both become IST ISO strings)
// - de-duplicates exact repeats on the stable ID (import-retry copies) and reports them
// - flags conflicting duplicates (same ID, different content) instead of silently merging

import { readXlsx, sheetToObjects } from './xlsx.js';
import { parseCsv } from './csv.js';
import { SOURCE_TABLES, ALL_TABLES, tableSchema } from './schema.js';
import { normalizeDate, normalizeDateTime } from './time.js';

export function coerceValue(field, v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  switch (field.type) {
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/[,₹\s]/g, ''));
      if (!Number.isFinite(n)) throw new Error(`"${field.name}" must be a number (got "${v}")`);
      return n;
    }
    case 'boolean':
      if (typeof v === 'boolean') return v;
      return ['true', '1', 'yes', 'y'].includes(String(v).trim().toLowerCase());
    case 'date':
      return normalizeDate(v);
    case 'datetime':
      return normalizeDateTime(v);
    case 'enum': {
      const s = String(v).trim();
      if (field.values && !field.values.includes(s)) {
        throw new Error(`"${field.name}" must be one of ${field.values.join(', ')} (got "${s}")`);
      }
      return s;
    }
    default:
      return String(v).trim();
  }
}

/** Normalize raw rows for one table. Returns { rows, report }. */
export function normalizeTable(tableName, rawRows) {
  const schema = tableSchema(tableName);
  const report = { table: tableName, input_rows: rawRows.length, exact_duplicates: 0, conflicting_duplicates: [], errors: [], missing_key: 0 };
  const byKey = new Map();
  rawRows.forEach((raw, i) => {
    const row = {};
    try {
      for (const field of schema.fields) {
        if (field.app && raw[field.name] === undefined) continue;
        row[field.name] = coerceValue(field, raw[field.name]);
      }
    } catch (e) {
      report.errors.push(`row ${i + 2}: ${e.message}`);
      return;
    }
    let key = row[schema.key];
    if (!key && schema.generatedKey) { key = schema.generatedKey(row, i); row[schema.key] = key; }
    if (!key) { report.missing_key++; return; }
    if (byKey.has(key)) {
      if (JSON.stringify(byKey.get(key)) === JSON.stringify(row)) report.exact_duplicates++;
      else { report.conflicting_duplicates.push(key); byKey.set(key, row); }
      return;
    }
    byKey.set(key, row);
  });
  const rows = [...byKey.values()];
  report.output_rows = rows.length;
  return { rows, report };
}

/** Import every known source table from an .xlsx buffer. Unknown sheets are ignored. */
export function importWorkbook(buffer) {
  const sheets = readXlsx(buffer);
  const tables = {};
  const reports = [];
  for (const [name, def] of Object.entries(SOURCE_TABLES)) {
    if (!sheets[def.sheet]) continue;
    const { rows, report } = normalizeTable(name, sheetToObjects(sheets[def.sheet]));
    tables[name] = rows;
    reports.push(report);
  }
  return { tables, reports, sheetsFound: Object.keys(sheets) };
}

/** Resolve which table a CSV belongs to from its file name (e.g. "lead_interactions.csv"). */
export function tableForCsvName(fileName) {
  const base = String(fileName || '').toLowerCase().split(/[\\/]/).pop();
  for (const [name, def] of Object.entries(ALL_TABLES)) {
    if (def.csv === base || `${name}.csv` === base) return name;
  }
  return null;
}

export function importCsv(tableName, text) {
  return normalizeTable(tableName, parseCsv(text));
}
