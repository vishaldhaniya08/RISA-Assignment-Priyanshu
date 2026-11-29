// Builds the 3-slide strategy deck (slides/deck.html) from analysis/model_output.json so every
// number on the slides is traceable to the model. Render to PDF with:  node slides/render-pdf.cjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const M = JSON.parse(fs.readFileSync(path.join(here, '..', 'analysis', 'model_output.json'), 'utf8'));
const CANDIDATE = 'Priyanshu Badal';

const n = (x) => Math.round(x).toLocaleString('en-IN');
const inr = (x) => `₹${n(x)}`;
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const E = M.evidence_2025.totals;
const C = M.evidence_2025.channels;
const base = M.base.totals; const str = M.stretch.totals;
const round100 = (x) => Math.round(x / 100) * 100;
const bets = Object.fromEntries(M.bets.map((b) => [b.id, b]));

// ---------------------------------------------------------------- waterfall SVG (stretch path)
function waterfall() {
  const steps = M.stretch.waterfall;
  const W = 560; const H = 250; const m = { l: 34, r: 8, t: 14, b: 40 };
  const max = 3900; const y = (v) => m.t + (1 - v / max) * (H - m.t - m.b);
  const bw = (W - m.l - m.r) / steps.length;
  const labels = ['2025\nactual', 'Status quo\n₹3.0L', 'Cut cold\npaid', '#1\nCampus', '#2\nReferrals', '#3\nShow-up', '#4\nAmplify', '#5\nRecovery'];
  let out = `<svg viewBox="0 0 ${W} ${H + 18}" width="100%" role="img" aria-label="Waterfall from 2025 visitors to the stretch target">`;
  for (const t of [0, 1000, 2000, 3000]) out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="${t ? '#e7e7e7' : '#c2c2c2'}"/><text x="${m.l - 5}" y="${y(t) + 3}" text-anchor="end" class="ax">${t ? `${t / 1000}K` : '0'}</text>`;
  steps.forEach((s, i) => {
    const x = m.l + i * bw + bw * 0.18; const w = bw * 0.64;
    const isTotal = i === 0;
    const prev = i === 0 ? 0 : steps[i - 1].visitors;
    const top = isTotal ? s.visitors : Math.max(prev, s.visitors);
    const bot = isTotal ? 0 : Math.min(prev, s.visitors);
    const color = isTotal ? '#7c818b' : s.delta >= 0 ? '#257de0' : '#dc3c3d';
    out += `<rect x="${x}" y="${y(top)}" width="${w}" height="${Math.max(1.5, y(bot) - y(top))}" rx="2" fill="${color}"/>`;
    const lab = isTotal ? n(s.visitors) : `${s.delta >= 0 ? '+' : '−'}${n(Math.abs(s.delta))}`;
    out += `<text x="${x + w / 2}" y="${y(top) - 5}" text-anchor="middle" class="vl">${lab}</text>`;
    if (i < steps.length - 1) out += `<line x1="${x + w}" x2="${x + bw}" y1="${y(s.visitors)}" y2="${y(s.visitors)}" stroke="#9aa0a8" stroke-dasharray="2 2"/>`;
    labels[i].split('\n').forEach((t, k) => { out += `<text x="${x + w / 2}" y="${H - m.b + 16 + k * 12}" text-anchor="middle" class="xl">${t}</text>`; });
  });
  // final total bar
  const fx = m.l + steps.length * bw - bw * 0.2;
  out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(str.visitors)}" y2="${y(str.visitors)}" stroke="#3949c7" stroke-width="1.2"/><text x="${m.l + 4}" y="${y(str.visitors) - 26}" class="vl strong" style="fill:#3949c7">Stretch ${n(str.visitors)}</text>`;
  out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(base.visitors)}" y2="${y(base.visitors)}" stroke="#006c10" stroke-dasharray="4 3"/><text x="${m.l + 4}" y="${y(str.visitors) - 12}" class="vl" style="fill:#006c10">Base (same bets, conservative values) ${n(base.visitors)} — dashed</text>`;
  void fx;
  return `${out}</svg>`;
}

// ---------------------------------------------------------------- funnel table (2025 vs base vs stretch)
function funnelRows() {
  const regVis = (t, r) => t.visitors - r.walk_ins - r.gate_recovered;
  const rows = [
    ['Impressions needed', n(Object.values(C).reduce((s, c) => s + c.impressions, 0)), n(base.impressions_needed), n(str.impressions_needed), 'no extra reach needed'],
    ['Identified leads', n(E.leads), n(base.leads), n(str.leads), 'campaign + sponsor codes'],
    ['Registrations', n(E.registrations), n(base.registrations), n(str.registrations), `lead→reg ${pct(E.registrations / E.leads, 0)} → ${pct(str.registrations / str.leads, 0)}`],
    ['Attendance (reg → verified)', pct(E.attendance_rate), pct(M.base.attendance_rate), pct(M.stretch.attendance_rate), 'show-up engine'],
    ['Registered visitors', n(E.registered_visitors), n(regVis(base, M.base) + M.base.gate_recovered), n(regVis(str, M.stretch) + M.stretch.gate_recovered), `gate recovers ${M.base.gate_recovered}–${M.stretch.gate_recovered}`],
    ['Walk-ins', n(E.walk_ins), n(M.base.walk_ins), n(M.stretch.walk_ins), 'metro-exit street teams'],
    ['<b>Verified visitors</b>', `<b>${n(E.visitors)}</b>`, `<b>${n(base.visitors)}</b>`, `<b>${n(str.visitors)}</b>`, '<b>north-star metric</b>'],
    ['Cost per verified visitor', inr(E.cpv), inr(base.cpv), inr(str.cpv), 'same ₹3.0L cash budget'],
  ];
  return rows.map((r) => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td><td class="r">${r[2]}</td><td class="r">${r[3]}</td><td class="mut">${r[4]}</td></tr>`).join('');
}

const css = `
@page { size: 1600px 900px; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #e9ebef; }
body { font: 13px/1.38 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #191919; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.slide { width: 1600px; height: 900px; background: #fff; margin: 0 auto 24px; position: relative; overflow: hidden; padding: 30px 40px 26px; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
@media print { body { background: #fff; } .slide { margin: 0; } }
.kicker { display: flex; justify-content: space-between; font-size: 12px; color: #666; letter-spacing: .02em; }
.kicker b { color: #3949c7; }
h1 { font-size: 30px; line-height: 1.15; margin: 8px 0 4px; letter-spacing: -.01em; }
h1 em { font-style: normal; color: #3949c7; }
.sub { font-size: 14.5px; color: #444; margin: 0 0 14px; }
h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #3949c7; margin: 0 0 6px; }
.cols { display: grid; gap: 18px; flex: 1; min-height: 0; }
.box { border: 1px solid #e3e5ea; border-radius: 10px; padding: 12px 14px; background: #fff; }
.soft { background: #f6f7f9; border-color: #eceef2; }
table { border-collapse: collapse; width: 100%; }
th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; color: #7c818b; font-weight: 650; padding: 4px 6px; border-bottom: 1px solid #dfe2e7; }
td { padding: 5px 6px; border-bottom: 1px solid #eef0f3; vertical-align: top; }
td.r, th.r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.mut { color: #666; }
.small { font-size: 11.5px; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.tile { border-radius: 10px; padding: 10px 12px; border: 1px solid #e3e5ea; }
.tile .l { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #666; font-weight: 650; }
.tile .v { font-size: 30px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
.tile .s { font-size: 12px; color: #555; }
.tile.aim { background: #eceefc; border-color: #c9cef7; }
.tile.aim .v { color: #3949c7; }
.tile.commit { background: #eef7ef; border-color: #cde8d1; }
.tile.commit .v { color: #006c10; }
ul { margin: 4px 0 0; padding-left: 17px; }
li { margin: 3px 0; }
.ax { font-size: 9.5px; fill: #7c818b; }
.xl { font-size: 9.5px; fill: #444; }
.vl { font-size: 10.5px; fill: #191919; font-weight: 650; }
.vl.strong { font-size: 11.5px; }
.pill { display: inline-block; border-radius: 999px; padding: 1px 8px; font-size: 10.5px; font-weight: 700; white-space: nowrap; }
.p-go { background: #e6f6e8; color: #006c10; }
.p-test { background: #fff5dc; color: #7a5200; }
.p-stop { background: #fdeaea; color: #b42324; }
.p-n { background: #eef0f3; color: #555; }
.foot { margin-top: 8px; font-size: 10.5px; color: #7c818b; display: flex; justify-content: space-between; gap: 20px; }
.callout { border-left: 4px solid #3949c7; background: #eceefc; padding: 8px 12px; border-radius: 0 8px 8px 0; font-size: 13px; }
.callout.warn { border-color: #f2a600; background: #fff7e3; }
.bets td { font-size: 11.5px; padding: 4px 6px; line-height: 1.3; }
.s2 .bets td { font-size: 11px; }
.bets td.rank { font-size: 20px; font-weight: 800; color: #3949c7; width: 30px; }
.bets b.t { font-size: 13px; }
.gantt { display: grid; grid-template-columns: 140px repeat(12, 1fr); gap: 1px 0; font-size: 10px; align-items: center; line-height: 1.1; }
.gantt .wk { text-align: center; color: #7c818b; }
.gantt .bar { height: 9px; border-radius: 2px; }
.ev { font-size: 11px; color: #555; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.num-big { font-size: 22px; font-weight: 750; }
.tag { font-size: 10px; font-weight: 700; color: #3949c7; text-transform: uppercase; letter-spacing: .05em; }
.src { font-size: 10px; color: #7c818b; }
`;

// ---------------------------------------------------------------- SLIDE 1
const slide1 = `
<section class="slide">
  <div class="kicker"><span><b>CampusFest · Bengaluru</b> · Challenge A — Attendee growth · Slide 1 of 3</span><span>${CANDIDATE} · RISA Labs — Associate PM, Growth</span></div>
  <h1>How high can we aim? <em>${n(round100(str.visitors))} verified attendees</em> — +${pct(str.growth_vs_2025, 0)} on the same ₹3 lakh</h1>
  <p class="sub">Commit to <b>${n(round100(base.visitors))}</b> (+${pct(base.growth_vs_2025, 0)}), aim for <b>${n(round100(str.visitors))}</b>. Growth comes from moving money to channels that convert and fixing the biggest leak — registrants who never showed up — not from buying more reach.</p>
  <div class="cols" style="grid-template-columns: 330px 1fr 540px;">
    <div style="display:flex;flex-direction:column;gap:12px">
      <div class="tiles">
        <div class="tile"><div class="l">2025 actual (data)</div><div class="v">${n(E.visitors)}</div><div class="s">${inr(E.cpv)} / visitor · ${pct(E.attendance_rate, 0)} of registrants came</div></div>
        <div class="tile"><div class="l">Capacity ceiling</div><div class="v">≈${n(round100(M.stretch.capacity.unique_visitor_cap))}</div><div class="s">3,000/day venue ÷ 70% day-1 share</div></div>
        <div class="tile commit"><div class="l">Commit — base case</div><div class="v">${n(round100(base.visitors))}</div><div class="s">+${pct(base.growth_vs_2025, 0)} · ${inr(base.cpv)} / visitor</div></div>
        <div class="tile aim"><div class="l">Aim — stretch</div><div class="v">${n(round100(str.visitors))}</div><div class="s">+${pct(str.growth_vs_2025, 0)} · ${inr(str.cpv)} / visitor</div></div>
      </div>
      <div class="box soft small"><h3>North-star metric</h3>Unique <b>external</b> people with an <b>admitted + verified</b> check-in — repeat entries counted once, staff/test/internal excluded (the dataset's own target definition).</div>
      <div class="box small"><h3>Why Bengaluru</h3>
        <ul>
          <li><b>1,106 colleges — most of any district in India</b> (Jaipur 703, Hyderabad 491, Pune 475; AISHE 2021-22). Our two best channels sell college by college, so this city has the longest runway for them.</li>
          <li>Metro-linked college clusters → walk-ins at metro exits; dense brand base → sponsor co-marketing.</li>
          <li><i>Change my mind:</i> &lt;10 partner colleges signed by week 3.</li>
        </ul></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
      <div class="box"><h3>Who we target — and why in this order (2025 evidence)</h3>
        <table class="small">
          <tr><th>Audience</th><th>Size / proxy</th><th>Evidence (2025)</th><th>Call</th></tr>
          <tr><td><b>Partner-college students</b><br><span class="mut">fests, clubs, ambassadors</span></td><td>1,106 colleges; plan 60+</td><td>lead→reg ${pct(C.C04.lead_to_reg, 0)}/${pct(C.C01.lead_to_reg, 0)} · attend ${pct(C.C04.attendance, 0)}/${pct(C.C01.attendance, 0)} · ${inr(C.C04.cpv)}–${inr(C.C01.cpv)}/visitor</td><td><span class="pill p-go">1 · scale</span></td></tr>
          <tr><td><b>Friends of registrants</b></td><td>k = ${E.referral_k.toFixed(2)} regs per registrant</td><td>lowest cost: ${inr(C.C05.cpv)}/visitor · attend ${pct(C.C05.attendance, 0)}</td><td><span class="pill p-go">2 · loop</span></td></tr>
          <tr><td><b>Student communities</b><br><span class="mut">dance, music, coding, hostels/PGs</span></td><td>group codes</td><td>attend ${pct(C.C07.attendance, 0)} · ${inr(C.C07.cpv)}/visitor</td><td><span class="pill p-go">3 · codes</span></td></tr>
          <tr><td><b>Warm searchers / form starters</b></td><td>${n(E.warm_unregistered_share * E.leads)} warm leads unregistered</td><td>organic ${inr(C.C06.cpv)}/visitor · attend ${pct(C.C06.attendance, 0)}</td><td><span class="pill p-test">4 · retarget</span></td></tr>
          <tr><td><b>Day-of walk-ins</b></td><td>metro exits near venue</td><td>${E.walk_ins} walk-ins at ₹0 campaign cost</td><td><span class="pill p-test">5 · capture</span></td></tr>
          <tr><td><b>Cold social / flat-fee creators</b></td><td>large, low intent</td><td>${inr(C.C02.cpv)}–${inr(C.C03.cpv)}/visitor · attend ${pct(C.C02.attendance, 0)} · opt-out ${pct(C.C02.opt_out, 0)}</td><td><span class="pill p-stop">cut ₹1.2L</span></td></tr>
        </table></div>
      <div class="box"><h3>Funnel model — reach → registrations → verified attendees</h3>
        <table class="small"><tr><th>Stage</th><th class="r">2025 actual</th><th class="r">Base</th><th class="r">Stretch</th><th>Driver</th></tr>${funnelRows()}</table>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:12px">
      <div class="box"><h3>From 2,050 to ${n(str.visitors)}: where every visitor comes from</h3>${waterfall()}
        <div class="src">Stretch path, bets applied in rank order. Dashed line = base case (same bets at conservative values). Red = visitors we knowingly give up to free ₹1.21L.</div></div>
      <div class="box"><h3>Why believe the number</h3>
        <ul class="small">
          <li><b>No invented conversion rates.</b> Every channel keeps its own 2025 lead→registration and attendance rate; only spend and five named levers move.</li>
          <li><b>Same money, same reach.</b> Stretch needs ≈${n(str.impressions_needed / 1000)}K impressions vs ${n(Object.values(C).reduce((s, c) => s + c.impressions, 0) / 1000)}K in 2025 — growth is conversion and attendance, not media.</li>
          <li><b>The biggest gain attacks the biggest proven leak:</b> ${n(E.registrations - E.registered_visitors)} registered no-shows (31%) in 2025; stretch needs no-shows down to ~${pct(1 - M.stretch.attendance_rate, 0)}.</li>
          <li><b>Conservative case still clears 2025's revised target</b> (2,200) by ~${n(base.visitors - 2200)}; the stretch stays at ${pct(M.stretch.capacity.utilisation, 0)} of venue capacity.</li>
        </ul></div>
      <div class="box small"><h3>Constraints modelled</h3>
        <ul class="small" style="columns:2;column-gap:18px">
          <li><b>Cash:</b> ₹3,00,000 (= 2025 revised budget), fully allocated.</li>
          <li><b>People:</b> 4 owners ≈ 48 team-weeks; bets use 23.</li>
          <li><b>Venue:</b> 3,000/day → stretch uses ${pct(M.stretch.capacity.utilisation, 0)} of capacity.</li>
          <li><b>Gate:</b> 2025 peak 400 admissions/hr and 60 confirmed registrants never got in → stretch needs ≈${n(M.stretch.capacity.gate_peak_per_hour)}/hr: 2× scanner lanes.</li>
        </ul></div>

    </div>
  </div>
  <div class="foot"><span>Model per channel: leads = 2025 leads × (plan spend ÷ 2025 spend)<sup>β</sup> (β 0.7; 0.85 campus in stretch) → × 2025 lead→reg → × attendance; bets move named parameters only. Data: CampusFest 2025 dataset (fictional), de-duplicated, end-of-day IST. Facts = data; β, capacity, bet effects = labelled assumptions (README §5).</span><span style="white-space:nowrap">Reproduce: <code>node analysis/model.mjs</code></span></div>
</section>`;

// ---------------------------------------------------------------- SLIDE 2
const betRows = [
  { b: bets.B1, owner: 'Meera (campus)', when: 'Wk 0–10 · pilot 10 colleges wk 1–3', budget: '₹1.15L (Ambassadors ₹50K + Partnerships ₹65K) · 10 team-wks', test: 'Pilot 10 colleges, then scale in waves of 20. KPIs: regs per college per week, ₹/registration (scale ≤ ₹80), attendance by college.', decision: '<span class="pill p-go">Double down</span>', concept: 'Fest-committee & club partnerships at 60+ colleges; group bundles (10+ regs unlock a stage slot / fast lane); ambassadors paid per <b>verified attendee</b>, not sign-up.', why: `Best 2025 channels: College ${pct(C.C04.attendance, 0)} attendance, ${inr(C.C04.cpv)}/visitor. Bengaluru has the most colleges in India.` },
  { b: bets.B2, owner: 'Dev (referrals)', when: 'Live wk 2 · runs to T-3 days', budget: '₹45K rewards (+ sponsor vouchers) · 3 team-wks', test: 'A/B at registration: squad reward vs plain share link (50/50). KPIs: share rate, invites per registrant, k-factor (scale ≥ 0.18).', decision: '<span class="pill p-go">Double down</span>', concept: 'Personal invite link at confirmation and in reminders; a squad of 4 unlocks fast lane + food voucher; reward paid only on the friend\'s verified check-in.', why: `Lowest cost channel (${inr(C.C05.cpv)}/visitor, ${pct(C.C05.attendance, 0)} attend); 2025 k = ${E.referral_k.toFixed(2)} without any incentive.` },
  { b: bets.B3, owner: 'Dev (ops)', when: 'Build wk 2–5 · run T-14 → event', budget: '₹40K WhatsApp msgs, QR passes, 2× scanner lanes, help desk · 4 team-wks', test: '10% randomised holdout gets today\'s emails only. KPIs: T-7 reconfirm rate, QR-pass downloads, attendance treated vs holdout.', decision: '<span class="pill p-test">Build early · scale on signal</span>', concept: 'WhatsApp T-7 "coming / can\'t come" reconfirm → seats released to the waitlist; T-2 QR pass + plan-your-day; pre-verified fast lanes and a gate help desk.', why: `${n(E.registrations - E.registered_visitors)} registered no-shows (31%) — the largest leak; email nurture showed no lift (69.0% vs 68.7%); 60 confirmed people lost at the gate.` },
  { b: bets.B4, owner: 'Nisha (community)', when: 'Codes wk 4 · sponsor pushes wk 6–10 · street teams event days', budget: '₹40K community + organic (net +₹7K) + sponsor in-kind · 4 team-wks', test: 'Start with 2 sponsors; count only code-tracked registrations. KPIs: leads per push (≥ 100), community ₹/lead (≤ ₹60), walk-in regs/hour.', decision: '<span class="pill p-test">Test small</span>', concept: 'Sponsors push the fest to their audiences for activation slots; clubs & hostels get group codes; street teams at metro exits convert walk-ins with on-spot QR.', why: `Community Groups attended at ${pct(C.C07.attendance, 0)}; ${E.walk_ins} walk-ins came at ₹0; 3 sponsor activations in 2025 were never measured.` },
  { b: bets.B5, owner: 'Arjun (performance)', when: 'From wk 3, always-on', budget: '₹15K + ₹30K paid retargeting; creators ₹15K on pay-per-attendee · 2 team-wks', test: 'Retarget vs no-retarget split of warm audiences. KPIs: recovered registrations, start→complete (scale ≥ 93%), ₹ per recovered registration (≤ ₹100).', decision: '<span class="pill p-n">Keep lean · automate</span>', concept: 'Paid media only for warm people (page visitors, abandoned starts, brochure-only) with a one-tap WhatsApp completion link; creators on pay-per-attendee codes.', why: `${n(E.warm_unregistered_share * E.leads)} warm leads (abandoned starts + brochure-only) never registered in 2025; 176 clicked a reminder and stopped.` },
];
const ganttRows = [
  ['#1 Campus engine', [[1, 3, '#9dc8f7'], [4, 10, '#257de0']]],
  ['#2 Squad referrals', [[2, 12, '#ee7fac']]],
  ['#3 Show-up engine', [[2, 5, '#b6d5f8'], [9, 12, '#00b894']]],
  ['#4 Amplify + walk-ins', [[4, 5, '#f8d38a'], [6, 10, '#f2a600'], [12, 12, '#f2a600']]],
  ['#5 Warm recovery', [[3, 12, '#6a4ce2']]],
  ['Weekly review + rules', [[1, 12, '#c2c2c2']]],
];
function gantt() {
  let g = '<div class="gantt"><div></div>';
  for (let w = 1; w <= 12; w++) g += `<div class="wk">W${w}${w === 12 ? ' 🎪' : ''}</div>`;
  for (const [name, spans] of ganttRows) {
    g += `<div>${name}</div>`;
    const cells = new Array(12).fill(null);
    for (const [a, b, c] of spans) for (let w = a; w <= b; w++) cells[w - 1] = c;
    cells.forEach((c) => { g += `<div class="bar" style="background:${c || 'transparent'}"></div>`; });
  }
  return `${g}</div>`;
}

const slide2 = `
<section class="slide s2">
  <div class="kicker"><span><b>CampusFest · Bengaluru</b> · Challenge A — Attendee growth · Slide 2 of 3</span><span>${CANDIDATE} · RISA Labs — Associate PM, Growth</span></div>
  <h1>Where we place our bets: <em>double down on campus + referrals, protect attendance</em></h1>
  <p class="sub">Five bets ranked by risk-adjusted visitors. Cash is fixed and fully allocated, so the binding constraint is a four-person team's time — every bet must earn its team-weeks.</p>
  <div class="cols" style="grid-template-columns: 1fr 380px;">
    <div class="box" style="padding:10px 12px;min-width:0">
      <table class="bets">
        <tr><th></th><th style="width:27%">Bet — concept</th><th style="width:19%">Why it can work (2025 evidence)</th><th class="r">Δ visitors<br>base / stretch</th><th style="width:17%">Budget · resources · timing</th><th style="width:21%">How we test it · KPIs</th><th>Decision</th></tr>
        ${betRows.map((r, i) => `<tr><td class="rank">${i + 1}</td><td><b class="t">${r.b.name.replace(/ \(.*\)/, '').replace(' + Day-of Walk-ins', ' + Walk-ins')}</b><br>${r.concept}</td><td class="ev">${r.why}</td><td class="r"><b>+${n(r.b.incremental_visitors_base)}</b> / <b>+${n(r.b.incremental_visitors_stretch)}</b><div class="src">EV ${r.b.expected_value} · conf ${r.b.confidence}</div></td><td class="ev">${r.budget}<br><b>${r.owner}</b> · ${r.when}</td><td class="ev">${r.test}</td><td>${r.decision}</td></tr>`).join('')}
      </table>
      <div class="src" style="margin-top:4px">Δ visitors = leave-one-out (lost if the bet is dropped from the full plan) — order-independent, fair to the multiplicative show-up engine. Base = conservative parameter values.</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <div class="box soft small"><h3>Prioritisation framework</h3>
        <ol style="margin:4px 0 0;padding-left:18px">
          <li><b>Impact</b>: leave-one-out visitors, base & stretch.</li>
          <li><b>Rank by expected value</b> = avg(base, stretch) × confidence (0.9 proven channel · 0.7 proven channel, new mechanic · 0.5 no direct evidence).</li>
          <li><b>Efficiency gate</b>: EV per team-week ≥ 20 (all five pass: ${M.bets.map((b) => b.ev_per_team_week).join(' · ')}).</li>
          <li><b>Sequence by lead time, not rank</b>: colleges need January; the show-up engine (#3) must be built before registrations peak.</li>
        </ol></div>
      <div class="box small"><h3>What we stop or avoid</h3>
        <ul>
          <li><b>Broad paid-social prospecting</b> ₹93K → ₹30K retargeting only: ${inr(C.C02.cpv)}/visitor, ${pct(C.C02.attendance, 0)} attendance, ${pct(C.C02.opt_out, 0)} opt-out.</li>
          <li><b>Flat-fee creators</b> ₹59K → ₹15K pay-per-attendee: ${inr(C.C03.cpv)}/visitor.</li>
          <li><b>Generic email blasts</b>: emailed registrants attended 69.0% vs 68.7% — no measurable effect.</li>
          <li><b>Celebrity headliner, hoardings, radio, paid tickets</b>: outside budget, unattributable, or add friction we can't model.</li>
        </ul>
        <div class="src">Cost of the cut: we knowingly give up ~${n(M.stretch.waterfall[1].visitors - M.stretch.waterfall[2].visitors)} visitors to free ₹1.21L, which the five bets turn into +${n(M.stretch.waterfall.at(-1).visitors - M.stretch.waterfall[2].visitors)}.</div></div>
      <div class="box small"><h3>Dependencies, overlap & risks</h3>
        <ul>
          <li><b>#3 multiplies every channel</b> → built first despite rank 3.</li>
          <li><b>#1↔#2 overlap</b>: referral credit only above 2025's k.</li>
          <li><b>#4 depends on sponsor deals</b>: zero cash, base counts half.</li>
          <li><b>#5 needs consent</b>: suppress 229 opted-out people.</li>
        </ul></div>
    </div>
  </div>
  <div class="box" style="margin-top:8px;padding:6px 12px"><div style="display:grid;grid-template-columns:1fr 420px;gap:18px;align-items:center">${gantt()}
    <div class="small"><b>₹3,00,000 allocation:</b> Campus ₹1.15L · Squad referrals ₹45K · Show-up & gate ₹40K · Community + organic ₹40K · Paid retargeting ₹30K · Recovery ₹15K · Creators (pay-per-attendee) ₹15K.<br><span class="mut">Team: ~23 of 48 team-weeks on bets; the rest runs the base campaign.</span></div></div></div>
</section>`;

// ---------------------------------------------------------------- SLIDE 3
const thresholds = [
  ['#1 Campus engine', 'College sign-up velocity · <i>risk: clubs register but don\'t show</i>', 'Registrations per partner college per week; programme-view rate of its leads (readable wk 3)', '≥ 25 regs/college by wk 4 <b>and</b> ₹/reg ≤ ₹80', '10–25 → swap ambassador, add an on-campus event', '< 10 after 3 wks or ₹/reg ≥ ₹120 → move budget to #2'],
  ['#2 Squad referrals', 'Share rate · <i>risk: reward gaming, low-intent friends</i>', 'Invites per registrant, k-factor, referred-friend attendance (wk 2)', 'k ≥ 0.18', 'k 0.08–0.18 → A/B reward and copy', 'k < 0.08 after 2 wks → fold into ambassador kit'],
  ['#3 Show-up engine', 'Reconfirmation · <i>risk: WhatsApp fatigue, gate bottleneck</i>', 'T-7 reconfirm rate, QR downloads, treated vs 10% holdout confirmation (T-14 → T-2)', 'Reconfirm ≥ 75% <b>and</b> ≥ 5pp above holdout', '55–75% → add SMS/call for non-responders', '< 55% or no gap vs holdout → stop messaging, keep gate fixes'],
  ['#4 Amplify + walk-ins', 'Sponsor delivery · <i>risk: vanity reach with no codes</i>', 'Code-tracked leads per push, community ₹/lead (per push)', '≥ 100 leads/push, ≤ ₹60/lead', '50–100 → change offer or placement', '< 50 after 2 pushes → drop sponsor pushes'],
  ['#5 Warm recovery', 'Audience size · <i>risk: spamming opted-out people</i>', 'Start→complete rate, ₹ per recovered registration (weekly)', '≥ 93% and ≤ ₹100', '88–93% → simplify form, test copy', '< 85% or > ₹200 → stop paid retargeting'],
];
const pacing = [[42, 0.409], [28, 0.558], [14, 0.801], [7, 0.922]];
const slide3 = `
<section class="slide">
  <div class="kicker"><span><b>CampusFest · Bengaluru</b> · Challenge A — Attendee growth · Slide 3 of 3</span><span>${CANDIDATE} · RISA Labs — Associate PM, Growth</span></div>
  <h1>How we'll know what's working: <em>quality-adjusted leading indicators</em>, hard thresholds, a weekly decision loop</h1>
  <div class="callout" style="margin:6px 0 12px"><b>The 2025 lesson that shapes every metric below:</b> on 15 Mar, Paid Social cost ₹122 per registration — the same as the blend (₹121) — so a volume dashboard said "fine". But only <b>25%</b> of its leads had opened the programme (blend 47%), and it finished at <b>₹274 per verified visitor, 2× the blend</b>. Programme-engagement on 15 Mar tracked final attendance across all seven campaigns (<b>r = 0.92</b>, n = 7 — directional). So every bet is judged on a quality signal, not just volume.</div>
  <div class="cols" style="grid-template-columns: 1fr 400px;">
    <div class="box" style="padding:10px 12px;min-width:0">
      <table class="bets">
        <tr><th style="width:13%">Bet</th><th style="width:19%">Critical variable · biggest risk</th><th style="width:22%">Early signal (when readable)</th><th style="width:15%"><span class="pill p-go">Scale</span> when</th><th style="width:15%"><span class="pill p-test">Change</span> when</th><th style="width:16%"><span class="pill p-stop">Stop</span> when → action</th></tr>
        ${thresholds.map((t) => `<tr><td><b>${t[0]}</b></td><td class="ev">${t[1]}</td><td class="ev">${t[2]}</td><td class="ev">${t[3]}</td><td class="ev">${t[4]}</td><td class="ev">${t[5]}</td></tr>`).join('')}
        <tr><td><b>Whole funnel</b></td><td class="ev">Pace vs target · <i>risk: back-loaded registrations hide a miss</i></td><td class="ev">Cumulative registrations vs the 2025 pacing curve (daily)</td><td class="ev">Ahead of curve → pull spend forward into #1/#2</td><td class="ev">0–10% behind → re-allocate within 48 h</td><td class="ev">&gt;10% behind at T-28 → cut to base-case plan, all-hands on #1–#3</td></tr>
      </table>
      <div class="grid2" style="margin-top:10px">
        <div class="box soft small"><h3>Pacing guardrail (2025 curve → next edition)</h3>
          <table class="small"><tr><th>Checkpoint</th><th class="r">Share of final regs (2025)</th><th class="r">Needed for ${n(str.registrations)} (stretch)</th></tr>
          ${pacing.map(([d, s]) => `<tr><td>T-${d} days</td><td class="r">${pct(s, 0)}</td><td class="r">≥ ${n(Math.round((s * str.registrations) / 10) * 10)}</td></tr>`).join('')}</table>
          <div class="src">Median lead registers 7 days after first touch (p90 13 days) → conversion is judged on leads ≥ 14 days old so young campaigns aren't killed early.</div></div>
        <div class="box soft small"><h3>Budget & data guardrails</h3>
          <ul>
            <li><b>Spend pace</b>: projected spend vs budget daily — on 20 Mar 2025 the run-rate pointed to ₹3.04L vs ₹3.0L (flagged "over-budget risk").</li>
            <li><b>Minimum sample</b>: no verdict before 40 leads or ₹3,000 spend.</li>
            <li><b>Attribution honesty</b>: single-source attribution ≠ causal lift → holdouts in #2, #3, #5.</li>
            <li><b>Opt-outs ≥ 10%</b> of a channel's leads = severe signal regardless of cost.</li>
          </ul></div>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <div class="box small"><h3>How the Growth Center turns signals into decisions</h3>
        <ul>
          <li><b>As-of replay</b>: every number is a snapshot at end-of-day IST with no future leakage — we can stand on any date (e.g. 15 Mar) and test the rules.</li>
          <li><b>Rules engine</b>: SCALE / FIX / STOP per campaign with the evidence and the threshold crossed; thresholds are editable settings.</li>
          <li><b>Bet tracker</b>: each bet's leading KPI evaluated live against its scale / stop lines.</li>
          <li><b>Funnel & leak finder</b>: sizes each gap ("+128 visitors if Paid Social attended at the blend").</li>
          <li><b>Tasks</b>: owners, due dates, evidence, overdue flags; every change audited.</li>
        </ul></div>
      <div class="box small" style="border-color:#c9cef7"><h3>Embedded AI growth analyst</h3>
        <ul>
          <li>Answers from <b>live app data via 14 tools</b> (same engine as the dashboard); arithmetic via a calculator tool; shows its steps.</li>
          <li>Separates evidence from assumption; says plainly when the data can't answer (e.g. gender, revenue, causal lift).</li>
          <li><b>Insight → action</b>: proposes tasks / budget or status changes; nothing changes until a human clicks <b>Confirm</b>.</li>
        </ul></div>
      <div class="box soft small"><h3>Operating rhythm</h3>
        <b>Mon</b> "what changed?" (7-day comparison + leaks) → <b>Tue</b> scale / fix / stop decisions, budget moves in ₹10–20K steps → <b>daily</b> pacing + tasks → <b>Fri</b> leading-indicator check per bet. Kill or scale within one week of a threshold being crossed — never wait for event day.</div>
    </div>
  </div>
</section>`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>CampusFest Growth Strategy — ${CANDIDATE}</title><style>${css}</style></head><body>${slide1}${slide2}${slide3}</body></html>`;
fs.writeFileSync(path.join(here, 'deck.html'), html);
console.log('wrote slides/deck.html');
