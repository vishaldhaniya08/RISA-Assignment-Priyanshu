// Table schemas. Source tables mirror the provided attendee dataset (sheet + CSV names);
// app tables hold what the team manages in the Growth Center (tasks, initiatives, settings...).
// Field meanings are surfaced to the AI analyst through the data-dictionary tool.

const f = (name, type, meaning, extra = {}) => ({ name, type, meaning, ...extra });

export const SOURCE_TABLES = {
  event: {
    label: 'Event',
    sheet: 'Event',
    csv: 'event.csv',
    key: 'event_key',
    generatedKey: (row, i) => `EV${String(i + 1).padStart(2, '0')}`,
    fields: [
      f('event_name', 'text', 'Fictional event display name.'),
      f('history_start', 'date', 'First covered snapshot date.'),
      f('history_end', 'date', 'Last covered snapshot date.'),
      f('event_starts_at', 'datetime', 'Planned event opening timestamp in IST.'),
      f('event_ends_at', 'datetime', 'Planned event closing timestamp in IST.'),
      f('timezone', 'text', 'Timezone for selected-day snapshots.'),
      f('currency', 'text', 'Currency used for marketing spend.'),
      f('fictional', 'boolean', 'All source records are synthetic.'),
    ],
  },
  targets: {
    label: 'Targets',
    sheet: 'Targets',
    csv: 'targets.csv',
    key: 'target_key',
    generatedKey: (row, i) => `TV${String(i + 1).padStart(2, '0')}`,
    fields: [
      f('effective_at', 'datetime', 'This full version of the targets takes effect at this timestamp.'),
      f('identified_external_people_goal', 'number', 'Target cumulative distinct identified external people.'),
      f('registration_goal', 'number', 'Target distinct external people with a registration.'),
      f('unique_external_visitors_goal', 'number', 'Target distinct verified external event visitors.'),
      f('marketing_budget_inr', 'number', 'Approved marketing spend limit, whole INR.'),
      f('target_version', 'text', 'Readable label for the dated target plan.'),
    ],
  },
  campaigns: {
    label: 'Campaigns',
    sheet: 'Campaigns',
    csv: 'campaigns.csv',
    key: 'campaign_id',
    fields: [
      f('campaign_name', 'text', 'Readable campaign label.'),
      f('channel', 'text', 'Marketing distribution channel label.'),
      f('target_audience', 'text', 'Intended audience description, not an observed audience count.'),
      f('objective', 'text', 'Campaign purpose, not proof of an achieved outcome.'),
      f('owner_name', 'text', 'Owner display label.'),
      f('created_at', 'datetime', 'When the campaign record was created.'),
      f('planned_start_at', 'datetime', 'Planned campaign start (a plan, not an actual).'),
      f('planned_end_at', 'datetime', 'Planned campaign end (a plan, not an actual).'),
      f('campaign_id', 'text', 'Stable campaign key.'),
      f('owner_id', 'text', 'Stable owner key.'),
      // App-managed fields (not in the source dataset):
      f('status', 'enum', 'APP FIELD. Operating status set by the team.', { app: true, values: ['planned', 'active', 'paused', 'stopped', 'completed'] }),
      f('budget_allocation_inr', 'number', 'APP FIELD. Planned budget allocated to this campaign by the team (INR). Not in the source data.', { app: true }),
      f('notes', 'text', 'APP FIELD. Free-text notes.', { app: true }),
    ],
  },
  campaign_daily: {
    label: 'Daily marketing',
    sheet: 'Daily Marketing',
    csv: 'campaign_daily.csv',
    key: 'activity_id',
    fields: [
      f('campaign_name', 'text', 'Readable campaign label (join on campaign_id).'),
      f('owner_name', 'text', 'Owner display label.'),
      f('activity_date', 'date', 'Daily reporting date in IST; available at end of this day.'),
      f('impressions', 'number', 'Anonymous daily impression events. Not distinct people.'),
      f('clicks', 'number', 'Anonymous daily click events. Not people, not registrations.'),
      f('reported_reach', 'number', 'Platform-reported daily reach. Summing across days does NOT give unique people.'),
      f('landing_page_sessions', 'number', 'Anonymous landing-page sessions (includes repeats and unidentified traffic).'),
      f('registration_starts', 'number', 'Anonymous form-start events. Not unique people or completed registrations.'),
      f('marketing_spend_inr', 'number', 'Net posted spend (debit minus credit) in whole INR. Negative = vendor credit.'),
      f('platform', 'text', 'Source reporting context.'),
      f('activity_id', 'text', 'Stable daily record ID; exact repeats are import copies.'),
      f('campaign_id', 'text', 'Stable campaign key.'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
  people: {
    label: 'People',
    sheet: 'People',
    csv: 'people.csv',
    key: 'person_id',
    fields: [
      f('person_name', 'text', 'Display label; names can repeat. person_id is the identity key.'),
      f('person_type', 'enum', 'external, internal, staff or test. Targets apply to external people only.', { values: ['external', 'internal', 'staff', 'test'] }),
      f('first_seen_at', 'datetime', 'When this identity first appears in acquisition or access records.'),
      f('first_touch_source', 'enum', 'campaign, internal_registration, walk_in or event_access.', { values: ['campaign', 'internal_registration', 'walk_in', 'event_access'] }),
      f('first_campaign_name', 'text', 'First-source campaign label, if identified.'),
      f('owner_name', 'text', 'Owner display label.'),
      f('person_id', 'text', 'Stable identity key.'),
      f('first_campaign_id', 'text', 'First-source campaign key; empty = no campaign assignment.'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
  interactions: {
    label: 'Interest & engagement',
    sheet: 'Interest and Engagement',
    csv: 'lead_interactions.csv',
    key: 'interaction_id',
    fields: [
      f('person_name', 'text', 'Display label.'),
      f('campaign_name', 'text', 'Campaign label (action context).'),
      f('owner_name', 'text', 'Owner display label.'),
      f('occurred_at', 'datetime', 'When the identified action occurred (IST).'),
      f('event_type', 'enum', 'Identified action type.', { values: ['page_visit', 'brochure_download', 'registration_start', 'event_question_submitted', 'nurture_email_sent', 'nurture_email_opened', 'nurture_email_clicked', 'opted_out'] }),
      f('detail', 'text', 'Human-readable description of the action.'),
      f('interaction_id', 'text', 'Unique identified-action record key.'),
      f('person_id', 'text', 'Stable identity key.'),
      f('campaign_id', 'text', 'Campaign key (action context).'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
  registrations: {
    label: 'Registrations',
    sheet: 'Registrations',
    csv: 'registrations.csv',
    key: 'registration_id',
    fields: [
      f('person_name', 'text', 'Display label.'),
      f('campaign_name', 'text', 'Recorded acquisition source label.'),
      f('owner_name', 'text', 'Owner display label.'),
      f('registered_at', 'datetime', 'When the registration was created.'),
      f('registration_id', 'text', 'Stable registration key (joins history and check-ins).'),
      f('person_id', 'text', 'Stable identity key.'),
      f('campaign_id', 'text', 'Recorded acquisition source campaign.'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
  registration_history: {
    label: 'Registration history',
    sheet: 'Registration History',
    csv: 'registration_history.csv',
    key: 'history_id',
    fields: [
      f('person_name', 'text', 'Display label.'),
      f('campaign_name', 'text', 'Campaign label.'),
      f('owner_name', 'text', 'Owner display label.'),
      f('effective_at', 'datetime', 'When this full registration-state version takes effect.'),
      f('status', 'enum', 'Registration state.', { values: ['interested', 'confirmed', 'cancelled', 'waitlisted'] }),
      f('history_id', 'text', 'Stable state-version ID; exact repeats are import copies.'),
      f('registration_id', 'text', 'Registration key.'),
      f('person_id', 'text', 'Stable identity key.'),
      f('campaign_id', 'text', 'Campaign key.'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
  checkins: {
    label: 'Check-ins',
    sheet: 'Check-ins',
    csv: 'checkins.csv',
    key: 'event_id',
    fields: [
      f('person_name', 'text', 'Display label.'),
      f('campaign_name', 'text', 'Campaign label; empty = unattributed.'),
      f('owner_name', 'text', 'Owner display label.'),
      f('occurred_at', 'datetime', 'Admission observation time (IST).'),
      f('result', 'enum', 'admitted, denied or pending. Only admitted+verified is attendance.', { values: ['admitted', 'denied', 'pending'] }),
      f('verification', 'enum', 'verified or unverified.', { values: ['verified', 'unverified'] }),
      f('source', 'enum', 'scanner or manual.', { values: ['scanner', 'manual'] }),
      f('event_id', 'text', 'Admission-event ID; one visitor can have several.'),
      f('person_id', 'text', 'Stable identity key.'),
      f('registration_id', 'text', 'Registration key; empty for walk-ins / staff.'),
      f('campaign_id', 'text', 'Campaign key; empty = unattributed.'),
      f('owner_id', 'text', 'Stable owner key.'),
    ],
  },
};

export const APP_TABLES = {
  team: {
    label: 'Team',
    key: 'owner_id',
    fields: [
      f('owner_id', 'text', 'Stable owner key.'),
      f('owner_name', 'text', 'Display name.'),
      f('role', 'text', 'Role on the growth team.'),
    ],
  },
  tasks: {
    label: 'Tasks',
    key: 'task_id',
    fields: [
      f('task_id', 'text', 'Task key.'),
      f('title', 'text', 'What needs to happen.'),
      f('description', 'text', 'Details / acceptance criteria.'),
      f('campaign_id', 'text', 'Related campaign (optional).'),
      f('initiative_id', 'text', 'Related initiative / bet (optional).'),
      f('owner_id', 'text', 'Owner key.'),
      f('due_date', 'date', 'Due date (IST).'),
      f('status', 'enum', 'Workflow state.', { values: ['todo', 'in_progress', 'blocked', 'done'] }),
      f('priority', 'enum', 'P1 highest.', { values: ['P1', 'P2', 'P3'] }),
      f('source', 'enum', 'Who created it.', { values: ['manual', 'copilot', 'rule'] }),
      f('evidence', 'text', 'Data point / insight that motivated the task.'),
      f('created_at', 'datetime', 'Created timestamp.'),
      f('updated_at', 'datetime', 'Last update timestamp.'),
    ],
  },
  initiatives: {
    label: 'Initiatives (bets)',
    key: 'initiative_id',
    fields: [
      f('initiative_id', 'text', 'Initiative key.'),
      f('name', 'text', 'Bet name.'),
      f('rank', 'number', 'Priority rank (1 = highest).'),
      f('hypothesis', 'text', 'If we do X, metric Y moves because Z.'),
      f('campaign_ids', 'text', 'Comma-separated campaign keys the KPI is measured on (empty = whole funnel).'),
      f('kpi_metric', 'text', 'Metric id from the metric catalog used as the leading indicator.'),
      f('scale_threshold', 'number', 'Scale when KPI is at/above (or at/below, for lower-is-better) this value.'),
      f('stop_threshold', 'number', 'Stop/rethink when KPI is at/below (or at/above, for lower-is-better) this value.'),
      f('budget_inr', 'number', 'Planned budget.'),
      f('expected_visitors', 'number', 'Expected incremental verified visitors (planning estimate).'),
      f('owner_id', 'text', 'Owner key.'),
      f('status', 'enum', 'Lifecycle.', { values: ['proposed', 'testing', 'scaling', 'paused', 'stopped'] }),
      f('notes', 'text', 'Learnings and decisions.'),
    ],
  },
};

export const ALL_TABLES = { ...SOURCE_TABLES, ...APP_TABLES };

export function tableSchema(name) {
  const t = ALL_TABLES[name];
  if (!t) throw new Error(`Unknown table "${name}"`);
  return t;
}

export function fieldMap(name) {
  return Object.fromEntries(tableSchema(name).fields.map((x) => [x.name, x]));
}

/** What the dataset does NOT contain — used by the AI analyst to refuse unsupported questions honestly. */
export const KNOWN_GAPS = [
  'No demographics: age, gender, college/university, course, year of study, home location or income are not recorded for people.',
  'No ticket price, revenue, payments or refunds: registrations are free records; ROI can only be expressed as cost per lead / registration / visitor.',
  'No creative-level, ad-set or audience-segment data: daily marketing is aggregated per campaign per day.',
  'Anonymous metrics (impressions, clicks, reach, sessions, form starts) are event counts, not unique people, and cannot be joined to individuals.',
  'No satisfaction, NPS, dwell-time or session-attendance data inside the festival; only gate admissions.',
  'No causal experiment data (no A/B holdouts): campaign attribution is a recorded single source, so incremental (causal) lift cannot be proven from this data.',
  'No sponsor data in the attendee track; sponsor activations live in a separate dataset.',
  'No data for future editions, other cities or competitor events; any forward-looking figure is a model-based projection with stated assumptions.',
  'Email nurture data is identified-person level only for the people in the interactions table; there is no email deliverability/bounce data.',
];
