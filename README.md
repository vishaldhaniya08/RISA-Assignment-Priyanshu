# CampusFest Growth Center — RISA Labs Growth APM Assignment

> **Living document.** This README was kept up to date while the work was done. It records the plan,
> every key decision with its reasoning, the data findings behind the numbers, and progress. It is also
> the submission README (research, assumptions, calculations, data sources, prioritization framework,
> setup, tools, testing, limitations).

**Candidate:** Priyanshu (23045101)  ·  **Track:** Challenge A — Attendee Growth  ·  **City:** Bengaluru

| Deliverable | Where |
|---|---|
| **Live product** | **https://campusfest-growth-center-jqo5.onrender.com** (free hosting: first load after idle takes ~1 min) |
| Source code | https://github.com/vishaldhaniya08/RISA-Assignment-Priyanshu |
| 1. Three-slide strategy PDF | [`slides/CampusFest_Growth_Strategy_Priyanshu_Badal.pdf`](slides/CampusFest_Growth_Strategy_Priyanshu_Badal.pdf) (PNG previews: `slides/slide-1..3.png`) |
| 2. Working product: dashboard + campaign/task management + embedded AI analyst | [`growth-center/`](growth-center/) (run locally in 1 minute, or deploy with [`render.yaml`](render.yaml) / `Dockerfile`) |
| 3. README (this file) | research, assumptions, calculations, framework, setup, tools, testing, limitations |
| Reproducible model behind slides 1–2 | [`analysis/model.mjs`](analysis/model.mjs) → [`analysis/model.md`](analysis/model.md) |
| Screenshots | [`docs/screenshots/`](docs/screenshots/) |

---

## 0. Status board

| # | Workstream | Output | Status |
|---|---|---|---|
| 1 | Read brief + both datasets, choose challenge | Decision log (§2) | ✅ |
| 2 | Data audit of the attendee dataset (dupes, populations, traps) | §3 | ✅ |
| 3 | Analytics engine (as-of snapshots, funnel, campaign KPIs, projections) | `growth-center/src/analytics.js` | ✅ |
| 4 | Persistence + campaign / task management + decision rules | `growth-center/src/*` | ✅ |
| 5 | Dashboard UI (overview, funnel, campaigns, decisions, tasks, data editor) | `growth-center/public/*` | ✅ |
| 6 | Embedded AI Growth Analyst (tool-calling, grounded, confirm-before-act) | `growth-center/src/copilot/*` | ✅ Tested live with Gemini (§10) |
| 7 | Strategy model (base vs stretch), 5 bets, thresholds | §5–§7 + `analysis/` | ✅ |
| 8 | Three-slide PDF | `slides/` | ✅ |
| 9 | Testing (independent recomputation, changed-data, AI-loop tests) | `growth-center/tests/` | ✅ 16/16 pass · `npm run verify` matches |
| 10 | Deployment to a public link | https://campusfest-growth-center-jqo5.onrender.com | ✅ Live on Render |

---

## 1. The brief in one paragraph

Drive a major college festival in a Tier-1 Indian city with limited time, budget and people. Pick one
challenge (attendees or sponsorship) and deliver: **(1)** a 3-slide strategy — *how high can you aim*
(quant model, base vs stretch), *where will you place your bets* (5 ranked ideas + prioritization),
*how will you know what's working* (leading indicators, scale/change/stop thresholds); **(2)** a working
Growth Center — analytics dashboard + campaign/task management + an embedded AI analyst that works on real
app data; **(3)** a README. Grading: 20% ambition & quant reasoning, 20% ideas & prioritization, 15%
experimentation, 20% dashboard & management, 20% AI chatbot, 5% communication.

---

## 2. Decision log

### D1 — Challenge A (Attendee Growth), not B (Sponsorship)
| Factor | Attendee dataset | Sponsor dataset |
|---|---|---|
| Volume | 3,685 people · 11,650 interactions · 2,840 registrations · 5,911 status versions · 3,390 check-ins · 483 daily spend rows | 180 brands · 953 interactions · **58 opportunities · 25 confirmed** |
| Funnel depth | Reach → identified lead → registration → confirmation → **verified attendance** | Prospect → reply → qualified → opportunity → confirmed (no bank receipt) |
| Money | Daily net spend, revised budget, cost per channel | Proposed / confirmed values only |
| Fit to the role | Acquisition, activation, retention, experiments, dashboards — the JD's core | B2B pipeline |

**Why:** a credible model and a stress-testable chatbot both need volume and a complete funnel; 58
opportunities is too thin to estimate conversion by channel. Attendee growth is also the classic growth loop
in the JD (acquire → activate → retain), and it maps to RISA's own problem: getting institutions to *use*
a product after signing up, not just to sign up.

### D2 — City: Bengaluru (evidence in §4)
Our two best 2025 channels sell college-by-college; Bengaluru Urban has the most colleges of any district in India.

### D3 — North-star metric: unique verified external visitors
The dataset's own target definition. Registrations are an intermediate step — 2025 proved that
registrations ≠ attendance (31% of registrants never came).

### D4 — Product architecture: self-hosted Node app, zero build step, built-in SQLite
- Reviewers will *change data* and test calculations, so there must be **one deterministic analytics
  engine** that the dashboard, the decision rules and the AI all call — not separate implementations that
  can disagree.
- **Node 22 + `node:sqlite`** (built in): no database server, no build step. The only npm dependency is the
  official Anthropic SDK. Every edit is validated, saved to SQLite, written to an audit log, and the
  analytics recompute on the next request.
- **As-of date ("time travel") everywhere:** the dataset requires that a selected date means *end of that
  day IST* and that no later outcome leaks into an earlier snapshot. This also lets the team replay 2025
  "live" (stand on 15 March and decide).

### D5 — AI analyst: tools, not prompt-stuffing
- The model never reads raw tables or does arithmetic in its head. It calls **14 tools** that run the same
  engine as the dashboard (KPIs, funnel, scorecard, rules, bottlenecks, period comparison, budget what-if,
  initiatives, tasks, a safe generic query engine, an exact calculator, a data dictionary with known gaps,
  and action proposals).
- **Actions need a human click:** the AI can only *propose* tasks / campaign / initiative changes; the
  user confirms in the chat; only then does the database change (logged as `copilot` in the audit trail).
- **Honest by construction:** the data dictionary lists what the data does *not* contain (demographics,
  revenue, satisfaction, causal lift…), so the model can say "the data can't answer that".
- **Providers:** Anthropic Claude via the official SDK (default model `claude-opus-5-5`, refusal
  fallbacks enabled) or Google Gemini via the free AI Studio tier — whichever key is set. A scripted mock
  provider tests the loop without a model.

### D6 — Two traps the engine handles explicitly (found while testing)
1. **Right-censoring:** mid-campaign, recent leads haven't had time to register (median lag 7 days, p90
   13), so young campaigns looked falsely bad (Student Referrals was flagged "severe" on 15 Mar). Fix:
   conversion is judged on **leads at least 14 days old** (`lead_to_registration_matured`).
2. **Volume metrics hide quality:** cost per registration said Paid Social was average on 15 Mar; its
   real cost per verified visitor ended 2× the blend. Fix: an **engagement-depth signal** (share of leads
   who download the programme) is part of the rules — it flags Paid Social 3 weeks before the event (§7).

---

## 3. Data audit — what the attendee dataset says (verified)

Source: `Attendee Dataset.xlsx` (CampusFest 2025, fictional, event 12–13 Apr 2025, records 15 Jan–20 Apr 2025).

**Traps found and how they are handled**
| Trap | Evidence | Handling |
|---|---|---|
| Exact duplicate rows (import retries) | 2 daily-marketing rows, 4 status-history rows, 20 check-ins share IDs (all identical) | De-duplicate on stable ID; conflicts would be reported, none exist |
| Non-external people | 40 internal (all registered via Organic Search), 10 staff, 10 test | Targets count **external** people only |
| Walk-ins | 125 external people, no campaign, no registration (150 admissions) | Count as visitors; unattributed |
| Repeat admissions | 1,365 visitors admitted once, 250 twice, 475 three times | Count **distinct** people |
| Failed gate events | 50 denied + 30 pending/unverified — all confirmed registrants; only 20 later admitted | Only admitted + verified = attendance; 60 confirmed people lost at the gate |
| Status changes over time | 5,907 versions for 2,840 registrations (confirm → cancel → reconfirm…) | Latest version effective at/before the cutoff |
| Anonymous vs identified data | impressions, reach, sessions, form starts are event counts | Separate "anonymous funnel"; never mixed with people |
| Spend credits | 4 negative spend rows incl. 2 ledger credits after the event | Net spend by posting date (₹2,76,500 on 13 Apr → ₹2,74,000 final) |
| Targets change mid-campaign | Launch plan (15 Jan) → revised plan (15 Mar 09:00 IST) | Target version in effect at the as-of date |

**Final outcome (as of 20 Apr 2025)**
| Metric | Actual | Revised target | Attainment |
|---|---|---|---|
| Identified external people | 3,625 | 3,600 | 100.7% |
| External registrations (distinct people) | 2,800 | 3,200 | 87.5% |
| Unique verified external visitors | 2,050 (1,925 registered + 125 walk-in) | 2,200 | 93.2% |
| Net marketing spend | ₹2,74,000 | ₹3,00,000 budget | 91.3% used |

**2025 channel economics** (full table in [`analysis/model.md`](analysis/model.md))
| Channel | Spend | Lead→reg | Attendance | ₹ / verified visitor | Opt-out |
|---|---:|---:|---:|---:|---:|
| Student Referrals | ₹19,000 | 85% | 79% | **₹69** | 3% |
| Organic Search | ₹14,000 | 86% | 78% | ₹72 | 4% |
| College Partnerships | ₹31,000 | 90% | **86%** | ₹81 | 3% |
| Community Groups | ₹16,000 | 80% | 83% | ₹97 | 4% |
| Campus Ambassadors | ₹42,000 | 87% | 75% | ₹108 | 3% |
| Paid Social | ₹93,000 | 71% | 50% | ₹274 | **12%** |
| Creator Partners | ₹59,000 | 71% | 50% | **₹337** | 9% |

**Other findings used in the strategy**
- **The biggest leak is after registration:** 875 registered no-shows (31%) > the 150-visitor gap to target.
- **Email nurture showed no attendance effect:** emailed registrants attended 69.0% vs 68.7% for the rest.
- **Engagement predicts attendance:** registrants who downloaded the programme attended 75% vs 62%; at
  campaign level, programme-download rate on 15 Mar correlated r = 0.92 with final attendance (n = 7).
- **Pacing curve:** share of final registrations reached at T-42 41%, T-28 56%, T-14 80%, T-7 92%.
- **Gate:** peak 400 admissions in the 18:00 hour on day 1; 70% of visitors came on day 1; 35% came both days.

---

## 4. City choice — Bengaluru

| Reason | Evidence / status |
|---|---|
| **Largest pool for our best channels.** College Partnerships and Campus Ambassadors converted best in 2025; their ceiling is how many colleges we can partner with. | **Sourced:** Bengaluru Urban has **1,106 colleges — the most of any district in India** (Jaipur 703, Hyderabad 491, Pune 475). AISHE 2021-22, Ministry of Education ([Siasat summary](https://www.siasat.com/no-of-colleges-in-each-district-in-india-know-where-hyderabad-stands-2965076)). |
| Slower saturation when scaling campus channels | **Assumption** used only in the stretch model: campus elasticity 0.85 (vs 0.7) because scaling adds *new* colleges. |
| Dense consumer/tech brand base for sponsor co-marketing (bet #4) | Qualitative; treated as **low confidence (0.5)**. |
| Metro-linked college clusters | Qualitative; supports walk-in street teams at metro exits (bet #4). |

**What would change my mind:** fewer than 10 partner colleges signed by week 3 → the density advantage isn't
converting; move campus budget to referrals.

---

## 5. Slide 1 — how high can we aim?

Reproducible: [`analysis/model.mjs`](analysis/model.mjs) reads the dataset through the Growth Center's
analytics engine and writes [`analysis/model.md`](analysis/model.md) + `model_output.json`; the slide deck
is generated from that JSON ([`slides/build.mjs`](slides/build.mjs)), so slides and model cannot drift.

**Constraint:** the same ₹3,00,000 cash budget as the 2025 revised plan — growth must come from
reallocation and better conversion, not more money.

| Scenario | Impressions | Leads | Registrations | Attendance | **Verified visitors** | vs 2025 | ₹ / visitor |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2025 actual (data) | 10.29 L | 3,500 | 2,800 | 68.8% | **2,050** | — | ₹134 |
| Status quo (2025 mix scaled to ₹3.0L) | — | 3,729 | 2,983 | 68.7% | 2,176 | +6% | ₹138 |
| **Base case — commit** | 9.29 L | 3,736 | 3,191 | 78.2% | **2,679 ≈ 2,700** | +31% | ₹112 |
| **Stretch — aim** | 9.63 L | 4,052 | 3,531 | 81.8% | **3,188 ≈ 3,200** | +56% | ₹94 |
| Capacity ceiling | | | | | ≈4,300 | | |

**How the model works (per channel):**
`leads = 2025 leads × (plan spend ÷ 2025 spend)^β` (β = 0.7 diminishing returns; 0.85 for campus channels
in the stretch) → `registrations = leads × that channel's 2025 lead→registration rate` →
`visitors = registrations × attendance`. On top: walk-ins, gate recovery (share of the 60 confirmed people
lost at the gate, scaled with volume), recovered warm leads, sponsor-code leads. Each bet changes named
parameters only, with a **conservative** value (base case) and a **stretch** value:

| Parameter | 2025 evidence | Base | Stretch |
|---|---|---:|---:|
| No-show reduction (show-up engine) | 31% no-show | −12% | −27% |
| Gate recovery of lost confirmed registrants | 60 lost | 50% | 67% |
| Campus elasticity β | — | 0.7 | 0.85 |
| Referral k (referral regs per other reg) | 0.143 | 0.143 | 0.20 |
| Recovery of warm unregistered leads | 594 warm leads (17% of leads) | 15% | 30% |
| Sponsor activations × 100 leads × 70% lead→reg | 3 activations, unmeasured | 2 | 4 |
| Walk-ins | 125 | 150 | 250 |

**Calculation walk-through (stretch), from the waterfall on slide 1:**
2,050 (2025) → +126 status quo at ₹3.0L → **−328 cut cold paid + flat-fee creators (frees ₹1.21L)** →
+349 Campus engine → +210 Squad referrals → +240 Show-up engine → +395 Amplify + walk-ins → +146 Warm
recovery = **3,188**.

**Why believe the number**
1. **No invented conversion rates** — every channel keeps its own 2025 rates.
2. **Same money, same reach** — stretch needs ≈9.6 L impressions vs 10.3 L in 2025.
3. **The biggest gain targets the biggest proven leak** — the stretch needs no-shows down from 31% to ~18%.
4. **The conservative case still clears 2025's revised target** (2,200) by ~480, and the stretch uses 74% of venue capacity.

**Capacity constraints:** venue 3,000/day (assumption) → ≈4,300 unique visitors at the 2025 day-1 share
(70%); gate 400 admissions/hr observed peak → stretch needs ≈620/hr (double scanner lanes); team 4 owners ≈ 48
team-weeks, bets use ~23.

---

## 6. Slide 2 — five bets and the prioritization framework

**Framework (expected value, gated by team time):**
1. *Impact* = **leave-one-out** visitors: what we lose if the bet is dropped from the full plan (order-independent;
   fair to the multiplicative show-up engine), in base and stretch.
2. *Rank by expected value* = average(base, stretch) × confidence (0.9 proven channel in our data · 0.7 proven
   channel, new mechanic · 0.5 no direct evidence).
3. *Efficiency gate* = expected value per team-week ≥ 20 (cash is fixed and fully allocated; people are the bottleneck).
4. *Sequence by lead time, not rank* — colleges need January; the show-up engine must exist before registrations peak.

| Rank | Bet | Δ visitors base / stretch | Cash | Team-weeks | Conf. | EV | EV/tw | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | **Campus Engine** — 60+ colleges, club bundles, ambassadors paid per *verified* attendee | +277 / +391 | ₹1.15L total | 10 | 0.9 | 301 | 30 | **Double down** |
| 2 | **Squad Referral Loop** — invite links, squad-of-4 perks, reward on friend's check-in | +226 / +242 | ₹45K | 3 | 0.7 | 164 | 55 | **Double down** |
| 3 | **Show-up Engine** — WhatsApp T-7/T-2/T-0, reconfirm + waitlist release, QR fast lanes, gate desk | +130 / +289 | ₹40K | 4 | 0.7 | 147 | 37 | **Build early, scale on signal** |
| 4 | **Sponsor & Community Amplification + Day-of Walk-ins** | +178 / +398 | ₹40K + in-kind | 4 | 0.5 | 144 | 36 | **Test small** (count code-tracked only) |
| 5 | **Warm-audience Recovery** — retarget abandoned starts / brochure-only, 1-tap WhatsApp | +67 / +146 | ₹15K (+₹30K paid retargeting) | 2 | 0.8 | 85 | 43 | **Keep lean, automate** |

**Budget (₹3,00,000):** Campus ₹1.15L · Squad referrals ₹45K · Show-up & gate ₹40K · Community + organic ₹40K ·
Paid retargeting ₹30K · Recovery ₹15K · Creators (pay-per-attendee) ₹15K.

**What we stop / avoid (explicit bets against):**
- **Broad paid-social prospecting** (₹93K → ₹30K retargeting only): ₹274 per visitor, 50% attendance, 12% opt-out.
- **Flat-fee creator deals** (₹59K → ₹15K, pay per verified attendee): ₹337 per visitor.
- **Generic email nurture blasts**: no measurable attendance effect (69.0% vs 68.7%).
- **Celebrity headliner, hoardings, radio, paid tickets**: outside the growth budget, unattributable, or add friction we can't model.
- Cost of the cut: we knowingly give up ~328 visitors to free ₹1.21L, which the five bets turn into +1,340.

**Dependencies & overlap:** #3 multiplies every channel (built first despite rank 3) · #1 and #2 reach the same
students (referral credit only above 2025's k) · #4 depends on sponsor deals (zero cash; base counts half) ·
#5 needs consent (suppress the 229 people who opted out).

---

## 7. Slide 3 — how we'll know what's working

**The lesson that shapes the metrics:** on 15 Mar 2025, Paid Social cost ₹122 per registration — the same as
the blend (₹121). But only 25% of its leads had opened the programme (blend 47%), and it finished at ₹274 per
verified visitor, 2× the blend. Programme engagement on 15 Mar tracked final attendance across all seven
campaigns (r = 0.92, n = 7 — directional, not causal). So every bet is judged on a **quality-adjusted
leading indicator**, not just volume.

| Bet | Critical variable · risk | Early signal | Scale | Change | Stop → action |
|---|---|---|---|---|---|
| #1 Campus | sign-up velocity · clubs register but don't show | regs per partner college/week; programme-view rate (wk 3) | ≥ 25 regs/college by wk 4 and ₹/reg ≤ ₹80 | 10–25 → swap ambassador, add campus event | < 10 after 3 wks or ₹/reg ≥ ₹120 → move budget to #2 |
| #2 Referrals | share rate · reward gaming | invites/registrant, k-factor (wk 2) | k ≥ 0.18 | 0.08–0.18 → A/B reward & copy | k < 0.08 after 2 wks → fold into ambassador kit |
| #3 Show-up | reconfirmation · WhatsApp fatigue, gate bottleneck | T-7 reconfirm rate; treated vs 10% holdout | reconfirm ≥ 75% and ≥ 5pp over holdout | 55–75% → add SMS/call | < 55% or no gap → stop messaging, keep gate fixes |
| #4 Amplify | sponsor delivery · vanity reach | code-tracked leads per push; community ₹/lead | ≥ 100 leads/push, ≤ ₹60/lead | 50–100 → change offer | < 50 after 2 pushes → drop sponsor pushes |
| #5 Recovery | audience size · spamming opted-out people | start→complete; ₹ per recovered reg | ≥ 93% and ≤ ₹100 | 88–93% → simplify form | < 85% or > ₹200 → stop paid retargeting |
| Whole funnel | pace vs target · back-loaded registrations | cumulative regs vs 2025 curve | ahead → pull spend into #1/#2 | 0–10% behind → re-allocate within 48 h | > 10% behind at T-28 → base-case plan, all hands on #1–#3 |

**Pacing guardrail** (2025 curve applied to the 3,531-registration stretch): T-42 ≥ 1,440 · T-28 ≥ 1,970 ·
T-14 ≥ 2,830 · T-7 ≥ 3,260. **Budget guardrail:** on 20 Mar 2025 the run-rate projected ₹3.04L vs ₹3.0L — the
app flags "over-budget risk". **Minimum sample:** no verdict before 40 leads or ₹3,000 spend.
**Attribution honesty:** single-source attribution ≠ causal lift → randomised holdouts in #2, #3, #5.

**Operating rhythm:** Mon "what changed?" (7/14-day comparison + leaks) → Tue scale / fix / stop decisions,
budget moves in ₹10–20K steps → daily pacing + tasks → Fri leading-indicator check per bet. The rules,
thresholds and bet tracker in the Growth Center implement exactly this table.

---

## 8. The Growth Center (product)

### What it does — mapped to the brief
| Requirement | How the Growth Center meets it |
|---|---|
| **1. Measure performance** | Overview: KPIs vs the target version in effect (identified people, registrations, verified visitors, spend vs budget), pacing (current vs required run-rate), projections (labelled assumptions pre-event), cumulative chart vs goal, weekly registrations by campaign. Funnel page: identified funnel (people) and anonymous funnel (events), per campaign. Campaign scorecard: spend, budget use, leads, registrations, matured conversion, engagement, attendance, opt-out, ₹/reg, ₹/visitor. |
| **2. Diagnose performance** | Bottleneck finder: stage losses, campaign gaps sized ("+128 if Paid Social attended at the blend"), operational leaks (no-shows, abandoned starts, brochure-only, waitlist, gate). "What is driving change": last N days vs previous N days by campaign with share of the change. Campaign detail: rates vs blend, daily trends. |
| **3. Support decisions** | Rules engine → SCALE / MAINTAIN / FIX / STOP / NOT ENOUGH DATA per campaign with the evidence and thresholds (editable). Budget what-if simulator (model estimate, labelled). Strategic bets tracker: each bet's leading KPI vs scale/stop lines, live at the as-of date. |
| **4. Manage execution** | Tasks board (to do / in progress / blocked / done; owner, campaign, due date, priority, evidence, overdue flags; drag-and-drop). Campaign editing (status, budget allocation, owner, notes) and new campaigns. Data page: browse/edit/add/delete any row in any table, import a modified `.xlsx` or per-table CSV, export CSV, reset to the original dataset, data-quality report, full change log. **Every change recomputes all analytics and the AI's answers.** |
| **5. Embedded AI analyst** | Chat drawer on every page: answers from live data via 14 tools, shows its analysis steps, separates evidence from inference, says when the data can't answer, follows up with conversation memory, proposes tasks/changes as cards that execute only on **Confirm** (then logged), and remembers confirmations on the next turn. Sessions persist. |

### Architecture
```
public/ (vanilla JS SPA, SVG charts)  ──REST/SSE──▶  server.js (no framework)
                                                        │
                       ┌────────────────────────────────┼─────────────────────────────┐
                       ▼                                ▼                             ▼
              src/service.js  ◀── same engine ──  src/copilot/agent.js        src/db.js (SQLite: records,
   (cached per data version)                       tool loop + providers         audit, chat, proposals)
        │        │        │                        (Claude SDK / Gemini REST)        ▲
 analytics.js decisions.js query.js  ◀─── tools.js (14 tools) ───┘                    │
 (as-of snapshot, (rules, leaks,   (safe generic                                importer.js + xlsx.js
  time series)    what-if, bets)    filtered queries)                           (dependency-free .xlsx/CSV)
```

### Metric definitions (also returned by the AI's `get_data_dictionary`)
- **Cutoff:** a selected date = end of that day IST; every table filtered by its own timestamp; histories use the latest version at the cutoff.
- **Identified external people:** distinct `person_type = external` with `first_seen_at ≤ cutoff`. **Leads:** those whose first touch is a campaign.
- **Registrations:** distinct *external* people with a registration ≤ cutoff (internal excluded, reported separately).
- **Visitors:** distinct external people with an *admitted + verified* check-in ≤ cutoff; registered vs walk-in split.
- **Attendance rate:** registered visitors ÷ registrations. **Show-up rate:** registered visitors ÷ registrations confirmed at event start.
- **Matured lead→registration:** among leads first seen ≥ 14 days before the cutoff. **Engagement rate:** leads who downloaded the programme ÷ leads.
- **Spend:** net `marketing_spend_inr` (credits included) by activity date. **Attribution:** recorded acquisition campaign (single-source, not causal).

### The AI analyst's tools
`get_overview` · `get_campaign_metrics` · `get_funnel` · `get_timeseries` · `get_recommendations` ·
`get_bottlenecks` · `compare_periods` · `simulate_budget_shift` · `get_initiatives` · `list_tasks` ·
`query_data` (filters / group-by / count, distinct, sum, avg, min, max, true-rate over 11 tables with derived
fields like `status_as_of`, `attended`, `occurred_hour`) · `calculate` (safe parser, no `eval`) ·
`get_data_dictionary` (tables, definitions, thresholds, **known gaps**) · `propose_actions` (validated, never writes).

System prompt rules (see `src/copilot/prompt.js`): numbers only from tools · arithmetic only via `calculate` ·
always state the as-of date · label inference vs evidence · check known gaps before saying data does or doesn't
exist · actions only via proposals · concise, decision-oriented answers.

### Demonstration workflow (the "one complete workflow")
Set the date to **20 Mar 2025** (Jump to → Mid-campaign), open **Ask the analyst**, then:
1. *"Give me a 30-second status: are we on track for the targets?"* → KPIs vs revised targets, run-rate vs required, over-budget risk.
2. *"Which campaigns should we scale, fix or stop — and why?"* → rules output with evidence (Creators STOP, Paid Social FIX on opt-out + low engagement, Student Referrals and Organic SCALE, the rest MAINTAIN).
3. Follow-up: *"Why is Paid Social only a FIX if its cost per registration is close to the blend?"* → engagement-depth and opt-out evidence, labelled inference.
4. *"Create tasks for the top 2 fixes with owners and due dates."* → proposal cards → click **Confirm** → tasks appear on the board, the change log shows `copilot`.
5. *"Did that go through?"* → the analyst sees the confirmation note and answers from the task list.
6. Honesty check: *"What's our attendance rate by gender?"* / *"What was our ROI in rupees of revenue?"* → explains the data has no gender or revenue fields, offers the closest supported proxy.
7. Changed-data check: Data page → edit a Paid Social spend row (or import a modified CSV) → ask again → numbers change.

Screenshots: [`docs/screenshots/`](docs/screenshots/) (the chat screenshot uses the test mock model; live answers come from Claude/Gemini).

---

## 9. Setup, deployment, tools

### Run locally (≈1 minute)
```bash
cd growth-center
npm install                 # one dependency: @anthropic-ai/sdk
cp .env.example .env        # add ANTHROPIC_API_KEY=... (Claude) or GEMINI_API_KEY=... (free, aistudio.google.com)
npm start                   # http://localhost:3000
```
Requires **Node ≥ 22.13** (built-in `node:sqlite`). On first start the database is seeded from
`data/source/attendee_dataset.xlsx` (the original dataset, kept unmodified for testing). Without a key,
everything except the chat works and the chat panel explains how to enable it.

Other commands: `npm test` (16 tests) · `npm run verify` (independent recomputation) · `npm run reset`
(restore original data) · `node analysis/model.mjs` (model) · `node slides/build.mjs && node slides/render-pdf.cjs` (deck; needs `npm i puppeteer`).

### Get a public link
- **Render (free):** push this folder to GitHub → Render → *New → Blueprint* → select the repo (uses
  [`render.yaml`](render.yaml)) → set `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` (and optionally
  `APP_PASSWORD` to protect the key from strangers). Free-plan disks are ephemeral: edits persist while the
  instance runs and reset to the original dataset on restart/redeploy; attach a disk (paid) for durable storage.
- **Docker anywhere:** `docker build -t growth-center growth-center && docker run -p 3000:3000 -v $PWD/data:/data -e GEMINI_API_KEY=... growth-center`.
- **Quick demo from a laptop:** `npm start` + a tunnel (e.g. `cloudflared tunnel --url http://localhost:3000`).

### Tools used and what was reused vs built
| Tool | Use | Plan |
|---|---|---|
| Claude Code (Claude Opus 5.5) | Pair-programming the analysis, product, model, slides and this README | Anthropic subscription |
| Node.js 22 (`node:sqlite`, `node:test`, `node:zlib`) | Runtime, database, tests, xlsx unzip | free |
| `@anthropic-ai/sdk` 1.x | Claude provider for the analyst | free library (API usage billed) |
| Google Gemini API (REST `generateContent`) | Alternative free-tier provider | free tier |
| Puppeteer + headless Chrome | Slide PDF rendering and UI screenshots (dev only) | free |
| Data-viz palette guidance | Categorical/status colours, mark specs, dark mode | — |

Everything else (xlsx reader, CSV parser, analytics engine, rules, query engine, calculator, SVG charts,
markdown renderer, UI) was written for this project. The SheetJS library was used only in an initial
independent audit of the workbook; the shipped importer is dependency-free and its output was checked
against that audit (identical row and duplicate counts).

---

## 10. Testing and verification

| Check | Result |
|---|---|
| `npm test` — analytics (headline numbers, dedupe, attribution sums, no future leakage, target versioning, spend credits, changed data + audit + validation + reset, rule verdicts, pre-event leak logic) and AI (every tool runs, generic queries incl. peak hour and walk-ins, honest-gap metadata, calculator safety, proposals never write, full loop: tools → answer → proposal → confirm → next turn sees the confirmation, tool-error recovery, unconfigured provider) | **16 / 16 pass** |
| `npm run verify` — headline numbers recomputed from raw rows with separate, simple code vs the engine | **All match** (3,625 / 2,800 / 2,500 / 183 / 2,050 / 1,925 / 125 / ₹2,74,000 / ₹93,000) |
| UI checked in headless Chrome at 1440 px, phone width (390 px, no horizontal scroll), light and dark | no console errors |
| End-to-end chat flow in the browser (mock model): trace, markdown table, proposal card → Confirm → task created → dashboard refresh | passes |
| **Live test with real Gemini (`gemini-3.8-flash`)** at 20 Mar 2025: status question → correct KPIs (1,778 regs, 55.6% of goal, run-rate 2,604, over-budget risk) via `get_overview` + `calculate`; scale/fix/stop → matches the rules engine; "create tasks" → two proposals with correct owners/evidence → Confirm → TASK created; "did that go through?" → confirmed it and flagged the unconfirmed second proposal; "attendance by gender?" → checked the data dictionary and said the data has no gender field | passes |

**How a reviewer can stress-test:** change a spend row, a registration status, a person's type or a
check-in on the Data page (or upload a modified CSV/xlsx), then reload any page or re-ask the analyst — every
number recomputes; the change log shows who changed what; *Reset to original* restores the dataset.

---

## 11. Known limitations and next steps

- **Free-tier Gemini is sometimes overloaded** (HTTP 503 / slow responses were observed during testing). The
  adapter times out each request at 60 s, retries, and falls back across Flash models
  (`gemini-3.8-flash` → `gemini-3.5-flash` → `gemini-flash-latest` → `gemini-3.1-flash-lite`); if all are busy
  the chat shows a clear "retry in a minute" message. A paid key or the Claude provider avoids this. The Claude
  provider is implemented with the official SDK but was not exercised live (no Claude key was available).
- **Model assumptions are assumptions:** elasticity, bet effects, venue capacity and sponsor yields are not
  observed; they are labelled, parameterised and conservative in the base case. The 2025 data is fictional
  and the city is not named in it — transferring rates to Bengaluru is an assumption.
- **Correlation, not causation:** the engagement → attendance relationship (r = 0.92) uses 7 campaigns;
  attribution is single-source. That's why holdouts are part of the plan.
- **Projections before the event** are linear run-rate + assumed show-up; registrations in 2025 accelerated
  late, so run-rate under-projects early (2,398 projected on 15 Mar vs 2,800 actual).
- **Free-tier hosting** resets data on restart; no user accounts/roles (optional shared password only).
- **Next steps:** pacing projection using the historical curve; per-owner views and notifications for overdue
  tasks; scheduled weekly AI digest; experiment registry with holdout analysis; Postgres/Supabase adapter.

---

## 12. Presenting this work (5-minute talk track)

1. **Choice (30 s):** attendee track because it has the full funnel to verified attendance; Bengaluru because our best channels sell college-by-college and it has the most colleges in India.
2. **Diagnosis (60 s):** 2,050 visitors vs 2,200 target; the leak is *after* registration (875 no-shows); paid social and creators took 55% of spend for 27% of registered visitors.
3. **Ambition (60 s):** same ₹3 lakh → commit 2,700, aim 3,200; walk the waterfall; why believe it (own rates, same reach, biggest leak, capacity).
4. **Bets (60 s):** five ranked bets, the EV framework, what we stop and what it costs us.
5. **Learning loop (45 s):** the Paid Social lesson → quality-adjusted leading indicators, thresholds, holdouts, weekly rhythm.
6. **Product demo (45 s+):** replay 20 Mar → rules flag Paid Social early → ask the analyst why → confirm a task → change data and watch it recompute.
