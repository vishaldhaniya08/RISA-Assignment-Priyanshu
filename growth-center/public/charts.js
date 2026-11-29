// Minimal SVG charts (no dependencies): line, stacked columns, horizontal bars.
// Thin marks, 2px lines, hairline grid, one y-axis, legend for ≥2 series, hover tooltips.
// All text set via textContent (data is never markup).

const NS = 'http://www.w3.org/2000/svg';
const registry = new Set();
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { for (const fn of registry) fn(); }, 120);
});

function svgEl(tag, attrs = {}, style = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (style) e.setAttribute('style', style);
  return e;
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function niceTicks(max, count = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export const compact = (v) => {
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(1).replace(/\.0$/, '')}L`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  return Math.round(v).toLocaleString('en-IN');
};

function legend(series, box = false) {
  const lg = el('div', 'legend');
  for (const s of series) {
    const sp = el('span');
    const i = el('i', box ? 'box' : '');
    i.style.background = s.color;
    sp.append(i, document.createTextNode(s.name));
    lg.append(sp);
  }
  return lg;
}

function mount(container, render) {
  const wrap = el('div', 'chart');
  container.replaceChildren(wrap);
  const draw = () => { if (!wrap.isConnected) { registry.delete(draw); return; } render(wrap, Math.max(280, wrap.clientWidth || container.clientWidth || 600)); };
  registry.add(draw);
  requestAnimationFrame(draw);
  return wrap;
}

function tooltipBox(wrap) {
  const tt = el('div', 'tooltip hidden');
  wrap.append(tt);
  return {
    show(x, y, title, rows) {
      tt.replaceChildren();
      tt.append(el('div', 'tt-title', title));
      for (const r of rows) {
        const row = el('div', 'tt-row');
        const left = el('span');
        if (r.color) { const i = el('i'); i.style.background = r.color; left.append(i); }
        left.append(document.createTextNode(r.label));
        row.append(left, el('b', '', r.value));
        tt.append(row);
      }
      tt.classList.remove('hidden');
      const w = tt.offsetWidth; const W = wrap.clientWidth;
      tt.style.left = `${Math.min(Math.max(0, x + 14), W - w)}px`;
      tt.style.top = `${Math.max(0, y - 10)}px`;
    },
    hide() { tt.classList.add('hidden'); },
  };
}

/**
 * Line chart. opts: { labels: string[], series: [{name, values, color, dash?, faint?}], height, yFmt, xFmt, refLines: [{value, label}] }
 */
export function lineChart(container, opts) {
  const { labels, series, height = 240, yFmt = compact, xFmt = (d) => d.slice(5), refLines = [] } = opts;
  return mount(container, (wrap, W) => {
    wrap.replaceChildren();
    if (series.length > 1) wrap.append(legend(series));
    const H = height; const m = { t: 10, r: 16, b: 24, l: 48 };
    const allVals = series.flatMap((s) => s.values.filter((v) => v !== null && v !== undefined));
    const max = Math.max(1, ...allVals, ...refLines.map((r) => r.value));
    const ticks = niceTicks(max);
    const top = ticks[ticks.length - 1];
    const x = (i) => m.l + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - m.l - m.r));
    const y = (v) => m.t + (1 - v / top) * (H - m.t - m.b);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.ariaLabel || 'Line chart' });
    for (const t of ticks) {
      svg.append(svgEl('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'baseline' : 'gridline' }));
      const tx = svgEl('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end' });
      tx.textContent = yFmt(t);
      svg.append(tx);
    }
    const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((W - m.l) / 70))));
    labels.forEach((d, i) => {
      if (i % every !== 0 && i !== labels.length - 1) return;
      if (i === labels.length - 1 && i % every !== 0 && labels.length - 1 - Math.floor((labels.length - 1) / every) * every < every / 2) return;
      const tx = svgEl('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' });
      tx.textContent = xFmt(d);
      svg.append(tx);
    });
    for (const r of refLines) {
      svg.append(svgEl('line', { x1: m.l, x2: W - m.r, y1: y(r.value), y2: y(r.value) }, 'stroke: var(--ink-3); stroke-width: 1'));
      const tx = svgEl('text', { x: W - m.r, y: y(r.value) - 5, 'text-anchor': 'end' }, 'fill: var(--ink-2); font-weight: 600');
      tx.textContent = r.label;
      svg.append(tx);
    }
    for (const s of series) {
      let d = '';
      s.values.forEach((v, i) => { if (v === null || v === undefined) return; d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
      if (s.area) svg.append(svgEl('path', { d: `${d}L${x(s.values.length - 1)},${y(0)}L${x(0)},${y(0)}Z` }, `fill: ${s.color}; opacity: 0.1`));
      svg.append(svgEl('path', { d, fill: 'none' }, `stroke: ${s.color}; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round;${s.dash ? ' stroke-dasharray: 5 4;' : ''}`));
      // end marker + direct label for the endpoint
      let li = s.values.length - 1;
      while (li >= 0 && (s.values[li] === null || s.values[li] === undefined)) li--;
      if (li >= 0) svg.append(svgEl('circle', { cx: x(li), cy: y(s.values[li]), r: 4 }, `fill: ${s.color}; stroke: var(--surface); stroke-width: 2`));
    }
    const cross = svgEl('line', { y1: m.t, y2: H - m.b }, 'stroke: var(--axis); stroke-width: 1; display: none');
    svg.append(cross);
    const dots = series.map((s) => { const c = svgEl('circle', { r: 4 }, `fill: ${s.color}; stroke: var(--surface); stroke-width: 2; display: none`); svg.append(c); return c; });
    const hit = svgEl('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: 'transparent' });
    svg.append(hit);
    wrap.append(svg);
    const tt = tooltipBox(wrap);
    const move = (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) / rect.width) * W;
      const i = Math.round(((px - m.l) / (W - m.l - m.r)) * (labels.length - 1));
      if (i < 0 || i >= labels.length) return;
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.style.display = '';
      series.forEach((s, k) => { const v = s.values[i]; if (v === null || v === undefined) { dots[k].style.display = 'none'; return; } dots[k].setAttribute('cx', x(i)); dots[k].setAttribute('cy', y(v)); dots[k].style.display = ''; });
      tt.show((x(i) / W) * rect.width, (m.t / H) * rect.height, opts.tipTitle ? opts.tipTitle(labels[i]) : labels[i], series.filter((s) => s.values[i] !== null && s.values[i] !== undefined).map((s) => ({ label: s.name, value: (opts.tipFmt || yFmt)(s.values[i]), color: s.color })));
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerleave', () => { cross.style.display = 'none'; dots.forEach((d) => { d.style.display = 'none'; }); tt.hide(); });
  });
}

/** Stacked columns. opts: { labels, series: [{name, values, color}], height, yFmt, xFmt } */
export function stackedColumns(container, opts) {
  const { labels, series, height = 240, yFmt = compact, xFmt = (d) => d.slice(5) } = opts;
  return mount(container, (wrap, W) => {
    wrap.replaceChildren();
    wrap.append(legend(series, true));
    const H = height; const m = { t: 10, r: 8, b: 24, l: 44 };
    const totals = labels.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0));
    const ticks = niceTicks(Math.max(1, ...totals));
    const top = ticks[ticks.length - 1];
    const y = (v) => m.t + (1 - v / top) * (H - m.t - m.b);
    const band = (W - m.l - m.r) / labels.length;
    const bw = Math.min(24, band * 0.7);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.ariaLabel || 'Stacked column chart' });
    for (const t of ticks) {
      svg.append(svgEl('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'baseline' : 'gridline' }));
      const tx = svgEl('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end' });
      tx.textContent = yFmt(t);
      svg.append(tx);
    }
    wrap.append(svg);
    const tt = tooltipBox(wrap);
    const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((W - m.l) / 56))));
    labels.forEach((lab, i) => {
      const cx = m.l + band * i + band / 2;
      let acc = 0;
      const g = svgEl('g');
      const segs = series.map((s) => ({ s, v: Math.max(0, s.values[i] || 0) })).filter((p) => p.v > 0);
      segs.forEach((p, k) => {
        const y0 = y(acc); const y1 = y(acc + p.v);
        acc += p.v;
        const h = Math.max(0, y0 - y1 - (k < segs.length - 1 ? 2 : 0));
        const isTop = k === segs.length - 1;
        const r = isTop ? Math.min(4, h / 2, bw / 2) : 0;
        const xL = cx - bw / 2; const yT = y1 + (k < segs.length - 1 ? 2 : 0);
        const d = r > 0
          ? `M${xL},${y0}V${yT + r}Q${xL},${yT} ${xL + r},${yT}H${xL + bw - r}Q${xL + bw},${yT} ${xL + bw},${yT + r}V${y0}Z`
          : `M${xL},${y0}V${yT}H${xL + bw}V${y0}Z`;
        g.append(svgEl('path', { d }, `fill: ${p.s.color}`));
      });
      const hit = svgEl('rect', { x: m.l + band * i, y: m.t, width: band, height: H - m.t - m.b, fill: 'transparent' });
      hit.addEventListener('pointermove', (ev) => {
        const rect = svg.getBoundingClientRect();
        tt.show(((cx) / W) * rect.width, (ev.clientY - rect.top), opts.tipTitle ? opts.tipTitle(lab) : lab, [
          ...series.map((s) => ({ label: s.name, value: (opts.tipFmt || yFmt)(s.values[i] || 0), color: s.color })).reverse(),
          { label: 'Total', value: (opts.tipFmt || yFmt)(totals[i]) },
        ]);
      });
      hit.addEventListener('pointerleave', () => tt.hide());
      svg.append(g, hit);
      if (i % every === 0) {
        const tx = svgEl('text', { x: cx, y: H - 6, 'text-anchor': 'middle' });
        tx.textContent = xFmt(lab);
        svg.append(tx);
      }
    });
  });
}

/** Horizontal bars (HTML). opts: { items: [{label, value, color?, display?, note?}], ref?: {value, label}, fmt } */
export function hBars(container, opts) {
  const { items, ref = null, fmt = compact } = opts;
  const max = Math.max(1, ...items.map((i) => i.value || 0), ref ? ref.value : 0);
  const wrap = el('div', 'funnel');
  for (const it of items) {
    const row = el('div', 'funnel-row');
    const lab = el('div', 'funnel-label');
    if (it.color) { const sw = el('span', 'swatch'); sw.style.background = it.color; sw.style.marginRight = '6px'; lab.append(sw); }
    lab.append(document.createTextNode(it.label));
    const bar = el('div', 'funnel-bar');
    const fill = el('span');
    fill.style.width = `${Math.max(0, ((it.value || 0) / max) * 100)}%`;
    if (it.color) fill.style.background = it.color;
    bar.append(fill);
    if (ref) {
      const r = el('i');
      r.setAttribute('style', `position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--ink);left:calc(${(ref.value / max) * 100}% - 1px)`);
      r.title = ref.label;
      bar.append(r);
    }
    const val = el('div', `funnel-conv${it.flag ? ' low' : ''}`, it.display ?? fmt(it.value));
    row.append(lab, bar, val);
    if (it.note) row.title = it.note;
    wrap.append(row);
  }
  if (ref) {
    const note = el('div', 'subtle');
    note.textContent = `Black marker = ${ref.label}`;
    wrap.append(note);
  }
  container.replaceChildren(wrap);
  return wrap;
}
