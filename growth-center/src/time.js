// Time helpers. Every source timestamp is Asia/Kolkata (+05:30, no DST).
// Internally: ISO strings with explicit +05:30 offset for storage/display,
// epoch milliseconds for comparisons. An as-of DATE means the END of that day in IST.

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
export const DAY_MS = 86400 * 1000;
const EXCEL_EPOCH_DAYS = 25569; // days between 1899-12-30 and 1970-01-01

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Excel serial (IST wall-clock) -> ISO datetime string with +05:30 offset, rounded to the second. */
export function serialToIsoIST(serial) {
  const wallMs = Math.round(((serial - EXCEL_EPOCH_DAYS) * DAY_MS) / 1000) * 1000;
  const d = new Date(wallMs); // treat as UTC fields == IST wall clock
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
}

/** Excel serial -> YYYY-MM-DD (date part of the IST wall clock). */
export function serialToDate(serial) {
  return serialToIsoIST(serial).slice(0, 10);
}

/** epoch ms -> ISO string in IST. */
export function msToIsoIST(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
}

/** epoch ms -> YYYY-MM-DD in IST. */
export function msToDateIST(ms) {
  return msToIsoIST(ms).slice(0, 10);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;

export function isDateString(s) {
  return typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

/**
 * Normalize any accepted datetime input (Excel serial, ISO with/without offset, "YYYY-MM-DD HH:MM")
 * into an ISO string with +05:30. Inputs without an explicit offset are read as IST wall-clock.
 * Returns null for empty input; throws on unparseable input.
 */
export function normalizeDateTime(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return serialToIsoIST(v);
  const s = String(v).trim();
  if (s === '') return null;
  if (/^\d+(\.\d+)?$/.test(s)) return serialToIsoIST(Number(s));
  if (DATE_RE.test(s)) return `${s}T00:00:00+05:30`;
  const m = s.match(DATETIME_RE);
  if (!m) throw new Error(`Unrecognised datetime "${s}"`);
  const [, date, hh, mm, ss = '00', tz] = m;
  if (!tz) return `${date}T${hh}:${mm}:${ss}+05:30`;
  const ms = Date.parse(`${date}T${hh}:${mm}:${ss}${tz === 'Z' ? 'Z' : tz.length === 5 ? `${tz.slice(0, 3)}:${tz.slice(3)}` : tz}`);
  if (Number.isNaN(ms)) throw new Error(`Unrecognised datetime "${s}"`);
  return msToIsoIST(ms);
}

/** Normalize a date-only input (Excel serial, YYYY-MM-DD, or a datetime) into YYYY-MM-DD (IST). */
export function normalizeDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return serialToDate(v);
  const s = String(v).trim();
  if (s === '') return null;
  if (/^\d+(\.\d+)?$/.test(s)) return serialToDate(Number(s));
  if (isDateString(s)) return s;
  return normalizeDateTime(s).slice(0, 10);
}

/** Parse a stored ISO datetime into epoch ms (NaN if missing). */
export function toMs(iso) {
  if (!iso) return NaN;
  return Date.parse(iso);
}

/** End of the given IST calendar day, as epoch ms (inclusive cutoff). */
export function endOfDayMs(dateStr) {
  return Date.parse(`${dateStr}T23:59:59.999+05:30`);
}

/** Start of the given IST calendar day, as epoch ms. */
export function startOfDayMs(dateStr) {
  return Date.parse(`${dateStr}T00:00:00.000+05:30`);
}

export function addDays(dateStr, n) {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + n * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

export function diffDays(a, b) {
  // whole days from date a to date b (b - a)
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

export function dateRange(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** ISO week label (Monday-start) for a YYYY-MM-DD date: returns the Monday date. */
export function weekStart(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  return addDays(dateStr, -dow);
}

export function formatDateLabel(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
