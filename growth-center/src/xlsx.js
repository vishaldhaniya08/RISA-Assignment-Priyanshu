// Minimal, dependency-free .xlsx reader (Office Open XML).
// Supports: ZIP (stored/deflate), shared strings, inline strings, numbers, booleans.
// Returns raw cell values; type interpretation (dates etc.) is done by the importer
// using the table schema, because xlsx stores dates as plain serial numbers.

import zlib from 'node:zlib';

function readZip(buf) {
  // Locate End Of Central Directory record (signature 0x06054b50).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid .xlsx file (zip directory not found)');
  const entries = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < entries; n++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) throw new Error('Corrupt zip central directory');
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    files.set(name, { method, raw });
  }
  return {
    has: (name) => files.has(name),
    text(name) {
      const f = files.get(name);
      if (!f) return null;
      const data = f.method === 0 ? f.raw : f.method === 8 ? zlib.inflateRawSync(f.raw) : null;
      if (!data) throw new Error(`Unsupported zip compression method ${f.method} for ${name}`);
      return data.toString('utf8');
    },
  };
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

function textRuns(xml) {
  // Concatenate <t> runs, skipping phonetic <rPh> blocks.
  const cleaned = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(cleaned))) out += m[1] ? decodeXml(m[1]) : '';
  return out;
}

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Parse an .xlsx buffer into { sheetName: Array<Array<value>> } (row-major, sparse cells filled with null). */
export function readXlsx(buffer) {
  const zip = readZip(buffer);
  const wb = zip.text('xl/workbook.xml');
  if (!wb) throw new Error('Not a valid .xlsx file (workbook.xml missing)');
  const rels = zip.text('xl/_rels/workbook.xml.rels') || '';
  const relMap = new Map();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    relMap.set(attr(m[1], 'Id'), attr(m[1], 'Target'));
  }
  const sstXml = zip.text('xl/sharedStrings.xml');
  const shared = [];
  if (sstXml) for (const m of sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textRuns(m[1]));

  const sheets = {};
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = attr(m[1], 'name');
    const rid = attr(m[1], 'r:id');
    let target = relMap.get(rid);
    if (!target) continue;
    target = target.replace(/^\//, '');
    const path = target.startsWith('xl/') ? target : `xl/${target}`;
    const xml = zip.text(path);
    if (!xml) continue;
    const rows = [];
    for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const body = rm[1] || '';
      const row = [];
      for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1];
        const inner = cm[2] || '';
        const ref = attr(a, 'r');
        const idx = ref ? colIndex(ref) : row.length;
        const t = attr(a, 't');
        let value = null;
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const v = vMatch ? decodeXml(vMatch[1]) : null;
        if (t === 's') value = v === null ? null : shared[Number(v)] ?? null;
        else if (t === 'inlineStr') value = textRuns(inner);
        else if (t === 'str') value = v;
        else if (t === 'b') value = v === null ? null : v === '1';
        else if (t === 'e') value = null;
        else value = v === null || v === '' ? null : Number(v);
        while (row.length < idx) row.push(null);
        row[idx] = value;
      }
      rows.push(row);
    }
    sheets[name] = rows;
  }
  return sheets;
}

/** Convert a 2D sheet (first row = header) into objects, dropping fully empty rows. */
export function sheetToObjects(rows) {
  if (!rows || rows.length === 0) return [];
  const header = rows[0].map((h) => (h === null ? null : String(h).trim()));
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => v === null || v === '')) continue;
    const obj = {};
    header.forEach((h, j) => {
      if (h) obj[h] = r[j] === undefined ? null : r[j];
    });
    out.push(obj);
  }
  return out;
}
