# Documentation.md — Change Record

Durable log of meaningful changes and why they were made. Newest first.

---

## 2026-12-21 - Remove notifications feature entirely

Removed the notification UI and all client-side supporting code rather than
hiding it.

- `src/components/layout/Topbar.tsx`: deleted the bell button, badge/error
  dot, alerts dropdown, `alerts`/`bellOpen` state, and its effect cleanup.
- `src/pages/Settings.tsx`: deleted the Notifications card (critical results,
  secure messages, email digest, top-bar alerts rows) and its unused icons.
- `src/data/api.ts`: removed `loadAlerts` and the `mockAlerts`/`Alert` imports.
- `src/data/mockData.ts`: removed the `alerts` fixture and `Alert` import.
- `src/types.ts`: removed the `Alert` interface.
- Updated `src/pages/AGENTS.md` and `src/data/AGENTS.md` to match.
- The Supabase `alerts` table from migration `0005_alerts_appointments.sql`
  is left in place: migrations are applied history, and no screen reads it
  now. No migration was added or run.

---

## 2026-12-21 - Hallmark polish pass (tokens, contrast, states, typography)

Applied the Hallmark audit's lightest depth (polish): no routes, layout,
data logic, test hooks, consent wording, or authentication behaviour changed.

- `src/index.css`: added the first-line Hallmark stamp (modern-minimal,
  surface absolute, posture restrained, app screen, redesign polish); lifted
  canvas, ink, muted, field-edge, scrollbar and disabled roles into `@theme`;
  replaced the stylesheet colour literals; added 3:1 form-field edges,
  disabled cursor, `strong` weight 600 (Inter loaded at 400/500/600),
  `overflow-x: clip`, and a fade-only modal backdrop (no backdrop blur);
  removed print label tracking and fixed the print padding to the 4px scale.
- TSX polish sweep: removed tracked-caps labels, raised 9-10px functional
  text to 11-12px, replaced `font-bold` with `font-semibold` (three weights),
  moved muted text to `--color-muted`, strengthened focus rings, and replaced
  disabled opacity with `--color-disabled-bg` / `--color-disabled-ink`.
- Shell/screens: solid Topbar and BottomNav with a demo-banner offset var;
  closed Sidebar is hidden/inert (fixes off-canvas focus and spill); Login
  dot-grid inline style removed; Messages thread rows use `line-clamp-1`;
  Settings inputs share `rounded-xl`; plain-sentence copy replaces em dashes
  and "Unlock" buzzwords in UI labels; decorative SVGs are `aria-hidden`.
- Recorded in `src/index.css` header: dismissed gate 74 (pre-existing Tailwind
  palette; re-theming every screen is outside polish depth), gate 49
  (wrapping folder picker rows), and waived gate 39b (Messages multi-line
  thread rows carry subject, preview, and timestamp at 107px).
- Verification: `npx tsc --noEmit -p .` clean; targeted ESLint 0 errors;
  `npm run test` 115/115; static and rendered sloplint 0 FAIL, 0 WARN
  (1 reflex waiver, 23 dismissed gate-74 nodes); `npm run build` and
  `npm run build:demo` pass; built demo `dist/index.html` loaded and rendered
  the dashboard with no console errors.

---

## 2026-12-20 - Fix Dashboard intake search SQL alias error

The Dashboard intake step showed `missing FROM-clause entry for table "b"` under
"Find an existing client". The search effect runs `searchIntakeClients("")` on
mount, which calls `search_intake_beneficiaries`; that function's inner subquery
filtered on `b.full_name` / `b.registration_number` while `b` was the alias of
the subquery itself, so the name was not in scope inside it (SQLSTATE `42P01`).
PL/pgSQL only validates embedded SQL at execution time, so the migration that
introduced the function applied cleanly and no harness had called it.

- `supabase/migrations/20261220150000_fix_intake_search_alias.sql` (forward
  only) recreates `search_intake_beneficiaries` with the same signature, return
  shape and grants; the inner query now aliases `public.beneficiaries ben` and
  filters on `ben.*`. Grants are re-applied (`authenticated` only) and the
  migration asserts `anon` has no EXECUTE.
- `supabase/tests/intake_search.sql` is a rolled-back harness with a synthetic
  doctor + `health_staff` entitlement and two invented beneficiaries. It asserts
  the empty-query call returns the probe client (the failing call), name and
  registration-number partial matches work without leaking the other probe, and
  a no-match query returns `[]`.
- The migration + harness were dry-run against `zdtaludwhxnjutosrnvi` inside
  `begin; … rollback;`, then the migration was **applied on 2026-12-20** with
  `supabase db query --remote --file` and recorded via `migration repair`. The
  harness was re-run against the applied function (rolled back) and passed;
  read-only probes confirm the fixed definition, `authenticated` EXECUTE and no
  `anon` EXECUTE. `0011` remains intentionally unapplied.
- The Dashboard Identify step no longer lists clients on mount. Like the
  Messages recipient autocomplete, it searches only when the input has a
  non-empty query (debounced) and renders matches in a floating dropdown under
  the field while focused; selecting a suggestion clears the query, and blur
  closes the dropdown. `testid="intake-results"` now lives on the dropdown and
  each row is `testid="intake-suggestion"`.

---

## 2026-12-20 - Threaded secure messaging with recipient search and broadcasts

Secure Messages became a conversation model without changing the screen's
markup, layout or styling. The production send failure
(`new row violates row-level security policy for table "messages"`) had two
causes: `messages_write` demanded `role_allows('messages','insert')`, and the
`admin` role had no `messages.insert` row in `role_permissions`; the policy also
accepted only a single `recipient` string, so there was no way to address a
group. Both are fixed in SQL, not by weakening the check.

- `supabase/migrations/20261220120000_group_messaging.sql` (forward-only): adds
  `message_threads`
  (subject, broadcast flag/scope, creator) and `thread_participants`
  (per-user read watermark), adds `messages.thread_id` plus
  `insert_seq bigint generated always as identity` (deterministic order for
  messages written in one transaction), backfills every legacy message into its
  own thread, then makes `thread_id` `not null`. `messages_write` is **dropped**:
  direct inserts are closed, so every write goes through `send_message()`.
  Participant-only RLS on `message_threads`/`messages`; `thread_participants`
  is own-row only to avoid policy recursion, and insert/update/delete/truncate
  are revoked from `anon`/`authenticated`. The admin `messages.insert` grant is
  added, which is the actual fix for the reported failure.
- RPCs: `search_message_recipients(query, limit)` (case-insensitive partial match
  on name, email/local-part and active role keys; excludes the caller, disabled
  and unverified members; ranked, capped 5–10), `list_message_broadcast_scopes()`
  (`all` plus one `role:<role_key>` per staffed role, with live member counts),
  `send_message(...)` (direct, group, broadcast and reply in one entry point),
  `list_message_threads()`, `list_thread_messages(thread)` and
  `mark_message_thread_read(thread)`. Recipients are validated against
  `message_eligible_members()`, so an unknown, disabled or non-member id fails
  with `RECIPIENT_UNAVAILABLE` instead of creating a thread nobody can read.
  Replies require `threadId` and reject recipients/scope (`THREAD_APPEND_ONLY`).
  A direct/group send reuses an existing non-broadcast thread with exactly the
  same participant set, so a conversation stays one conversation.
- `src/data/api.ts` now wraps those RPCs (`searchMessageRecipients`,
  `loadMessageBroadcastScopes`, `loadMessageThreads`, `loadMessageThread`,
  `sendThreadMessage`, `markMessageThreadRead`) and maps SQL errors to readable
  copy. The old direct-insert `sendMessage()` and `loadMessages()` client paths
  are gone. Demo mode keeps the same contract in memory: threads seeded from
  `mockData.messages`, search over the demo `USERS` directory, broadcast scope
  counts, read watermarks and send results.
- `src/pages/Messages.tsx` keeps the existing markup/classes and adds behaviour:
  thread list with unread counts and last-message timestamps, polling + refresh
  on window focus, a reading popup that marks the thread read, reply-in-thread
  from the popup, and a compose flow with debounced recipient autocomplete
  (stale-response guarded), removable chips, and a broadcast selector populated
  from the server. Edge cases covered: empty search results, deactivated
  accounts, duplicate selection, large broadcast lists (count shown, no chip
  explosion) and send failures.
- `src/components/ui/Modal.tsx`: the focus-on-open effect re-ran on every parent
  render because `onClose`/`requestClose` changed identity, so typing in the
  compose input lost focus after any state update. `onClose` is now held in a
  ref and `requestClose` is stable (`useCallback([])`), so the effect depends
  only on `[open, requestClose]`.
- `src/index.css`: the recipient suggestion dropdown painted behind the fields
  below it. `.compose-stagger > *` used `animation: compose-rise … both`, which
  keeps `transform: translateY(0)` applied after the animation ends; every
  direct child (each compose field) therefore became its own stacking context
  at the same level, and the later fields painted over the first field's
  `z-20` dropdown. Fill-mode is now `backwards`, so the transform is released
  after the entrance animation and the dropdown's `z-20` competes at the panel
  level again.

Verification: `npm run test` (115 tests, 20 files), `npx tsc --noEmit -p .`,
targeted ESLint on the changed TS files, `npm run build` and `npm run build:demo`.
Browser checks of both built artifacts: production renders `StartupBlocked` and
no clinical screen; the demo artifact passed 27 assertions covering thread list,
reading popup, unread clearing, reply continuity, autocomplete by role, chips,
group send, broadcast scope/count/label, empty autocomplete and empty folder
state. `supabase/tests/group_messaging.sql` (rolled-back harness) was executed
against the production project inside `begin; … rollback;` with no errors, and a
read-only probe afterwards confirmed the new tables/columns/RPCs and the admin
grant were absent — the rollback held. **Applied to `zdtaludwhxnjutosrnvi` on
2026-12-20** with `supabase db query --remote --file` (the file wraps itself in
`begin; … commit;`) and recorded with
`supabase migration repair --remote --status applied 20261220120000`; `0011`
remains intentionally unapplied, so `db push` was not used. Post-apply probes:
`messages.thread_id` is `not null` with **0 orphan messages**, the one legacy
message was backfilled into one thread with 9 participants (its free-text
recipient did not resolve to a member, so the documented fallback preserved
org-wide visibility), the admin `messages.insert` grant exists, `messages_write`
is gone while `messages_read` remains, all 9 messaging functions exist, RLS is on
for both new tables, `authenticated` has SELECT but **no INSERT** on them, and
`anon` has no EXECUTE on any messaging RPC while `authenticated` does.

---

## 2026-12-19 - Count clinical visit vitals as client readings

Fixed the Clients screen continuing to show `0 readings` for clients whose
vitals were recorded through unified intake or WWW visit import. Those writes
store vitals on `clinical_visits`, while `list_record_beneficiaries` only
counted `health_measurements`, so every member with intake-only observations
looked empty even though the visit card displayed the vitals.

- `src/utils/clinicalReadings.ts` (with tests) merges `health_measurements` and
  clinical visits that contain at least one numeric vital into one newest-first
  reading list. `Clients.tsx` uses it for the summary VitalCards and a renamed
  "Reading history" card (health measurements remain editable; visit readings
  are read-only and attributed to their clinical visit). The list count and
  last-reading date come from the server RPC, so the forward migration updates
  that shape without changing field names.
- `supabase/migrations/20261219130000_count_visit_vitals_as_readings.sql`
  replaces `list_record_beneficiaries` to sum both sources (only visits with a
  numeric vital) and take the newest reading date across both, preserving the
  existing entitlement/unlock checks and authenticated-only grants. **Applied
  to `zdtaludwhxnjutosrnvi` on 2026-12-19** via `supabase db query --remote`
  and recorded with `migration repair`; read-only checks confirmed the updated
  body, `authenticated` execute, no `anon` execute, and the history row. The
  rolled-back harness `supabase/tests/clinical_visits.sql` now asserts the
  visit-vitals count/date returned by the RPC.

Verification: `npm run test` (110 tests), `npx tsc --noEmit -p .`, targeted
ESLint on changed TS files, `npm run build`, `npm run build:demo`, and browser
checks of the built artifacts (production startup gate and demo Clients route).
A read-only production query using the same lateral aggregation returned
non-zero reading counts (including 2 for the client with two visits) before the
migration was applied.

---

## 2026-12-19 - Fix Clients record selection being dropped by URL sync

Fixed a Clients screen glitch where clicking a client inside a folder briefly
opened the record and then snapped back to the folder list: selecting a client
wrote `membershipId` to the URL, which triggered the one-shot URL restore
effect to reset selection; while it fetched, the URL sync effect stripped
`membershipId` again, so the restore exited without reselecting the client.
`src/utils/clientsSelection.ts` (with tests) now builds/keys the selection
query; internal selection writes mark the URL as already applied so the restore
effect skips them, and the restore effect suppresses URL sync for the whole
fetch instead of clearing the flag on the first render. Initial shared links
are preserved until boot completes and the restore runs.

Verification: `npm run test` (106 tests), `npx tsc --noEmit -p .`, targeted
ESLint, both builds, and browser checks of the production and demo artifacts.

---

## 2026-12-19 - Intake folder picker and temporary folder unlock window

Two Commit Intake additions built on the existing record primitives rather than
parallel mechanisms:

- **Existing-folder picker:** the intake wizard's Review step now has a
  searchable selector listing all EMR folders in the workspace via the new
  all-months `list_intake_folders(p_query)` RPC (name, id, month/year, lock
  status, beneficiary count). Selecting an existing folder sends its id as
  `p_folder_id` to `commit_intake` so no duplicate folder is created; leaving
  the selection empty preserves the automatic monthly `Unified intake` folder.
  In demo mode, the picker states that folders are browser-local and not used.
- **Temporary unlock window:** `organizations.folder_unlock_default_minutes`
  (default 15, check 5–120) is editable by admins in Settings through
  `get_record_security_settings()` / `set_record_security_settings(integer)`;
  the setter is admin-only and audited. `create_record_folder` now accepts a
  null timeout and falls back to the org default, while explicit timeouts stay
  validated 5–120. `record_folder_unlock_expires_at(folder_id)` exposes the
  current user's session expiry (also included as `unlocked_until` in
  `list_record_folders`). The Clients screen shows a ticking countdown on
  unlocked folders and in the selected-folder banner, auto-relocks on expiry,
  and, if a user is actively editing when the window expires, hides the edit
  modal behind `UnlockFolderModal` without discarding the draft and restores it
  after re-unlock. `unlock_success` audit details now include folder id/name,
  user, unlock time, expiry, and duration (rendered in the audit log).
- **Migration:** `supabase/migrations/20261219120000_intake_folder_picker_unlock_window.sql`
  is a forward migration; no applied migration was modified. **Applied to
  `zdtaludwhxnjutosrnvi` on 2026-12-19** with `supabase db query --remote --file`
  and recorded in remote migration history with `migration repair` (`db push`
  was not used because `0011` remains intentionally unapplied). Read-only
  remote checks confirmed the org default column/check constraint, all new and
  updated RPCs, authenticated-only grants (no anon execute, internal expiry
  helper not client-executable), and the history row.

Verification: `npm run test`, `npx tsc --noEmit -p .`, targeted ESLint on
changed files, `npm run build` and `npm run build:demo`. Browser check of the
production `dist/index.html` showed `StartupBlocked`; the demo artifact booted
and completed the wizard through Review, showing the honest demo-mode folder
note. The demo saved-confirmation copy no longer claims server folder filing.

---

## 2026-12-19 - Unified client intake wizard and consent-gated writes

Merged the Dashboard Demographics and Medical Review slots into one five-step
intake wizard (`src/components/intake/IntakeWizard.tsx`): Identify client ->
Demographics -> Clinical -> Consent -> Review & Commit. Identity is a hard
gate and uses a stable beneficiary id, not a name-keyed browser store.
Demographics autosave on blur and before advancing (optional fields can be
marked N/A, cleared, and remain disabled), while clinical drafts stay in memory
until complete consent is recorded. The review step commits person
demographics, one encounter and consent through a single server RPC with an
idempotency key per intake.

- `src/data/intake.ts` is the adapter. With Supabase configured it calls
  `search_intake_beneficiaries`, `create_intake_beneficiary`,
  `save_beneficiary_demographics` and `commit_intake`; demo mode uses
  localStorage only, and a production build with no backend throws via
  `requireBackend` (no fixture fallback). Demo commits store
  `{id, beneficiaryId}` per idempotency key and reject a key reused for a
  different client (`IDEMPOTENCY_KEY_REUSED`).
- `src/types.ts` gains `Demographics` (`notApplicable` flags), intake
  client/commit types, and optional encounter context on `MedicalReviewEntry`.
  `src/utils/demographics.ts` centralises normalisation and age-band derivation;
  `sealConsent()` stamps `recordedAt` only at write time.
- Supabase migration `20261218090000_consent_gated_clinical_writes.sql` adds
  `record_consent_is_valid`/`record_require_consent` and requires complete
  consent in `add_record_visit`, `add_health_measurement` and
  `update_health_measurement`. `Clients.tsx` and `RecordForms.tsx` collect
  consent for measurements/visits and skip legacy WWW entries without it.
- Supabase migration `20261219100000_unified_intake.sql` adds
  `beneficiaries.demographics` + optimistic `version`, beneficiary search/create,
  demographics autosave, and atomic `commit_intake`. `commit_intake` validates
  consent before any write, auto-files the encounter into a monthly
  `Unified intake` folder for the existing folder-based Clients UI, records
  `intake_commit`/`demographics_update` audit actions, and is authenticated-only.

Verification: `npm run test` (all unit tests including intake demo/Supabase/
production guards and demographics helpers), `npx tsc --noEmit -p .`, targeted
ESLint, `npm run build` and `npm run build:demo`; the production artifact stayed
on `StartupBlocked`, and the demo `dist/index.html` was browser-walked through
identify -> demographics autosave -> clinical -> future visit timestamp
rejection -> consent gate -> review -> commit and reload search. **Both new
migrations were applied transactionally to `zdtaludwhxnjutosrnvi` on 2026-12-19**
with `supabase db query --file` and recorded in remote migration history with
`migration repair`; `db push` was not run because `0011` remains intentionally
unapplied. Read-only checks confirmed the new beneficiary columns and RPCs,
authenticated-only grants (no anon execute), the expanded audit action list, and
both migration history rows.

## 2026-12-13 - Add Settings Team admin panel

Added a Team card to Settings (live admins only) listing workspace members with
assignment chips, free role slots, approve-as-role, suspend/reactivate, slot
revoke, and slot creation — all through the existing SECURITY DEFINER RPCs
(`approve_profile`, `assign_role`, `revoke_role`, `suspend_membership`,
`create_role_instance`), each of which re-checks `is_admin()` server-side.
Forward migration `20261213104137_team_admin_panel.sql` (applied) adds the
admin-gated `list_team_members()` listing RPC, revokes inherited anon/PUBLIC
execute on the team RPCs, and is covered by the rolled-back harness in
`supabase/tests/team_admin.sql` (admin list/suspend/reactivate pass; member and
outsider denied). Demo mode never renders the panel.

## 2026-12-11 — Allow admin signup and globalize the admin role

Added Administrator to the public signup role list for testing and applied
forward migration `20261211165040_allow_admin_signup.sql`, which supersedes the
0012 clamp: `auto_approve_signup_profile` now accepts `admin` and grants a
verified profile, active membership and a free admin role slot immediately.
`handle_new_user` no longer rewrites an admin request to reception. This is a
testing convenience — anyone reaching signup can become admin — and must be
reversed before any real-PHI or public deployment (restore the 0012 clamp or
apply the 0011 invite-only cutover).

Also applied `20261211113946_globalize_admin_role.sql` the same day: admin
authority now resolves from verified role assignments in the sole active
workspace via `workspace_org_id()`/`current_role_keys()` instead of
`profiles.active_org_id`, `create_organization`/`archive_organization` raise
`MULTI_ORG_DISABLED`, the `approve_profile` undefined-identifier bug is fixed,
and legacy profile-role RPCs count the last admin globally. Historical rows,
entitlements, folder passwords, and audit history are preserved.

## 2026-12-07 — Polish compose modal motion and elevation

Replaced the modal's competing 200ms fade-in animation and 150ms ease-out
transition with a single 260ms ease-out `modal-enter` rise/scale, a 340ms
backdrop bokeh ramp (`backdrop-filter: blur(0)` → `blur(8px)` with the dim,
falling back to dim-only where unsupported), and a shorter 180ms ease-in exit
that un-blurs as it fades. Compose fields
now stagger in by 40ms steps using transform/opacity only. Also deepened modal
elevation (shadow-2xl plus a subtle ring), strengthened header/description
contrast, gave compose fields white surfaces with stronger borders and focus
rings, and made footer actions at least 44px tall with a tinted footer bar.
Reduced-motion handling already collapses these durations and now also clears
the stagger delays.

## 2026-12-07 — Unify Clients into the folder-based records module

Merged the standalone Clients/Patients surfaces into the folder-based records
module at `/clients`: month → folder (security boundary) → client → clinical
visits and measurements. The Beneficiary Records RPCs, entitlements, folder
passwords, unlock sessions, and audit logs remain authoritative. Legacy
`/patients`, `/patients/:id`, and `/beneficiary-records` links redirect to
`/clients`; the standalone Patients and PatientDetail pages were retired, while
Medical History, Lab Results, Topbar search, and Dashboard Medical Review remain
and now link into the unified module.

Added forward migration `20261207204634_unify_clients_clinical_visits.sql`
(applied to the live project on 2026-12-07; rolled-back harness verified staff
create/dedupe, viewer read-only, and outsider denial): a private `clinical_visits`
table linked to beneficiaries/memberships plus `list_record_visits` and
`add_record_visit` RPCs. `add_record_visit` enforces the same manage entitlement
and folder-unlock checks as measurements, validates the membership, and dedupes
imports by `(org_id, source, source_id)`. The unified UI can import browser-local
WWW registry visits into a selected folder; in demo mode it renders those local
visits grouped by month, facility, and client read-only.

## 2026-11-30 — Make the sidebar an overlay drawer

The sidebar now uses one closed-by-default overlay state at every breakpoint.
Opening it slides the fixed panel in with a 300ms ease-in-out transition over a
dimmed, blurred backdrop; the page content keeps its layout and is never pushed
aside. The Topbar button toggles it, while the backdrop, Escape key, close button
and navigation links close it.

## 2026-11-30 — Remove the Orders section

Removed the WWW Orders page and route, sidebar/mobile navigation, role-route
permissions, Topbar and patient-chart **New Order** actions, the Dashboard matched
client Active Orders lookup, the shared `loadOrders`/`saveOrder` data functions,
mock orders, `OrderItem`/`OrderType` types, and the Orders-only CDS engine. Also
removed the route step-up gate and `LoginStepUp` screen because no sensitive client
route remains; the identity state machine and database step-up rule were preserved.

The applied `orders` table, historical migrations and audit history were not
deleted. They are now unreachable from the application, so a future order feature
would need a deliberate product decision and a new client/server contract rather
than restoring this screen implicitly.

## 2026-11-30 — Remove hospital-style dashboard metrics and scheduling

Removed the WWW Clients, WWW Admitted Clients, WWW Priority Clients and WWW
Scheduled Appointments KPI cards, along with their admission/acuity counts, mock
department-bed total and scheduled-appointment count. Also removed the Dashboard
header client-count badge (its `clientCount` derivation and `Users` icon); the
Dashboard still loads patients for Medical Review autocomplete and error display.
Also removed the Dashboard
`AppointmentSlot` booking/cancellation form and its local appointment state from
the active dashboard path; the underlying `src/utils/appointments.ts` store remains
for any existing callers/data. The dashboard now has no KPI-card row, matching
this non-hospital workspace. A historical RFD entry still describes the retired
layout for traceability.

## 2026-11-30 — Avoid invalid order reads before patient selection

Dashboard Medical Review and the Orders page could call `loadOrders("")` while no
patient was selected, producing `patient_id=eq.` and a PostgREST 400. The shared
loader now returns an empty list for an empty ID without touching Supabase; a
backend-mode regression test asserts that no query is made. The separate repeated
`vitals` `net::ERR_BLOCKED_BY_CLIENT` error was diagnosed as a browser/extension
block before the request reached Supabase, not a database or migration failure.

## 2026-11-30 — Generalize monthly records around beneficiaries

Renamed the records route to `/beneficiary-records`, its page/data/form modules,
navigation, domain types, RPC wrappers and user-facing copy. Class/student wording
is removed from active screens; the same year → month → group folder → beneficiary
→ measurement workflow and explicit entitlement/folder-password controls remain.

Added forward migration `20261130081832_generalize_beneficiary_records.sql`. It
renames the applied tables, columns, constraints, indexes, triggers and RPCs to
`record_*`/`beneficiaries`, recreates every affected function body, and retains
existing UUIDs, rows, bcrypt hashes, password versions and unlock sessions. Legacy
`student_*` access-log actions stay valid as historical audit values; new writes
use `beneficiary_*`. Already-applied migrations are unchanged.

Local verification: 85 unit tests, typecheck, lint (0 errors, 7 existing Fast
Refresh warnings) and both builds passed. The forward migration and SQL harness
parse locally, including all function bodies (the offline rowtype declaration in
`unlock_record_folder` was substituted with `record` only in memory for that
syntax check). The production artifact correctly refused to boot without backend
environment variables. In the built demo artifact, sign-in, the dashboard, the
`Beneficiary Records` sidebar/mobile links and the records page all rendered; the
page correctly reported that demo mode has no Supabase backend rather than serving
mock records.

After user confirmation, migration `20261130081832` was applied to
`zdtaludwhxnjutosrnvi` on 2026-11-30. Two earlier attempts rolled back cleanly and
led to fixes for the constraint catalog lookup and PostgreSQL identifier format;
the applied migration is the corrected file. Pre/post row counts and identity
checksums matched for all nine tables, including all 13 access-log rows and the
folder password-hash/version checksum. The rolled-back SQL harness passed locked
reads, rate limiting, correct unlock, viewer/outsider denial, password management,
month-isolated measurement history, empty-folder deletion and session expiry.
Legacy tables/functions/columns are gone, RLS remains enabled, direct browser table
grants remain revoked, and public RPCs remain authenticated-only. A PostgREST probe
found `list_record_months` and rejected anonymous execution with `42501`; the removed
`list_health_months` returned `PGRST202`. Security advisors show no new error; the
existing `role_permissions` RLS error is unrelated.

The database now requires the new RPC names. The refactored frontend must be
committed/deployed before production traffic uses Beneficiary Records; an older
deployed bundle cannot call the removed RPCs.

## 2026-11-29 — Monthly Student Health Records with protected class folders

Added `/health-records`: year → month → class/group folder → optional unlock →
students → measurement history. The page reuses the existing design components,
has no mock fallback, and includes search, loading/empty/error states, responsive
cards, folder management, student management and measurement add/edit.

Access is explicit per user through `health_record_entitlements`; existing clinic
roles do not automatically grant access because public signup can self-select a
clinical role. Admins have implicit full access and grant viewer/health_staff access.
Protected folders use server-verified bcrypt passwords, five failed attempts per
user/folder before a 15-minute lockout, configurable 5–120 minute sessions bound to
the GoTrue session and folder password version, and session revocation on password
changes. All tables are private and RPC-only; reads and writes check organisation,
entitlement, folder access and role on the server.

Students are shared across months through folder memberships. Measurements belong
to a membership, so the same student can have independent January and February
history without duplicate student rows. New readings append; edits are audited.
Folders can be renamed or deleted only when empty, preserving health history.
Access logs are append-only and now retain a folder-name snapshot so folder deletion
does not require mutating audit rows.

Migrations `20261129205352`, `20261129212646` and `20261129214940` were applied and
recorded on `zdtaludwhxnjutosrnvi`. The synthetic SQL harness passed locked reads,
rate limiting, correct unlock, viewer/outsider denial, password set/change/remove,
two preserved January readings, separate February history, empty-folder deletion,
non-empty deletion refusal and session expiry. Built production UI testing created
a month, folder, student and measurement, rejected a wrong folder password, unlocked
with the correct password, displayed the reading and re-locked on close. Test records
were removed; the synthetic account was disabled and its password randomized.

Verification: 83 unit tests passed, typecheck passed, lint had 0 errors (the same 7
Fast Refresh warnings), and production/demo builds passed. Security advisors show
only expected private-table RLS info and intentional authenticated SECURITY DEFINER
RPC warnings; no new error-level finding.

## 2026-11-29 — Clinical consent added to Medical Review intake

Used the Bright Futures Intake artifact as the content guide: a read-aloud explanation,
required care/data/electronic-record/assent permissions, optional follow-up/media/update
permissions, and a record of how consent was given and who took it.

The section lives in Dashboard Medical Review because that is the clinical assessment
workflow. `ClinicalConsent` is stored with the review, carried into the immutable WWW
visit, shown in Medical History and Clients, and included in print/email exports.
Required permissions and consent metadata block Save until complete; optional permissions
never block care.

Copy was adapted to this product's reality: demo/testing records stay in the browser and
configured access follows workspace roles. It does not repeat the artifact's "securely
online / only our team" claims. This is still a localStorage implementation; server-side
consent persistence and legal/policy review remain future work.

Verification: 79 tests passed, typecheck passed, lint had 0 errors (the same 7
Fast Refresh warnings), and both production/demo builds passed. In the built demo,
Save Review stayed disabled until required consent was complete, then saved the
review and matching WWW visit with consent; the Clients record displayed the
recorded caregiver, method, staff member and optional follow-up permission. The
synthetic probe records were removed afterward.

## 2026-11-29 — Confirmation redirect used a bare domain and failed path validation

After the email template was fixed, the confirmation link opened
`https://zdtaludwhxnjutosrnvi.supabase.co/wellnesswithwritingale.com#access_token=…`
and returned `{"error":"requested path is invalid"}`. Auth logs show `/verify`
returned 303, so token verification succeeded; the failure was the redirect target.

The client already sends `window.location.origin` with its HTTPS scheme. The live
Dashboard Site URL was therefore saved as bare `wellnesswithwritingale.com`, which
GoTrue treated as a relative path. The runbook now pins the production values:
Site URL `https://wellnesswithwritingale.com`, plus exact/wildcard redirect URLs
for that origin. The custom domain was verified to return HTTP 200. The Dashboard
configuration itself was not changed from this environment.

## 2026-11-27 — Password peek controls and signup confirmation-email failure

Added a shared `PasswordInput` with an accessible eye toggle to Login, Signup,
Confirm password, step-up, doctor-code, and Settings password fields. The input
still defaults to masked text and preserves autocomplete/test IDs.

The signup screenshot's **Error sending confirmation email** was traced in Auth
logs to the live Confirm signup template, not SMTP or the client request:

```text
html/template:.../templates/confirmation:5:14: no such template "header.html"
```

The repository template's opening HTML comment contained the same
`{{ template "header.html" }}` directive on line 5. GoTrue evaluates directives even
inside HTML comments, so pasting the whole file reproduced the failure. The comment
has been removed and `supabase/email-templates/confirm-signup.html` is now paste-safe;
replace the whole Dashboard body with the entire file. The client also maps this known
GoTrue error to actionable retry/support copy and has an adapter regression test.
The Dashboard template itself was not changed from this environment.

Verification: 74 tests passed, typecheck passed, lint had 0 errors (the same 7
Fast Refresh warnings), and both production/demo builds passed. The built signup
screen could not be browser-verified because Qoder Browser navigation/AX calls
timed out again.

## 2026-11-27 — Auth user deletion was blocked by the append-only event trigger

Read-only live diagnostics found no `BEFORE/AFTER DELETE` triggers on `auth.users`
and no Storage objects or Storage foreign keys. Seven public foreign keys use
`NO ACTION`/`RESTRICT`, but the failed Dashboard deletes in Auth logs were not
hitting them.

The exact error was:

```text
ERROR: auth_events is append-only (UPDATE; migration must drop the trigger explicitly) (SQLSTATE P0001)
```

`auth_events.user_id` references `auth.users(id) ON DELETE SET NULL` (`0008:110`).
Deleting the Auth user therefore updates the event row to clear `user_id`, and
`auth_events_immutable` (`0008:121-125`) calls the shared `public.forbid_mutation()`
trigger, which rejects every update. The live trigger and function match the local
migrations; this is not schema drift.

`20261127143005_allow_auth_user_event_cleanup.sql` adds a dedicated Auth-event
trigger function. It permits only an `UPDATE` that changes `user_id` from non-null
to null, leaves every other column unchanged, and sees that the referenced Auth
user no longer exists. Deletes and all other updates remain forbidden. The shared
`forbid_mutation()` function and the clinical/audit append-only triggers are not
weakened. The seven restrictive foreign keys are intentionally unchanged; they
remain separate blockers for organization owners and recorded clinical actors.

**Applied 2026-11-27.** The migration ran in a transaction and was recorded in
remote migration history. A rolled-back disposable-user probe deleted the Auth
user, cleared its `auth_events.user_id`, and still rejected ordinary event updates
and deletes. The probe left no user or event rows. No real account was deleted;
the Dashboard deletion should now be retried for the intended user.

## 2026-11-27 — Waiting approval removed for testing; Supabase signup is immediate

The requester chose **auto-approve all signups** because there is no administrator
and the system is still being tested. Demo signup already auto-approved, so the
change applies to the Supabase-backed path.

### What changed

- Removed `/login/pending`, `PendingApproval.tsx`, the `unverified` identity state,
  and the `approval_required` transition. Inactive or revoked Supabase profiles are
  still signed out and now return a normal sign-in error instead of a waiting screen.
- Supabase signup evaluates the session GoTrue returns. A confirmed session enters
  the app immediately; when email confirmation is required and no session is
  returned, the form asks the tester to confirm their email and sign in.
- Signup now offers Doctor, Nurse, Reception and Lab. Admin is not publicly
  selectable; `0012` clamps a forged Admin request to reception in SQL.
- `0012_auto_approve_signups.sql` replaces `handle_new_user()` for testing: it
  verifies the profile, creates active membership, allocates a role instance and
  assignment, records `profile_approved`, and backfills existing pending testers.
  Its helper is not executable by `anon` or `authenticated`.
- Confirm-signup email copy, the runbook, backend README, ADR-0003 note and risk
  register now describe testing auto-approval instead of administrator approval.

### Security boundary

This intentionally reopens R-22 and is recorded as **R-25**. Public clinical signup
can enter the clinic tenant without an administrator. Admin self-grant remains
blocked, email confirmation and revocation still apply, and the behavior must be
disabled or reversed before real PHI or a public deployment. `0011` remains the
future invite-only target and intentionally replaces `handle_new_user()` again.

### Verification and limits

- `npm run test`: **73/73 passed** (11 files), including new Supabase adapter tests
  for immediate signup, confirmation-required signup and inactive-profile rejection.
- `npm run typecheck`: passed.
- `npm run lint`: 0 errors, the same 7 Fast Refresh warnings.
- Exact CI lint gate: passed.
- `npm run build` and `npm run build:demo`: passed; each produced a ~768 kB single
  HTML artifact.
- Built-screen browser check: **not completed**. The preview server started twice,
  but Qoder's Browser tab did not attach and AX/navigation calls timed out, including
  a retry after the panel was opened. No UI success is claimed.
- `0012` was applied transactionally to `zdtaludwhxnjutosrnvi` on 2026-11-27 and
  recorded in remote migration history. Read-only checks confirm: 0 pending profiles,
  0 verified profiles without active membership, the trigger calls the auto-approval
  helper, and neither `anon` nor `authenticated` can execute that helper directly.
  A rolled-back trigger probe created a verified Doctor with matching membership and
  assignment, and a forged Admin request became verified Reception with matching
  membership and assignment. No probe accounts remain. A real email-confirmation
  round-trip remains to be verified.

## 2026-11-13 — Owner/admin handover to `michaelnnamdi62@gmail.com` authored; the ask was first read as a break-glass change

The request came as "change the break-glass admin account to
`michaelnnamdi62@gmail.com`". That is not executable as written:
`michaelnnamdi62@gmail.com` is one of the two platform owners, and `0011` refuses an
owner as break-glass from both directions — `set_break_glass_admin()` raises
`BREAK_GLASS_CANNOT_BE_OWNER` (`:211-214`) and `guard_platform_owners()` blocks the
mirror insert (`:130-133`), which is 0011 asserting decision 5 of ADR-0005
(`:117-126`). The reason is not tidiness: break-glass is worth having precisely
because neither owner knows its password, so pointing it at an owner's everyday
mailbox deletes the escape hatch that exists for the case where both mailboxes are
lost. Confirmed with the requester: the target was the **owner/admin** account, not
the emergency identity. Nothing in `0011` or ADR-0005 needed changing.

Two facts about scope that fell out of that:

- `0011` is still `STATUS: authored, NOT APPLIED`, so `public.platform`,
  `break_glass_user_id` and `set_break_glass_admin()` do not exist on
  `zdtaludwhxnjutosrnvi`. There was no live break-glass *designation* to change;
  the break-glass identity is a GoTrue account, `admin@www.clinic` (§5b).
- The owner/admin that does exist is `organizations.owner_user_id`, seeded
  `role='admin'` at `0003_seed.sql:35` and adopted by `0010`'s backfill
  (`0010:351-359`, expected state at `0010:1092`).

### Why it is hand-written SQL and not `transfer_ownership()`

`transfer_ownership()` (`0010:927-971`) needs `is_org_owner()` from a live admin
session and `has_recent_mfa()`. The current owner is `disabled_at` with an unknown
password, so `current_org_id()` fails closed and the RPC raises `FORBIDDEN`; and
`auth.mfa_factors` has 0 rows, so it would raise `STEP_UP_REQUIRED` even from a
working session. There is no route to this change that does not bypass a control,
so the work is to make the bypass explicit rather than to pretend there is a clean
one. `supabase/GO-LIVE-RUNBOOK.md` §5c and **R-24** carry it;
`supabase/db/transfer-owner-to-michael.sql` is the annotated scratch copy (that
directory is gitignored, so §5c is the tracked text).

**Not applied.** The project was not touched — `npx supabase migration list
--remote` was blocked here, and remote writes need a human in the loop. §5c is
ready for Dashboard → SQL Editor.

### What §5c pins down

- Asserts before writing: org active, target exists, `verified`, `disabled_at`
  null, active membership, and not already the owner — a null
  `owner_user_id` would make `current_role_keys()` return `{}` for everyone.
- `owner_user_id` **and** the Admin-1 instance both move. Ownership alone is enough
  for `is_admin()` because `current_role_keys()` unions `'admin'` for the owner
  (`0010:258-259`); the assignment is what makes it durable and revocable on its
  own row.
- Michael keeps his doctor assignment, per ADR-0005:52-54 — ownership is orthogonal
  to role and he retains clinical access. `admin@www.clinic` also keeps its Admin-1
  row, per ADR-0005:113-114.
- Writes its own `ownership_transferred` `auth_events` + `audit_log` rows, since
  the RPC's audit statements never fire on this path.
- Verification is the §6 impersonation probe, not a glance at `profiles.role`: that
  column is the legacy cache no policy reads (`0010:285-286`), and
  `sync_legacy_profile()` orders by `slot_no`, where doctor and Admin-1 are both
  `slot_no = 1`, so its pick is a tie.


## 2026-11-11 — All six GoTrue email templates now live in the repo

The Dashboard is the only place Supabase keeps an email template, so every one of them
was effectively unmanaged: nothing in git described what a real user receives, and the
defaults would have been the first thing an invited clinician saw. `supabase/email-templates/`
now holds all six — `confirm-signup`, `invite-user`, `reset-password`, `change-email`,
`magic-link`, `reauthentication` — plus a README mapping each to its Dashboard entry, its
subject line, and whether this app actually sends it.

### Only one is sent today
`signUp()` fires Confirm signup. `functions/invite` is undeployed and needs `0011`
(ADR-0005); there is no forgot-password route, no `updateUser({ email })` call, no
`signInWithOtp`, and step-up is `/login/step-up` + `has_recent_mfa()` rather than an email
reauth. Each file says in its header which flow is dormant, so nobody reads a template as
evidence that a feature exists. They are configured anyway, because a generic GoTrue
default on a clinical system is how a recipient learns about the product from a
phishing-shaped link.

### Design, not decoration
One skeleton across all six, taken from the app rather than invented: `#f1f5f9` canvas
(the `body` background in `src/index.css`), white card with a `#e2e8f0` hairline and 16px
radius, the brand cross tile + wordmark from `Login.tsx`, `#13726c` actions, and a
brand-50 panel with a brand-600 rule carrying the single fact that flow needs. Inter first
with Helvetica/Arial fallback, every rule inline, tables for layout — Outlook and Gmail
strip `<style>` and `@import`. The logo cell is a text `+` mirroring `WwwLogo.tsx`; the
real foundation mark goes in when the foundation supplies one.

### Copy kept to what runs
No expiry times (none are configured), no "secure/encrypted/HIPAA" wording, and
Reauthentication says a change was **requested** rather than that anything was detected —
there is no detection in this build. Confirm signup and Invite user both state that
confirming an address is not approval, because `approve_profile()` grants access and that
is exactly what `/login/pending` exists to explain. Reset password says a reset neither
removes nor restores a second factor, which is the consequence Settings already warns
about (R-14).

### Verification
Rendered `invite-user.html` in a browser: wordmark order correct, both action links carry
`{{ .ConfirmationURL }}` literally, tile and button compute to `rgb(19,114,108)` =
brand-600, 560px card present. Tag balance and structure checked across all six. **Not
rendered in a mail client** — no inbox exists here, so spacing, dark mode and Outlook's
ignoring of `border-radius` are unverified. The link host in every template is still the
localhost Site URL until R-23's Dashboard half is done; these files change the look of the
link, not where it points.

## 2026-11-11 — The live site was mailing localhost confirmation links (R-23)

Reported from `meridian-health-ehr.vercel.app`: the email verification link opened a
localhost address. Root cause is not in the app's URL handling — `signUp()` in
`src/identity/supabase-adapter.ts` passed no `emailRedirectTo`, so GoTrue built the link
from the project's **Site URL**, which is still a dev-machine default because nothing in
this repo ever set it. Runbook §4 listed Confirm-email and TOTP toggles and had no URL
configuration step at all; that gap is how this reached a live clinical URL.

Same defect will hit password recovery and ADR-0005 invitations, since all three build
links the same way — the `invite` function reads `INVITE_REDIRECT_TO`, which is unset.

### Both halves, and only one of them is code
- `signUp()` now sends `emailRedirectTo` from `window.location.origin`, so the link host
  matches wherever the app is actually being served (preview deploys included). Guarded on
  `^https?://` because a `file://` origin reports `"null"`.
- **The code half changes nothing on its own.** GoTrue silently drops a `redirect_to` that
  is not on its Redirect URLs allowlist and falls back to Site URL — so the Dashboard edit is
  the actual fix: Site URL `https://meridian-health-ehr.vercel.app`, allowlist the same origin
  plus `http://localhost:5173/**` only if dev links are wanted. Written into §4 with the
  HashRouter warning: the redirect must be the origin root, since GoTrue appends its session
  as `#access_token=…` and a path-based `/confirm` route does not exist in a single-file build.

### Deliberately not added
No `VITE_APP_URL` build variable — `window.location.origin` already knows where it is
running, and a second source of truth for the same fact is how Site URL got stale.

### Verification and what is NOT verified
`npx tsc --noEmit -p .` clean, `npx eslint` on the adapter 0 problems, `npx vitest run`
green. The localhost link itself is **not** reproduced or re-verified from here — the CLI
does not expose auth settings, so the Site URL value is inferred from the symptom and the
fix is untested until someone reads the Dashboard field and clicks a real confirmation
mail. Expected outcome afterwards: the link lands on `/`, and because confirmed email is not
the same thing as `profiles.verified`, the user should reach `/login/pending`, not the app.

## 2026-11-09 — Settings stops promising a save it never performed

The header button said "Save changes" while doing nothing at all: the profile fields
are read-only, the security rows save themselves through the adapter, and the four
switches below only held `useState`. Leaving the page discarded them. That is the same
defect the Security card already names in a comment — a control that silently does
nothing tells a clinician the control protected them — so the whole page got held to
that standard instead of just deleting the button.

### What actually works now
- **Save changes button removed.** The subtitle states the rule: every control saves
  itself, so nothing is left pending on the page. A button that batches writes to a
  transport that doesn't exist was the lie, not the layout.
- **Default chart tab is real** (`src/utils/preferences.ts`, key `www-default-chart-tab`).
  `PatientDetail.tsx` reads it at mount, validating against the tab list it renders, so a
  stale or unknown value opens Overview rather than a blank panel. `CHART_TAB_NAMES` moved
  into the util so the picker and the chart cannot drift — the select previously offered 4 of
  the 6 tabs the chart actually has.
- **High-contrast mode, and all three notification toggles, became `Not in this build`
  badges.** There is no contrast stylesheet, no email transport and no push service in this
  app, so a switch had nothing to turn on and the setting had no consumer to mislead later.
  One honest counterexample stays in the card: critical alerts *do* surface in the top-bar
  bell, so that row says `Working`.
- **"Change photo" was a `<button>` with no handler.** Replaced with a line saying photo
  upload is not in this build.
- `saveDefaultChartTab()` returns `false` when the browser refuses storage, and the page
  prints that instead of claiming success — `preferences.test.ts` covers the refusal path.

### Ceiling
Device-local, one key per preference, no server row. A `user_preferences` table behind an
RPC replaces `src/utils/preferences.ts` without touching either call site; the copy on the
page already warns that a preference does not follow the account to another browser.

### Verification
`npx vitest run` 71/71 (4 new) · `npx tsc --noEmit -p .` clean · `npx eslint` on the four
changed files 0 warnings · `vite build` and `vite build --mode demo` both produce the
single-file dist · demo artifact in the browser: set Labs → note confirms → chart opens on
Labs → survives a full document reload → garbage stored value falls back to Overview in both
the chart and the picker. No screenshots: the in-app browser surface stayed hidden, so this
is structural (accessibility-tree) verification, not visual.
`npm run build` intermittently fails here with `[vite:esbuild-transpile] remove
%TEMP%\esbuild-<sha>: Access is denied` — Windows is locking the transpile temp file, not a
code fault; `TMP`/`TEMP` pointed at a repo-local directory builds clean.

## 2026-11-05 — TOTP enrolment and password change move into Settings

ADR-0005 §6a listed this as client work the invite flow needs; it was also the
blocker on the cloud project, because `require_step_up_for_orders = true` with zero
enrolled factors means no real session can author an order. It could not be fixed by
a console snippet and left that way — the next owner would hit the same wall.

### Added to the seam, not to the page
`IdentityAdapter` gained `mfaStatus`, `enrollMfa`, `verifyMfaEnrollment` and
`changePassword`, plus `MfaStatus` / `MfaEnrollment` / `ActionError` types.
`useAuth()` exposes `checkMfa`, `enrollMfa`, `verifyMfaEnrollment`, `changePassword`,
each converting a thrown error into a message so no screen handles a throw.
`Settings.tsx` calls no GoTrue API directly.

- **Supabase adapter:** `listFactors` + `getAuthenticatorAssuranceLevel` for status;
  `mfa.enroll({factorType:'totp'})` returns GoTrue's own QR data URI, so no QR
  dependency; `challenge` + `verify` commits it. `changePassword` deliberately does
  **not** route through `stepUp()` — that demands an authenticator code, and this
  screen is how people get their first one. It proves the credential with
  `signInWithPassword` on the current password, then `updateUser`, which is also what
  GoTrue wants before accepting a password change. Consequence, spelled out in the
  UI: the session drops back to password-only, so a sensitive route asks for a code
  again.
- **Demo adapter:** refuses. `mfaStatus().available === false` carries the reason and
  the panel prints it instead of offering a Start button — enrolling nothing against
  no server is exactly the fake control ADR-0002 forbids. Password change is real
  locally (`changeAccountPassword`, which shares `passwordProblem()` with signup so
  the policy cannot drift).
- Verified factors are separated from started-but-unconfirmed ones, and the panel
  says an unconfirmed factor grants nothing.

### Verified in the built demo artifact, not only in tests
67/67 Vitest (3 new adapter tests), `tsc` clean, ESLint clean, `npm run build:demo`
green, then served in a browser: signed in through the demo picker, opened Settings,
the 2FA row now offers **Set up** instead of the old `Not in this build` badge, the
panel shows the demo refusal verbatim with no enrolment button, and the password
panel renders all three fields with the "this browser only" hint.

The browser pass caught what unit tests could not: seeded staff identities
(`PHY-0142`) are not local accounts, so a password change answered "This browser has
no record of that account." It now answers **"Demo staff accounts have no password to
change. Use Create account to try the flow."**

### Not claimed by this change
Nothing is enrolled yet — `auth.mfa_factors` is still empty, because the owner
accounts do not exist. The Supabase path through this screen has **not** run in a
browser; no backend-configured build exists here, so only the demo adapter's
behaviour was observed. Docs asserting "no enrolment UI exists" were corrected in
`AGENTS.md`, `supabase/README.md`, `supabase/GO-LIVE-RUNBOOK.md` §5, ADR-0005 and
R-14. Also untouched and still misleading: the Settings header "Save changes" button
and the display/notification toggles persist nothing — a pre-existing no-op that
should read "Not in this build" instead.
  — closed by the 2026-11-09 entry, which removed the button, badged the toggles, and
  made the chart-tab preference real instead of merely labelling it.

---

## 2026-11-05 — Invitees set their own password; the Edge Function stops being optional

Requirement: owners invite personnel by email and there is no public sign-up. The
first draft of this assumed a **generated password delivered by email**, which was
rejected on the merits before anything shipped: an inbox persists and syncs the
secret, a mailed password proves nothing about who owns the address
(`email_confirmed_at` would be asserted by us, not earned), the repo already treats
email as an unsafe channel (R-07), and — decisively — this codebase has **no**
password management at all: no `updatePassword`, no `resetPasswordForEmail`, no
change or forgot-password screen anywhere in `src/`. A mailed password would have
become a permanent credential that nobody could rotate or recover.

So the flow is GoTrue's own invite link: the invitee sets their own password, and the
click is the proof of mailbox control.

### Added or changed
- `supabase/functions/invite/index.ts` — the only holder of the service key. It
  forwards the caller's JWT to `assert_can_invite()` (authority lives in SQL, as
  everywhere else), then either `admin.inviteUserByEmail` (auto email) or
  `admin.generateLink` returning a link once for the owner to deliver. Nothing
  generates, stores or logs a password; the stored `token_hash` is a SHA-256 of
  GoTrue's token and is NULL for auto-email delivery, where we never see it.
- `0011_platform_owners_invite_only.sql` — `invitations` gains `user_id`,
  `full_name`, `delivery`, `sent_at`, `claimed_at`, and `token_hash` becomes
  nullable; `assert_can_invite()`, `record_invitation()` (service-role only, and it
  re-validates that the named inviter is still an owner and member) and
  `claim_invitation()` replace 0010's `invite_member()`, which minted our own bearer
  token and handed a raw secret to the SPA.
- `supabase/functions/README.md` — deploy commands and the rules the function relies
  on.

### Caught by the dry run, fixed before finalising
- `create_role_instance()` was still gated on `is_admin()`; break-glass holds no
  `Admin-1` instance, so it could not staff a second nurse in an emergency. Now
  `platform_can_manage()`, with `admin` slots still owner-only.
- Claiming an invitation fails `NO_FREE_ROLE_SLOT` unless a slot exists — correct,
  and the invitation flow must therefore open slots deliberately rather than assume
  one is free.
- `deno` is not installed here, so the function is **not type-checked and not
  deployed**; treat it as reviewed-by-reading. All 17 SQL probes in
  `docs/risk-register.md` were rolled back and confirmed clean.

R-22 stays **Mitigated**, not closed, until `0011` is applied, the function is
deployed, and public sign-up is switched off in GoTrue.


## 2026-11-05 — Two platform owners, not one; `0011` re-authored and dry-run verified

The requirement changed mid-flight: `wellnesswithwritingale@gmail.com` **and**
`michaelnnamdi62@gmail.com` are both platform owners, and public sign-up still goes
away. Ownership therefore cannot be a column — it is a set.

- `supabase/migrations/0011_platform_owner_invite_only.sql` was **deleted before it
  was ever applied** (two files with the same `0011` version would have collided in
  the CLI ledger).
- New: `supabase/migrations/0011_platform_owners_invite_only.sql` — 32 statements,
  `pglast` clean, **not applied**. `public.platform` keeps only platform-wide
  settings (`break_glass_user_id`), and `public.platform_owners(user_id pk,
  granted_by, granted_at)` is the owner set. `is_platform_owner()` is an EXISTS over
  that set joined to a `verified and disabled_at is null` profile, so a revoked
  owner loses ownership on the next query like every other `0008`-era gate.
- Guards added for the multi-owner case, all verified by `begin; … rollback;`
  against the live project (head → bootstrap → probes → §9 assertion):
  `PLATFORM_OWNERS_ARE_IMMUTABLE` (no UPDATE), `CANNOT_REMOVE_LAST_OWNER` (delete
  guard, which also fires on the `auth.users` cascade), `BREAK_GLASS_CANNOT_BE_OWNER`
  (insert guard + `set_break_glass_admin`), `revoke_platform_owner()` requiring
  `has_recent_mfa()`, and admin-role grants restricted to owners in both
  `assign_role()` and `invite_member()`.
- One semantic correction while writing it: `assign_role()` had to move from
  `is_admin()` to `platform_can_manage()`, because break-glass is expected to be able
  to reassign clinical roles in an emergency without necessarily holding the org's
  `Admin-1` instance. A dangling `if not found` from that edit was caught before the
  dry run, not after.
- Dry-run evidence: owner `is_platform_owner()` true and still reading 2 patients;
  owner granted `Admin-1` fine; break-glass `platform_can_manage()` true, invited a
  nurse with a 64-char token, blocked from both admin invite and admin slot;
  `create_organization()` gone; `revoke_platform_owner()` at `aal1` →
  `STEP_UP_REQUIRED`. Post-rollback confirmed clean (no new tables, `org_id` back to
  `not null`, `create_organization()` present, nurse's revocation restored,
  memberships still 6).
- ADR-0005 amended (decisions 1, 2, 5 and the ordering); `AGENTS.md`,
  `supabase/README.md` and `docs/risk-register.md` now describe two owners.

**Blocker to applying `0011`:** `wellnesswithwritingale@gmail.com` does not exist —
the project has 6 accounts (5 seeded staff + yours). It must be created **while
public sign-up still works**, then the owner set bootstrapped, then sign-up disabled.
`0011` §9 aborts the migration if the owner set is empty, so the sequence is
enforced by the database rather than by discipline.

---

## 2026-11-05 — `0010` is live; `0011` refused to apply, which is the guard working

`supabase db push --remote` moved the project to 0001–**0010** applied. Tenancy and
authorisation no longer read `profiles.org_id`/`profiles.role` — they resolve
through `org_memberships`, `org_role_instances` and `role_assignments`, and the
permission matrix is 31 data rows in `role_permissions` seeded verbatim from the
old `role_allows()` CASE (wildcards included, so R-21 is preserved rather than
silently changed). `profiles.org_id`/`role` survive as a cache written by
`sync_legacy_profile()`.

Backfill on the real data: 6 memberships, 6 slots (`Admin-1, Doctor-1, Doctor-2,
Lab-1, Nurse-1, Reception-1`), 6 live assignments, **0** accounts left without a
membership, and the migration's own assertion block passed — otherwise it would
have aborted like `0011` did.

Access was re-probed after the swap rather than assumed: your account still resolves
the org and reads its 2 patients with `role_allows('orders','insert')` true; the
revoked seeded doctor gets `current_org_id()` NULL, `is_admin()` false and 0
patients. The deployed login page renders unchanged.

**`0011` aborted, on purpose:**
`PLATFORM_BOOTSTRAP_REQUIRED: expected exactly 1 platform row, found 0. Run the
insert from this file's header step 3, then re-apply.` Because `db push` runs each
migration in its own transaction, nothing partial landed — no `platform` table,
`create_organization()` still defined, `profiles.org_id` still `not null`. The
proprietor's account does not exist yet, so the owner row cannot be bootstrapped.

Practical consequence already in force: a self-signup now creates a profile with no
membership, so it reads 0 rows — R-22 moves from Open to **Mitigated**. What is
still open is that sign-up itself is enabled at GoTrue, `handle_new_user()` still
stamps `org_id`, and none of ADR-0005's owner-only grants are in the database.

Two CLI behaviours worth knowing, both discovered here: this version defaults
`db push` and `migration list` to the **local** stack unless `--remote` is passed
(the first attempt today connected to `127.0.0.1:54322` and changed nothing), and
`db query` demands `--read-only` or `--yes`. That flag matters: running a migration
file through `db query` executes statement-by-statement without a wrapping
transaction, which would half-apply `0011` — stop before the assertion and leave the
nullable column and rewritten trigger in place.

---

## 2026-11-03 — ADR-0005: one platform owner, invitation-only provisioning (`0011` drafted)

Decisions taken: the owner is a **new dedicated account** (not a handover of
`michaelnnamdi62@gmail.com`, which stays a `doctor` member), the platform is
**single-organisation**, the service-key **Edge Function is deferred**, and a
**break-glass admin is retained**.

### Why this was needed
Two doors were open by accident rather than decision: `0001:15` declares
`profiles.org_id not null`, so `handle_new_user()` must attach every signup to the
first clinic (`0001:204`), and `0010`'s `create_organization()` would let any
verified account mint a new org. Verification gated the *role*, never the
*tenancy*. ADR-0004's open question 4 is now answered, and ADR-0004 decision 1 is
marked partly superseded.

### Added
- `docs/adr/0005-invite-only-provisioning.md`.
- `supabase/migrations/0011_platform_owner_invite_only.sql` (20 statements,
  `pglast` clean, **not applied**, requires `0010`):
  `public.platform` single-row owner registry with a `break_glass_user_id` that
  cannot equal the owner; `is_platform_owner()` / `is_break_glass_admin()` /
  `platform_can_manage()`, each requiring `verified and disabled_at is null`;
  `org_id` made nullable with `handle_new_user()` creating a base account and no
  membership; `create_organization()` dropped; `assign_role()` and
  `invite_member()` refuse to grant the `admin` role to anyone but the owner;
  `transfer_platform_ownership()` requires step-up; `set_break_glass_admin()`
  owner-only; `auth_events` vocabulary extended; a written break-glass recovery
  procedure; and §8, an assertion block that aborts the migration if the `platform`
  row was never bootstrapped.
- Risk register: **R-22** (open self-registration auto-grants tenancy) added and
  folded into the "must not hold real PHI" list.

### Verified by dry-run, then rolled back
`begin; 0010; 0011; …; rollback;` against the live project, twice.

1. Without a `platform` row, `0011` aborts as designed:
   `PLATFORM_BOOTSTRAP_REQUIRED: expected exactly 1 platform row, found 0.` — after
   0010's whole body and 0011 §1–§7 executed, so this is not a syntax-only pass.
2. With a bootstrapped owner and break-glass row, probed as `authenticated` with
   injected claims: `profiles.org_id` nullable; owner `is_platform_owner()` true and
   still reading its 2 patients; ownership transfer at `aal1` → `STEP_UP_REQUIRED`;
   `create_organization('Sneak Clinic')` → function does not exist; break-glass
   `is_admin()` true, `invite_member(email,'nurse')` ok (64-char token) but
   `invite_member(email,'admin')` and `assign_role(user, admin slot)` →
   `ADMIN_GRANT_OWNER_ONLY`.
3. Post-rollback: no `platform`, no `org_memberships`, `org_id` NOT NULL again,
   `profiles` still 6 rows.

### Explicitly not done
Nothing is applied. The cutover order is recorded in `GO-LIVE-RUNBOOK.md`: create
the owner account **while public sign-up still works** → `0010` → `0011` →
bootstrap the `platform` row → disable sign-up in GoTrue → client PR (`/signup`
demo-only, membership-less "awaiting assignment" screen, owner-only Members/Roles).
The client lockdown is deliberately not written yet, so no UI currently claims
invite-only access — and `AGENTS.md` now says explicitly not to describe it as
current behaviour.

---

## 2026-11-03 — Production URL went live, and the seeded demo credentials went with it

`vercel.json` (`npm run build`) is deployed, so `meridian-health-ehr.vercel.app`
now runs the backend-configured build. Verified in a browser: real sign-in, no
`StartupBlocked`, no demo banner, and a bad credential returns GoTrue's own
"Invalid login credentials" — the URL and publishable key are correctly inlined.
The support-contact placeholders are gone from the bundle, so the real contact is
deployed.

### Shared demo credential was live on a public URL
Going production made `0003_seed.sql`'s own warning true: five staff accounts
existed with the password printed in this repo. Confirmed first — all five shared
the hash `$2b$10$eXdWw…`, identical to the committed hash for `DemoPassw0rd!`.

Closed it (`supabase/db/revoke-seeded-accounts.sql`, one transaction, chosen from
three options so the project would not end up admin-less):

- `disabled_at = now()` on `doctor@`, `nurse@`, `lab@`, `reception@www.clinic` —
  revocation, not deletion; rows and history remain.
- `admin@www.clinic` kept as break-glass, password replaced in-database with
  `crypt(gen_random_bytes(24), gen_salt('bf',10))`. The value is generated inside
  the statement, so nobody holds it; reuse requires a Dashboard password reset.
- Five `auth_events` (`access_changed`) and five `audit_log` rows written; all six
  audit rows carry `row_hash`, which is more evidence the 0009 fix covers direct
  inserts too.

Impersonation probes: revoked doctor → `current_org_id()` NULL, `role_allows`
false, 0 patients; the real account → org resolves, 2 patients, order writes
permitted (still subject to step-up). Two things worth recording: `pgcrypto`
must be schema-qualified as `extensions.*` in any new SQL — the same layout that
caused R-20 — and `current_role_keys()` does not exist yet, because `0010` is
still unapplied.

### Also
- Production login no longer offers the demo workspace (`990badb`); `/demo`
  remains reachable by URL and still says the accounts are disabled.
- `.gitignore` keeps the Vercel CLI's `.vercel` entry but drops the blanket
  `.env*` it added, which would have ignored `.env.example` and `.env.demo` —
  both are committed on purpose.
- `GO-LIVE-RUNBOOK.md` gains §5b for this cleanup, and R-14 is reworded: the
  shared-credential half is closed, the MFA-enrolment half is not.

### Still true after all of this
`auth.mfa_factors` is **0** with `require_step_up_for_orders = true`, so order
authoring fails closed for every real session; and nobody has signed into the
deployed app as a real user yet.

---

## 2026-10-26 — Multi-organisation identity design (ADR-0004) + `0010` drafted

Design and SQL for base accounts, organisation ownership, duplicate role
instances and a real invitation lifecycle. Not applied to any database: the
migration was executed end-to-end against the live project inside
`begin; … rollback;` and every probe passed, which is what the evidence below
means.

### Added
- `docs/adr/0004-multi-org-role-model.md` — decisions, ERD, access resolution,
  onboarding, migration plan, impact analysis, edge cases, open questions.
- `supabase/migrations/0010_org_memberships_roles.sql` (83 statements,
  `pglast` clean):
  - `org_memberships`, `org_role_instances`, `role_assignments`,
    `role_permissions`, `org_join_requests`; `organizations.owner_user_id`,
    `org_code`, `status`; `profiles.active_org_id`.
  - `invitations` gains `role_key`, `role_instance_id`, `status`
    (`sent/accepted/declined/expired/revoked`) and is guarded against
    re-resolving a terminal invitation; the unused `role` column is dropped.
  - `role_permissions` seeded **verbatim** from `0008`'s `role_allows()` CASE,
    including its wildcard branches.
  - Helpers rewritten in place — `current_org_id`, `current_role_keys`,
    `is_admin`, `role_allows`, `role_can`, `is_active_member`, `is_org_owner`,
    `is_org_member` — so all 44 RLS policy bodies stay untouched.
  - RPCs: `create_organization`, `switch_active_org`,
    `create_role_instance`, `retire_role_instance`, `assign_role`, `revoke_role`,
    `suspend_membership`, `invite_member`, `accept_invitation`,
    `decline_invitation`, `revoke_invitation`, `expire_invitations`,
    `request_join`, `decide_join_request`, `transfer_ownership`,
    `archive_organization`; `approve_profile`/`verify_profile` rewritten so the
    documented bootstrap path still grants actual org access.
  - Backfill from `profiles.org_id`/`role` into memberships + one slot per
    (org, role, ordinal), plus a `DO` block that raises and aborts the migration
    if any profile, org or role key fails to line up.
  - `profiles.org_id`/`role` kept for one release as a cache written by
    `sync_legacy_profile()`; `0011` will drop them.

### Probe results (rolled back, nothing persisted)
6 memberships / 6 assignments / 6 slots (`Admin-1, Doctor-1, Doctor-2, Lab-1,
Nurse-1, Reception-1`); admin keeps `orders.insert = false`; reception gains no
clinical writes; a doctor creates a second org, sees 0 patients there, switches
back and sees 2 with roles `{doctor}`; `invite_member` returns a 64-char token
whose stored hash differs, and revoke moves `sent → revoked`.

### Defects the probes caught before commit
1. No read path for the org switcher: membership and org reads were scoped to the
   active org. Added `is_org_member()` and widened exactly two policies.
2. `auth_events` still used the `0008` event vocabulary and rejected
   `org_created` / `role_assigned` / `ownership_transferred`. Widened in `0010`.

### Not done
- `0010` is not applied — staging first, and the backfill assertions should run
  there.
- No client changes yet: `useAuth()` still exposes one role, and nav/`canAccess`
  still key off it. ADR-0004's impact table is the work list.
- R-21 (`lab`/`reception` can `SELECT notes`) is preserved, not fixed — that is a
  clinical authorisation decision.

---

## 2026-10-26 — 0007 and 0008 applied to the Supabase project, gate checks green

The migrations that the identity work had been waiting on are now live on project
`zdtaludwhxnjutosrnvi`. This is the first time any SQL in this repo has executed
against a real database, so several "authored, not applied" claims in the docs
were replaced with observed results.

### How it was applied
- `npx supabase@2.122.0` with the user's browser login (the automatic login flow
  cannot run in this non-TTY shell). No Docker, no `pg_dump`, no password prompt:
  `migration list`, `link`, `db push` and `db query` all worked over the
  Management API.
- `supabase migration list` showed 0001–0006 already recorded remotely, so
  `migration repair` was unnecessary and `db push` applied exactly 0007 → 0008.
- Restore point: `db dump` needs a local `pg_dump`, which isn't installed. What
  exists instead is a pre-push DDL manifest
  (`supabase/db/pre-0007-manifest.txt`, gitignored) plus the fact that the schema
  is reproducible from 0001–0006 in git and the data from `0003_seed.sql`. That is
  a drift check, not a backup — R-15 is still open.

### What the project looks like now
`profiles` has `requested_role`/`disabled_at`; `profiles_self` is gone, replaced
by select-only `profiles_self_read`/`profiles_admin_read`; the 0004 `*_rbac`
policies are replaced by per-action policies across 23 tables; the WWW registry
tables, `invitations` and `auth_events` exist; 12 guard/immutability/hash-chain
triggers are attached; `delete`/`truncate`/`references` are revoked from
`anon`/`authenticated`.

### Gate checks (`set local role authenticated` + injected claims, all rolled back)
| Check | Result |
| --- | --- |
| unverified account → `select count(*) from patients` | 0, `current_org_id()` NULL |
| verified doctor → same query | 2 rows, correct org |
| `update profiles set role='admin' where id=auth.uid()` | denied `42501` |
| order insert at `aal1` | denied `42501` |
| order insert at `aal2` + 5-second-old `totp` `amr` | inserted |
| doctor with `disabled_at = now()` | 0 rows, `current_org_id()` NULL |

Rollback verified clean: probe order absent, `disabled_at` NULL, `audit_log`
still empty.

### What this does NOT prove
The `aal2` row used JWT claims injected by the postgres role. GoTrue MFA has not
been confirmed enabled in the Dashboard, `auth.mfa_factors` has **0 rows**, and
the Supabase adapter has still never run in a browser. So the SQL gate is proven
and the end-to-end step-up path is not — and with
`require_step_up_for_orders = true` plus no enrolled factor, real sessions
cannot author orders right now. One existing account
(`michaelnnamdi62@gmail.com`, `doctor`, `verified=false`) is now correctly
pending and needs `approve_profile`.

### Defect found by the next step (R-20)
Dry-running `approve_profile` on that account — inside a transaction, rolled back,
nothing written — failed before it could:

```
ERROR: 42883: function digest(text, unknown) does not exist
QUERY: new.row_hash := encode(digest(v_payload, 'sha256'), 'hex')
CONTEXT: PL/pgSQL function chain_audit_hash() line 18 at assignment
```

`pg_extension` puts pgcrypto in the `extensions` schema on this project, while
every function in 0007/0008 pins `set search_path = public`, so `digest()` and
`gen_random_bytes()` don't resolve. Because `chain_audit_hash()` is the BEFORE
trigger on all `audit_log` inserts, the blast radius is every audit write:
`append_audit()` (which `src/data/api.ts` calls for each audited action in backend
mode), `approve_profile`, `set_profile_access`, `set_profile_role`,
`update_my_profile`, `create_invitation`/`accept_invitation`, and the audit
triggers on demographics and org settings.

### 0009 applied and the approval completed
`0009_crypto_search_path_fix.sql` widens those three functions to
`public, extensions` without touching their bodies. Applied, and `proconfig`
confirms all three. The longer-term shape is the built-in `sha256()` (PG 17.6
here) with no pgcrypto in the hash chain at all — deliberately kept out of an
emergency fix.

Then, as the seeded admin session (`set local role authenticated` with the admin's
claims), `approve_profile('0cf4097a-…','doctor')` committed: `michaelnnamdi62@gmail.com`
is now `doctor verified=true disabled=null`, with one `auth_events` row
(`profile_approved`) and one `audit_log` row (`approve profile`, actor = the admin,
`row_hash` computed, `prev_hash` NULL as the chain's first link). Re-reading the
same transaction as the approved user returns `current_org_id()` = the org and
**2 patients**, so the pending→approved transition works end to end in SQL.
Two notes: the rolled-back attempts consumed `auth_events` ids 1–2 so the
committed row is id 3 (a rollback never reuses a `nextval`), and because the
approval ran under injected claims, a real approval should come from a real admin
session once the app can sign in — otherwise the trail records whoever the claims
name.

R-06 is back to **Partially closed** and R-20 is **Closed**; the six green probes
above were unaffected because none of them wrote audit.

### Docs corrected
`AGENTS.md` (migration status, local-environment note about the CLI working),
`docs/risk-register.md` (R-05 closed, R-17/R-18/R-19 closed with observed
evidence, R-04/R-06/R-08/R-14 reworded, new apply evidence section, "What the app
still must not do" rewritten to name the blockers that remain),
`docs/adr/0003-identity-architecture.md` status + consequences,
`supabase/README.md` checklist split into verified-versus-open, and both
migration headers. Procedure recorded in `supabase/GO-LIVE-RUNBOOK.md`.

---

## 2026-10-26 — Deploy config switched to the production (cloud) build

`vercel.json` now runs `npm run build` instead of `npm run build:demo`. The
deployed URL is therefore a production-mode artifact: real Supabase auth and
data, or `StartupBlocked` if the backend env is missing. The demo artifact is
still produced by `npm run build:demo` (local previews, `.env.demo`), but it is
no longer what a push deploys.

### Required before the next deploy
- Vercel project env (build-time, Vite inlines them): `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` (**anon only**), `VITE_SUPPORT_EMAIL`,
  `VITE_SUPPORT_PHONE`. Do **not** set `VITE_APP_MODE=demo` in Vercel.
- Apply `0007` then `0008` to the Supabase project and run the assertion block
  at the foot of `0008`. Until `0008` is applied, an account created against the
  cloud project is not actually gated: `current_org_id()` ignores `verified`
  (R-18) and signup metadata still chooses the role (R-17). `0008` is authored,
  not executed — no Postgres/Supabase CLI in this environment.
- Enable email confirmation and TOTP in Dashboard → Auth. TOTP **enrolment** has
  no UI yet (only challenge/step-up), so enrol the first factor out-of-band.
- First admin bootstrap after `0008`: direct SQL update in the migration header
  (no verified admin exists yet); approval of later accounts is
  `select approve_profile('<user-id>', '<role>')`.

### Behaviour change
- A production deploy without backend env now renders the fail-closed
  `StartupBlocked` screen instead of the fake-data demo. That is the intended
  gate, but it means the config change must land **after** the Vercel env is in
  place, not before.
- Demo sign-in, the demo role picker and browser-local signup no longer exist on
  the deployed URL once this build ships.

### Runbook
- `supabase/GO-LIVE-RUNBOOK.md` is the ordered procedure for the remaining
  gates: applying `0007`/`0008` (including the `supabase migration repair` step
  that keeps `db push` from re-applying `0001`), GoTrue settings, first-admin
  bootstrap, out-of-band TOTP enrolment, the four RLS checks that decide whether
  the apply passed, and the Vercel env order. `supabase/README.md` now points at
  it from the cloud-setup section.

### Found while verifying the production deploy (2026-10-30)
After `vercel.json` shipped production mode, the live login screen still rendered
the "or explore with sample data / Enter Demo Workspace" block — that divider and
button were never gated on `DEMO_MODE`, so a clinical URL was advertising a fake
login path. `src/pages/Login.tsx` now wraps both in `DEMO_MODE`. Verified both
sides: the deployed build returns GoTrue's own "Invalid login credentials" (so the
URL and anon key are inlined and the backend is really reached), and the rebuilt
demo artifact still shows the demo entry. `/demo` itself was already honest — it
disables the accounts when a backend is configured.

---

## 2026-10-26 — IdentityAdapter + identity state machine (client seam)

The login architecture decided in ADR-0003 is now implemented on the client.
`useAuth()` keeps its shape for the clinical pages; everything that decides *who
the user is* moved behind an adapter, and the boolean `isAuthenticated` was
replaced by an explicit state machine.

### Added
- `src/identity/state.ts` — `anonymous | password_ok | unverified | active |
  step_up_required | expired`, with `identityReducer`, `isSignedIn()` and
  `isPending()`. `locked` is deliberately absent: `CodeGate` is a per-screen view
  lock, not a session state (ADR-0002/0003).
- `src/identity/adapter.ts` — the seam: `AdapterOutcome` (`anonymous | mfa |
  active | unverified | expired | error`) and the `IdentityAdapter` interface
  (`restore`, `subscribe?`, `signIn`, `signInAs`, `verifyMfa`, `stepUp`,
  `signup`, `signOut`, `stepUpReason`).
- `src/identity/demo-adapter.ts` — the localStorage provider moved out of
  `src/auth-demo.tsx`, unchanged in behaviour: 5-session cap, 12-hour retention,
  8-hour step-up window, instant role grant on signup. Demo step-up refreshes the
  timestamp without checking a credential and the screen says so.
- `src/identity/supabase-adapter.ts` — GoTrue + `profiles`.
  `evaluate()` signs out a missing, disabled or unverified profile *before*
  reporting `unverified`, so an unapproved account never holds a token. AAL
  `nextLevel='aal2'` with `currentLevel='aal1'` becomes `password_ok`;
  `verifyMfa()` challenges the enrolled TOTP factor; `stepUpReason()` requires a
  TOTP/WebAuthn `amr` entry younger than 8 hours and fails closed when `amr` is
  string-only or the AAL query errors. `signup()` drops any session GoTrue
  creates and returns `unverified`.
- `src/pages/LoginMfa.tsx` (`/login/mfa`) — six-digit TOTP, cancel signs out,
  any non-`password_ok` state redirects.
- `src/pages/LoginStepUp.tsx` (`/login/step-up`) — password + TOTP in backend
  mode; in demo mode a single Continue plus copy stating no credential is
  checked. Re-asks `stepUpReason()` on mount so a refresh cannot strand the user.
- `src/pages/PendingApproval.tsx` (`/login/pending`) — shows the adapter's reason
  and the pending email; "Back to sign in" signs out.
- `src/identity/state.test.ts` (7) and `src/identity/demo-adapter.test.ts` (9).

### Changed
- `src/auth.tsx` rewritten around `useReducer`; exposes `ready`, `mode`,
  `status`, `currentUser`, `pendingEmail`, `reason`, `login`, `loginWithEmail`,
  `verifyMfa`, `stepUp`, `checkStepUp`, `signup`, `logout`. `RequireAuth` routes
  `password_ok` → `/login/mfa`, `unverified` → `/login/pending`, `expired` →
  `/login` with the reason in router state.
- `RouteAuthenticationGate` no longer no-ops in backend mode: on `/orders` it
  calls `stepUpReason()` and redirects to `/login/step-up`. The check is keyed to
  the history entry so clinical content is not painted before the result.
- The `SIGNED_OUT` subscription only dispatches `signed_out` while the state is
  `active` or `step_up_required`; otherwise signing out an unverified profile
  would replace the pending screen.
- `src/users.ts` gains `markAccountVerified()` so demo signup keeps its
  instant-access behaviour; `Signup.tsx`, `Login.tsx` and `DemoPicker.tsx` now
  consume `{ error, next }` results and await the async role sign-in.
- Deleted `src/auth-demo.tsx` and `src/auth-supabase.tsx` (superseded; no imports
  remained).

### Verified
- 64/64 Vitest across 9 files, `tsc --noEmit`, CI-equivalent ESLint, and both
  `npm run build` / `npm run build:demo` pass.
- Built demo artifact walked in a browser: demo picker → dashboard, `/orders`
  gate redirect, aged session → step-up → orders, direct visits to
  `/login/mfa` and `/login/pending` redirecting as designed, signup → sign-in,
  wrong password, reception role denial, no console errors.

### Not done
- No TOTP **enrolment** UI; factors must be enrolled out-of-band. No admin UI for
  `approve_profile` or invitations (SQL only).
- The Supabase adapter has not been run against a live project — only demo mode
  has browser evidence. `0008` was unapplied when this was written; it was
  applied later the same day (see the apply entry above), and the adapter is
  still the part with no browser evidence.

---

## 2026-10-26 — Identity hardening migration (0008) + identity ADR

Decisions taken for the login architecture prototype: stay on Supabase GoTrue,
TOTP as the first second factor, and keep the doctor code as a view lock only.
The decision record is `docs/adr/0003-identity-architecture.md`, including the
replacement state machine (`anonymous | password_ok | unverified | active |
step_up_required | expired`) and the `IdentityAdapter` seam that keeps
`useAuth()` stable while the mechanism changes.

### The three defects it closes
- **Self-service admin escalation.** Signup chose its own role via
  `raw_user_meta_data` (`0001:211`), and `profiles_self` was `for all using (id =
  auth.uid())` (`0001:256`) — a user could update their own row to `role='admin'`
  or another `org_id`. `0008` records the requested role separately, starts
  accounts as `reception` + unverified, replaces the policy with select-only, and
  routes role changes through audited admin RPCs. A trigger blocks org moves and
  non-admin changes to role/verification/email as defense-in-depth.
- **`verified` was UI-only.** `profileToUser()` hid unverified users, but
  `current_org_id()`/`is_admin()` ignored the column, so RLS still served them
  data. Both helpers (and `role_allows`) now require `verified and disabled_at is
  null`, which also makes revocation effective on the next query instead of the
  next token refresh.
- **No server-side step-up.** `RouteAuthenticationGate` no-ops in backend mode
  (`auth.tsx:135`). `0008` gates order authoring and medication administration on
  GoTrue AAL2 plus a recent TOTP `amr` timestamp (`has_recent_mfa()`), with an
  org-level switch that defaults on and can only be downgraded with step-up.

### Added
- `supabase/migrations/0008_identity_hardening.sql`: admin-chosen role approval,
  single-use email-bound invitations, append-only `auth_events`, profile write
  lockdown, server-side step-up, org-security-setting guards, and a manual
  RLS-matrix assertion block. Marked **authored, not applied**; requires `0007`.
- `docs/adr/0003-identity-architecture.md`.
- `src/auth-supabase.tsx` now reads `profiles.disabled_at` and refuses to project
  a revoked profile; `loginWithEmail` distinguishes "pending verification" from
  "access revoked" instead of silently bouncing. `src/pages/Signup.tsx` labels
  the field "Requested role" and, outside demo mode, says an administrator
  approves it before sign-in. The demo copy is unchanged because the demo
  provider really does grant the role immediately. (That provider has since moved
  to `src/identity/supabase-adapter.ts`.)

### Verified
- 48/48 Vitest, `tsc --noEmit`, CI-equivalent ESLint, and both
  `npm run build` / `npm run build:demo` pass. The built demo artifact was loaded
  in a browser: `/signup` shows "Requested role" with the demo helper, `/login`
  still offers the demo workspace, and no backend-only "pending approval" copy
  leaks into demo mode.

### Not done
- Client-side state machine, `/login/mfa`, `/login/step-up` and `/login/pending`
  — implemented in the entry above (2026-10-26, IdentityAdapter). That section
  supersedes this one.
- `0008` has not been executed against any database (no Postgres/Supabase CLI in
  this environment). It parsed with `pglast` (82 statements, no syntax errors),
  but PL/pgSQL bodies are not validated by a parser; staging apply and the
  assertion block are the next gate.

---

## 2026-10-20 — Live demo deployment broke; two defects found and fixed

The Vercel site started rendering "Application not started" after `f94e65f` landed.
That screen is correct behaviour for the artifact Vercel was building, and behind it
was a second, genuine bug.

### 1. `demoFallback()` gated on the wrong thing (R-16)
It called `requireBackend(context)` whenever no backend was configured — but a
**demo** build has no backend either, so all eight loaders in `src/data/api.ts`
rejected in the demo artifact. The dashboard showed `[loadPatients] No backend
configured…` and zeroed KPIs. Fixed by keying on the mode:
`if (isSupabaseConfigured) return false; if (DEMO_DATA_ALLOWED) return true; requireBackend(…)`.
`src/data/api.test.ts` is new and asserts the loaders resolve to the fixture —
45/45 tests passed before this fix because nothing exercised `api.ts`; now 48/48.

### 2. The deployment had no declared mode
No `vercel.json` existed, so Vercel ran the default `npm run build` → production →
correct refusal. `vercel.json` now pins `buildCommand: npm run build:demo`, with the
go-live instruction recorded next to it in root `AGENTS.md`.

### 3. Claims that survived the first honest-copy pass
The Login marketing panel is `hidden lg:flex`, so it was invisible to the earlier
narrow-viewport check and kept: "trusted by 12,000+ providers", "HIPAA-compliant
access", "Real-time vitals", "Sign in securely", "All access logged & audited"
(Login + Signup), "Share record securely" (ShareActions), and Settings' "logged in
accordance with HIPAA" over four fabricated numbers ("Session IP 10.42.18.6",
"Records viewed (24h) 47"). All replaced with mode-aware, mechanism-backed copy;
Settings' Activity Log now counts real `listAudit()` entries, and 2FA / biometric /
trusted-devices show `Not in this build` instead of inert toggles.

Verified in a browser against the built `dist/index.html`: demo mode boots, banner
renders, dashboard KPIs populate (4 clients, 8 appointments), Messages renders,
Orders still gates on the doctor code, Settings shows real audit counts, and no
unbacked claim string appears in the DOM. Production mode still refuses to boot —
that is the behaviour the live site exhibited today.

---

## 2026-10-09 — Production transition, Phase 0/1: fail closed, honest claims, server-side registry

Acting on the production-readiness plan. Everything here is code/config/SQL in this
repo; the phases that need cloud accounts, vendors and clinical sign-off are tracked
in `docs/risk-register.md` and are **not** done.

### 1. The build can no longer fake being a clinic (R-01/R-02)
`isSupabaseConfigured ? backend : mockData` meant a production bundle built without
env vars served 12 invented patients — and logged in through the no-credential demo
provider. Now:
- **`src/env.ts`** resolves `VITE_APP_MODE` (`demo` | `production`): explicit value
  wins, else `vite dev` → demo, `vite build` → production. Unset in a build is the
  fail-closed default; an unrecognized value (`staging`, `DEMO`) does not grant
  demo.
- **`src/main.tsx`** renders `src/components/StartupBlocked.tsx` and never mounts
  the clinical UI when `runtimeProblems()` is non-empty.
- **`src/data/api.ts`** routes all 8 fake-data branches through `demoFallback()`,
  which calls `requireBackend(context)` and throws in production mode. Two
  independent layers: the app won't boot, and a reached call still refuses.
- **`src/config.ts`**: `DEMO_MODE` is derived from the mode, no longer a hand-edited
  literal. `SUPPORT_EMAIL`/`SUPPORT_PHONE` read env (placeholders remain until the
  foundation supplies real details).
- **Breaking for habits**: `npm run build` is production mode. The demo artifact is
  `npm run build:demo` (`--mode demo` + committed `.env.demo`, which `.gitignore` now
  un-ignores deliberately). CI builds both.
- `.env.example` restored (it had been deleted at `a403fe3` while `supabase.ts` still
  told operators to read it), documenting that `VITE_` values ship in the bundle.

### 2. False security claims removed (R-03)
The UI asserted controls that do not exist. Login said **"SOC 2 Type II · HITRUST
Certified · 256-bit encryption"**; Messages said **"encrypted end-to-end and audited
per HIPAA policy"** (in three places); the sidebar said **"HIPAA Secure Session ·
Encrypted"**; `CodeGate` called the screens **"encrypted"**. All replaced with
accurate copy (login is mode-aware: demo says "sample records only"). A doctor code
in `localStorage` gates a *view*; it never protected the *data* — see
`docs/adr/0002-codegate-is-not-encryption.md`.

### 3. CDS was judging the wrong chart (R-11, patient-safety fix)
`runCDS(patientId, draft)` looked the patient up in `src/data/mockData`, so with a
real backend configured, allergy/interaction findings were computed from a hardcoded
demo patient rather than the loaded chart. `src/utils/cds.ts` now takes
`CdsPatientContext = Pick<Patient,"allergies"|"medications"|"labs">` from the caller;
`Orders.tsx` passes the loaded `patient` (memo deps `[cart, patient]`, so a
background refresh re-evaluates). `src/utils/cds.test.ts` updated; the
unknown-patient case is now "caller has no loaded patient → no findings".

### 4. Record export is a disclosure, so it behaves like one (R-07)
`src/pages/Patients.tsx` built print sheets with `document.write` over an
interpolated HTML string — PHI (complaints, names, allergies) was parsed as markup in
a second window — and neither print nor email left a trace. New
**`src/utils/recordExport.ts`** (+ `src/utils/dom.ts`):
- DOM nodes with `textContent` only; `style` values are static literals.
- Provenance header (generated-at, source) plus a **"DEMO DATA — NOT A REAL PATIENT
  RECORD"** watermark while in demo mode, so a stray sheet can't pass as clinical.
- Both paths `appendAudit("export", …)`; `src/utils/audit.ts` action union gains
  `export` and `read`.
- Email requires an explicit authorization tick ("recipient is authorized to receive
  this record") before the draft opens, and the UI states the audit consequence.
- Blocked popups now report back instead of printing nothing silently.
Kept as-is deliberately: the record still enters the `mailto:` body — the clinic's
requested workflow — because email is the only transfer channel that exists today.
Phase 3 replaces it with the expiring share link.

### 5. Identity display (R-14 partial)
`Sidebar.tsx` fell back to the mock `currentUser` (Dr. Sarah Chen) and called
`useAuth()` three times inside JSX. It now renders the signed-in user only, with an
honest "Not signed in" state, and no longer imports the demo record set.

### 6. Server-side registry + access hardening (R-04/05/06/08)
New **`supabase/migrations/0007_www_registry_and_access_hardening.sql`** — 96
statements, syntax-verified with libpg_query, **not applied** (no Postgres/Docker/
supabase CLI in this environment):
- `www_clients` (normalized `client_key` generated column), `www_client_visits`
  (typed vital columns with range CHECKs matching the UI, `biography` snapshot jsonb,
  `supersedes_id` as the correction path), `www_client_demographics`,
  `medical_reviews`, `order_administrations` (event rows, never updated).
- `register_www_client()` allocates 001-999 from a **row-locked per-org counter**
  (`SELECT … FOR UPDATE`) instead of a client-side max+1 scan; exhaustion is a hard
  error. `record_client_visit()` / `record_medical_review()` keep the invariants in
  one transaction, so a saved review cannot exist without landing on the register.
- `forbid_mutation()` triggers make the registry, reviews, administrations and
  `audit_log` append-only; `forbid_order_content_rewrite()` stops a signed order's
  clinical content changing under the signature while status/administration move.
- `role_allows(entity, action)` replaces 0004's `role_can()` (which ignored the
  action and used `for all` policies, so any org member could update/delete PHI):
  per-action select/insert/update policies, nurses cannot author orders, lab cannot
  read notes, reception cannot read labs, **no role has DELETE**, `revoke delete,
  truncate, references` from `anon`/`authenticated`.
- Audit rows hash the previous row (`prev_hash`/`row_hash`, SHA-256 under an advisory
  lock) so editing history breaks the chain.
`usage on schema public` stays with `anon` on purpose — anonymous share links redeem
through the 0002 `security definer` RPC.

### 7. CI + boundary (R-10)
`.github/workflows/ci.yml` gains: a committed-`.env`/data-dump guard, a reporting
`npm audit --audit-level=high` step, and a `npm run build:demo` step alongside the
production build. `eslint.config.js` gains a `no-restricted-imports` block so nothing
in `src/utils/**` can import `data/mockData` again. `npm audit fix` cleared 3
advisories; **6 remain (2 critical) behind a vitest 3→5 major** — a dependency
decision for the owner, not something to silently upgrade under a working clinical
repo.

### Verification (2026-10-09)
- `npx vitest run` → **45 passed / 6 files** (new `src/env.test.ts` covers the mode
  matrix and the fail-closed branch).
- `npx eslint . --max-warnings=0 --rule react-refresh:off` → **exit 0** (same command
  CI runs).
- `npx tsc --noEmit -p .` → **exit 0**; `npm run build` and `npm run build:demo` →
  **both exit 0**, 740 kB single file / 207 kB gzip.
- `0007_*.sql` → parsed clean by `pglast` (real Postgres grammar). PL/pgSQL bodies are
  not parser-checked; apply on staging and run the RLS matrix notes at the file end.
- Migration 0007 is unexecuted, and no client code writes to the new tables yet — the
  app's registry path is still `wwwRecords.ts` in demo mode. That is the Phase 2
  wiring task, not a completed item.

### Still blocked on inputs outside the repo
Foundation logo asset; real `SUPPORT_EMAIL`/`SUPPORT_PHONE`; Supabase project +
KMS + backup/DR configuration; BAA/DPA with vendors; MFA enablement; clinician
sign-off of the CDS ruleset; NDPA DPIA. Until those and R-04/05/06/08/13/14 close,
**this build must not hold real patient records** — see `docs/risk-register.md`.

---

## 2026-09-28 — Refinement pass: per-page encryption, demographics record, review→Clients, appointments

Second client-feedback list (17 items) received 2026-09-28.

### Encryption was the reported bug — root cause and fix
"The lab results page is not encrypted": a single global unlock flag meant opening
Orders also opened Lab Results and Medical History.
1. **`src/auth-doctor.tsx`** — unlocks are now **per page** (`isUnlocked(page)`,
   `unlock(code, page)`, `setCode(code, page)`, `lock(page)`) and **bound to the
   signed-in session**: `www-page-unlocks` stores `{ sessionId, pages[] }` and is
   ignored when `sessionId` differs, so a doctor's unlock is not inherited by the
   next user on the same workstation. Lockout (5 attempts / 15 min) unchanged.
2. **`src/components/ui/CodeGate.tsx`** — takes `pageKey` + display `page`, and
   **fails closed for non-doctors**: a nurse/admin/lab who reaches Lab Results or
   Medical History gets "Doctor access only" instead of a field where they could
   provision the code themselves on a fresh profile.
3. Gates: Orders `pageKey="orders"`, Lab Results `"labs"`, Medical History `"history"`.
   Verified in the browser: unlocking `labs` leaves `history` and `orders` gated;
   a new session is prompted again; wrong code decrements attempts (4 left) and
   the correct code opens.

### Nurse access to orders (was: unreadable behind the doctor code)
`ROLE_ROUTES.nurse` gains `/orders`; **`Orders.tsx`** renders `OrdersInner readOnly`
for any non-doctor without a code prompt — New Order builder and Sign & Submit are
removed, Order History + the Administered/recipient workflow stay usable (nurses
record administration). Header states "Review signed orders and record
administration."

### Dashboard / registry
- Title **"Wellness with Writingale"** (EMR Platform moved to the sidebar), subtitle
  "Good <morning|afternoon|evening>, Doctor".
- **Height (cm)** added to Medical Review vitals and to registry vitals
  (`WwwVisitEntry.vitals.heightCm`), shown in the record sheet and print/mail export.
- **"Recent Medical Reviews" card removed** for privacy; a saved review now goes
  straight to (a) the Medical History timeline and (b) the Clients registry via
  `registerReviewAsVisit()` in `wwwRecords.ts` — it reuses the client's existing WWW
  number, carries `diagnosis`, and pulls biography from the demographics record.
  `ageBand`/`status` widened to allow `""` (a review doesn't record them; the table
  shows "—" and a "Review" badge).
- **Appointments**: the removed Schedule page's job moved to a Dashboard slot
  (`src/utils/appointments.ts`, `www-appointments`) with book/cancel; bookings feed
  the "WWW Scheduled Appointments" KPI.
- Seed data bug: Grace Etim's second visit had been seeded with its own number
  (005), so one client appeared twice; second visit now shares 002 (5 entries →
  4 clients), and seed ids include the visit day so they stay unique.

### Demographics: where it saves and whether it's editable
New **`src/utils/demographics.ts`** — records keyed by client name in
`www-demographics`; the Dashboard slot autosaves 800ms after typing and
**re-typing a known client name loads the stored record, so it is editable**
(upsert). Added fields: address, next of kin + phone, mother's name + phone,
father's name + phone; `ageBandFromDob()` derives the registry age band from the
saved date of birth. Saved biography is copied into new visit entries and shown
in the expanded client record.

### Other
- **MRN order**: `loadPatients` now sorts by MRN ascending (mock and Supabase
  paths), fixing unordered numbers in the Orders selector and Lab Results picker.
- **Support contact** on every screen: footer in `AppLayout` using
  `SUPPORT_EMAIL` / `SUPPORT_PHONE` in `src/config.ts` — **placeholders** pending
  the real details; the foundation logo file is also still pending (`WwwLogo`
  remains a placeholder emblem).

Verified: `vitest` 39/39 · `tsc --noEmit` clean · `eslint --max-warnings=0` on all
changed files (auth-doctor keeps its 2 pre-existing react-refresh warnings) ·
`vite build` OK · flows re-checked live in the browser (branding, demographics
persist, review→Clients+History, per-page gates, nurse read-only, MRN order).

---

## 2026-09-28 — WWW spec pass: registry, platform branding, encrypted pages, add-result entry

Client-facing spec received 2026-09-28 (dashboard naming, WWW clients registry,
page encryption, message logins). What changed and what already existed:

### New
1. **`src/utils/wwwRecords.ts`** — WWW Clients registry: append-only, immutable
   visit entries in localStorage (`www-client-entries`), auto-assigned
   zero-padded numbers 001–999 (`nextWwwNumber`, `wwwNumberForClient`), first-run
   demo seed, `clientRecordText` for export. Unit-tested in `wwwRecords.test.ts`
   (+7 tests, 39 total green).
2. **`src/pages/Patients.tsx` rewritten** — columns WWW #, Client, Age band
   (6 fixed bands from `WWW_AGE_BANDS`), Facility, Status (Admitted / Not
   admitted), Complaints, Allergies (subjective free-text), Vitals + Weight.
   Tap name → full record, every visit newest-first; "New visit entry" per
   client; entries locked after save; Print (pop-out sheet) and Email (mailto
   with encoded record) per visit. Nav labels: sidebar "WWW Clients", mobile "WWW".
3. **`src/components/ui/CodeGate.tsx`** — doctor-code gate extracted from Orders
   (was private there) and now also guards **Lab Results** and **Medical History**
   (spec: "encrypt this page"). One code, one session unlock per browser.
4. **Lab Results add-entry** — "Add Result" modal → `src/utils/labEntries.ts`
   (append-only `www-lab-results`), merged into the table with mock/supabase rows.
5. **Medical Reviews register to History** — `src/utils/medicalReviews.ts` shared
   store; Dashboard reviews appear on the Medical History timeline as
   "Medical Review" events (with vitals summary). Reviews also show the matched
   client's active orders inline (spec §1).
6. **Dashboard header** — "Wellness with Writingale EMR Platform" with logo mark
   (`src/components/ui/WwwLogo.tsx` — placeholder emblem until the foundation
   supplies its logo file); greeting no longer names a doctor; 4th KPI card is
   now "WWW Priority Clients" (Critical+Serious acuity) instead of Critical Alerts.

### Already satisfied by existing code (unchanged)
- Orders doctor-code encryption, Order History side tab with Signed-by /
  Administered / recipient name; Schedule page already removed; 5-account user
  directory (doctor/nurse/reception/admin/lab) + multi-account signup.

Verified: `vitest` 39/39, `tsc --noEmit` clean, `eslint --max-warnings=0` on all
changed files, `vite build` OK.

---

## 2026-09-28 — Error propagation in the Supabase data layer (audit P0-2)

The audit's top open finding: every read in `src/data/api.ts` dropped the Supabase
`error`, so a failed query resolved to `[]` and pages rendered a clinically dangerous
"no records" state. Now:

1. **`api.ts`** — added `ensure(error, what)`; `fetchChildRows` (names the failing
   table), `loadPatients`, `loadPatient`, `loadMessages`, `loadOrders`, `saveOrder`,
   `loadAlerts` and `loadAppointments` all reject on error. `useAsync` already exposed
   `error`; it was simply ignored by every consumer.
2. **`src/components/ui/ErrorNote.tsx`** — new shared rose banner (`role="alert"`,
   `data-testid`) matching the existing inline error style.
3. **Surfacing** — `Patients`, `LabResults`, `MedicalHistory`, `Messages`, `Dashboard`
   (per-source banner), `Orders` (load-failure state replaces the silent `return null`;
   `saveOrder` is awaited after the optimistic commit and failure shows), and
   `PatientDetail` (fetch error is now distinguishable from "Patient not found").
4. **`Topbar`** — alerts failure marks the bell with a red dot and an `ErrorNote` in
   the dropdown; the search list keeps its silent-empty behavior with a `ponytail:`
   comment (pages already surface the same `loadPatients` failure).

Verified: `vitest` 32/32, `tsc --noEmit`, `eslint --max-warnings=0` on changed files,
`vite build` (708 kB single file). Not yet done: audit P0-3 (zero tests on `api.ts`).

---

## 2026-09-07 — Motion polish pass (8 animation plans executed)

Full improve-animations audit + execution. All motion remains GPU-only
(transform/opacity/color), durations within budget, and reduced motion now
honored. Plans + execution notes live in `plans/README.md`.

### `src/index.css`
1. **Reduced-motion block** (HIGH): under `prefers-reduced-motion: reduce`,
   `.animate-fade-in` becomes opacity-only (`fade-in-soft`), all transitions
   snap (`transition-duration: 0.01ms`), while opacity/color transitions stay
   eased. Movement is dropped, feedback is not.
2. **Route fade 0.35s → 0.2s** — the app's most frequent motion was over the
   300ms UI budget.
3. **Dead `pulse-ring` keyframes deleted** — zero usages in `src/`.
4. **`--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` token added** for the
   mobile drawer.
5. **Hover gating**: `@custom-variant hover` restricted to
   `@media (hover: hover)` — kills sticky hover on touch. Gotcha: the one-line
   custom-variant form makes lightningcss emit malformed CSS warnings in the
   build; the `@slot` block form is required.

### Components
- **Modal** (`src/components/ui/Modal.tsx`): fast 150ms exit fade (opacity +
  2% scale) behind a `closing` state with a ref guard (Escape-spam safe) and
  `useCallback(requestClose)`; all close paths (X, backdrop, Escape) routed
  through it. Entry stays the 200ms `animate-fade-in` — deliberate open, snappy
  close.
- **ProgressRing** (`src/components/charts/Charts.tsx`): the stroke-dashoffset
  "draw-in" transition never fired (offset was final on first render). Now
  starts from an empty ring and settles on the next frame over 600ms with
  `cubic-bezier(0.23, 1, 0.32, 1)`; reduced motion renders final value
  immediately.
- **Sidebar drawer**: panel `duration-300` + `--ease-drawer`; backdrop
  `duration-200 ease-out` — iOS-like sheet feel instead of the Tailwind
  default ease-in-out.
- **DemoPicker** cards: `transition-all` → `transition-colors` (unbounded →
  color-only, matches the rest of the app).

### Verification
`npm run test` 32/32; `tsc --noEmit` + `npm run build` clean (the earlier
38 CSS warnings were the custom-variant syntax, fixed); eslint on changed
files clean. Reduced-motion and hover-gating confirmed present in `dist/`
output CSS.

---

## 2026-09-07 — Supabase cloud provisioned (project zdtaludwhxnjutosrnvi)

End-to-end go-live wiring against the live project, `DEMO_MODE` still `true`.

### What happened
- `supabase link` + `db push`: all 6 migrations applied to the cloud project.
- `.env` created (gitignored) with `VITE_SUPABASE_URL` + anon key. With env
  present, `AuthProvider` auto-selects `SupabaseAuthProvider` — the demo
  provider remains the fallback when env is absent.
- Full live checklist green: all 5 seed logins, org-scoped `patients` RLS,
  `audit_log` direct insert denied (RPC-only), message compose round-trip
  (insert → readback with sender name embed → cleanup), `redeem_share('bogus')`
  throws `INVALID_SHARE`.

### Two real bugs found & fixed during provisioning
1. **Seed auth rows unusable on hosted GoTrue** — first push died on
   `auth.identities.provider_id` NOT NULL (newer cloud auth schema; older local
   CLI schemas don't have it). After fixing that, login still failed with
   "Database error querying schema" for seeded users while GoTrue-native users
   worked. Bisection (wrong-pw vs no-user error paths, then column diffs vs a
   probe user) isolated it: **`confirmation_token` NULL breaks hosted GoTrue's
   found-user query** — it must be `''`. `0003_seed.sql` now inserts
   `provider_id`, normalizes token columns to `''`, and writes GoTrue-convention
   `raw_app_meta_data`/`raw_user_meta_data` (sub/email). Remote rows fixed
   in place; probe user deleted.
2. **`sendMessage` missing `org_id`** — `messages.org_id` is NOT NULL and the
   RLS `with check` compares it to the sender's org, so the insert must resolve
   `org_id` from the caller's profile first. `src/data/api.ts` does that now
   (and returns structured error strings instead of throwing blind).

### Also
- `supabase/README.md` pitfalls extended with the GoTrue NULL-token and
  provider_id gotchas.
- Verification: `npm run test` 32/32, `tsc --noEmit` green, `npx eslint` on
  changed files clean.

---

## 2026-09-06 — Supabase production-readiness pass

"Make Supabase concrete" work: closed the remaining backend gaps while keeping
`DEMO_MODE = true` and the demo fallback fully intact. `config.ts` flip is the
only remaining step before go-live once the cloud project is validated.

### `supabase/migrations/0006_messages_sent.sql` (new)
`messages` gains `recipient text` + `sent boolean default false` so composed
messages persist. RLS unchanged — `messages_org` already scopes every row.

### `src/data/api.ts`
1. **`sendMessage(msg)`** — inserts into `messages` (`from_profile` from
   `auth.getUser()`, `recipient`, `sent: true`). Returns the error message so
   callers can surface it. Demo mode: no-op (caller keeps in-memory prepend).
2. **`loadMessages`** now maps `sent`/`to` and embeds
   `sender:profiles(full_name)` — previously `from` rendered the raw
   `from_profile` **uuid** in backend mode. Fixed as part of making compose
   real.
3. **`loadPatient(id)`** — queries one patient + child tables scoped by
   `patient_id` instead of load-all-then-filter. Shared `fetchChildRows`
   helper (tags each row with its table name for `assemblePatient` bucketing)
   replaces the duplicated six-table fan-out in `loadPatients`.

### `src/pages/Messages.tsx`
`send()` is async: awaits `sendMessage`, shows a `compose-send-error` alert in
the compose popup on failure, disables Send ("Sending…") while in flight, and
only prepends locally + jumps to Sent after the row persists. Demo mode is
unchanged (instant local send).

### `src/auth-supabase.tsx` — verified gate
`profileToUser` selects `verified` and returns `null` for unverified profiles
(RequireAuth bounces to /login — server-side RLS remains the real guard).
`loginWithEmail` additionally checks the profile after a successful password
sign-in: if `verified=false` it signs out and returns "Account pending
verification…" instead of a silent redirect loop. Production flow: signup →
confirm email → admin runs `verify_profile(uuid)` → sign-in.

### `supabase/migrations/0003_seed.sql`
- Placeholder password hash replaced with a **real bcrypt hash** of the
  documented demo credential `DemoPassw0rd!` (bcryptjs `$2b$` cost 10 — GoTrue
  accepts `$2a$`/`$2b$`). Safe to commit only because it is a documented demo
  credential; rotate before any real deployment.
- Seed staff are set `verified = true` post-insert, otherwise the new gate
  locks every seed account out of a fresh project.

### `supabase/README.md`
Verification checklist: 6 migrations, compose-persists check, verified-gate
flow; pitfall note updated for the real hash.

### Verification
`npm run test` 32/32; targeted `npx eslint` on the three changed TS files
(only the pre-existing `react-refresh` warning, disabled in CI); repo-wide
`tsc --noEmit` + `npm run build` green (single-file dist, 704.55 kB).

---

## 2026-08-31 — Messages: real Compose + popup reading pane

The Messages screen got two senior-level fixes.

### `src/components/ui/Modal.tsx` (new)
A single, accessible popup shell so the app stops hand-rolling overlays.
Handles Escape-to-close, click-outside, body scroll-lock, focus-on-open +
restore, and a lightweight Tab focus-trap. Same visual metrics as the
existing `ShareActions` popup (`bg-slate-900/40 backdrop-blur-sm` overlay,
`rounded-2xl bg-white shadow-xl`, brand-600 actions). `ShareActions` still
uses its own inline copy — candidate to refactor onto this primitive later.

### `src/pages/Messages.tsx`
1. **Compose** — the header "Compose" button now opens a real compose popup
   (To w/ care-team autocomplete, Category, Priority, Subject, Body). Validation
   requires To + Subject + Body; on send it prepends a `sent: true` message and
   jumps to the Sent folder. Reply reuses compose prefilled (`Re:` subject).
2. **Reading as popup** — clicking a message opens it in a centered `Modal`
   instead of the old side-by-side reading pane. Removes the `md:grid-cols-2`
   split that broke the mobile layout; the list now spans its column.

### `src/types.ts`
`Message` gained optional `sent?: boolean` and `to?: string` to model composed
messages and drive the Sent folder honestly (no faked inbox rows).

### `src/pages/AGENTS.md`
Messages line updated: compose is a modal, reading is a popup.

---

## 2026-08-31 — Go-back button on the role-denied page

`src/auth.tsx` — `RequireAuth` rendered the "Not available for your role" block
**outside `AppLayout`**, so a denied user had no sidebar and no way off the page.
Added a "Go back" button (`navigate(-1)`) and a "Go to dashboard" fallback (`/`)
— `data-testid="role-denied-back"` / `role-denied-dashboard`. The dashboard link is
the always-safe path for direct hits / empty history where `back` would no-op.
Imported `useNavigate` + `Link` (react-router-dom) and `Lock` (lucide-react).

---

## 2026-08-31 — Demo role picker moved to its own `/demo` page

The five demo accounts no longer live inline on the login screen. The
"Enter Demo Workspace" button now routes to a dedicated picker.

### `src/pages/DemoPicker.tsx` (new)
Full-page role picker: one card per account with avatar, role badge, a
one-line purpose, and the access list **derived from `ROLE_ROUTES`** so the
copy can never drift from the `canAccess` rule that actually gates nav.
Selecting a card and pressing "Enter workspace" calls the same
`login(userId)` → `startSession(user)` path the inline picker used.

### `src/pages/Login.tsx`
Removed the `USERS` radio list, the `selectedUser` state, and `doDemoLogin`.
The button is now `navigate("/demo", { state: { from } })`, so the
post-login destination survives the extra hop. Email/password sign-in and all
`login-*` testids are unchanged.

### `src/App.tsx`
Added `<Route path="/demo" element={<DemoPicker />} />` — public, outside
`RequireAuth`, alongside `/login` and `/signup`.

### Decisions
- **Pre-selects the first account**, matching the old inline picker, so
  entering the demo is still effectively one click for the common case.
- **Access list is derived, not hardcoded** — a second copy of the permission
  rules would drift.
- **Backend mode shows an amber notice.** `auth-supabase.tsx` returns
  "Use email sign-in in backend mode." for `login()`; surfacing that up front
  avoids a dead-end click. The error still renders if clicked anyway.
- Role colours/blurbs stay in `DemoPicker.tsx` (marked `ponytail:`) — they are
  presentational, not domain data, so `users.ts` is untouched.

---

## 2026-08-27 — Supabase data layer + per-role RLS (mock-data gap closed)

Closed the demo gap: clinical pages now read through one async data layer
(`src/data/api.ts`) that returns the **existing domain types** (page render
code untouched) and swaps mockData → Supabase when `VITE_SUPABASE_*` is set.

- `src/data/api.ts` — `loadPatients/loadPatient/loadMessages/loadOrders/
  loadAlerts/loadAppointments/saveOrder` + `useAsync` hook. Supabase branch
  assembles the nested `Patient` shape from `patients` + child tables; mock
  branch returns `mockData` (zero-backend demo stays seamless).
- Pages converted: Patients, PatientDetail, Orders (read + `saveOrder` on
  sign), Messages, LabResults, MedicalHistory, Dashboard, Topbar. Each keeps
  its exact UI; only the data source became async.
- `supabase/migrations/0004_role_rls.sql` — `role_can(entity, action)` SECURITY
  DEFINER fn; reception = patients+messages only, lab = patients+labs+orders+
  messages, others full. Org boundary (`current_org_id()`) still enforced.
- `supabase/migrations/0005_alerts_appointments.sql` — `alerts`+`appointments`
  tables (referenced by the data layer) + seed alert so the critical banner
  has content. `0004` also added `patients.emergency_contact`/`admit_date`
  columns so the `Patient` shape maps 1:1.
- `audit.ts` `appendAudit` routes to `append_audit` RPC when configured
  (actor captured server-side, can't be spoofed).

Verification: tsc clean · lint 0 errors · vitest 32/32 · `npm run build` ✓.

→ Demo fallback unchanged (no Supabase project needed to run). To go live: set
`.env` `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`, run migrations, flip
`DEMO_MODE=false`. Skipped: real PHI seed, per-account RLS locks, Terraform
(self-host only).

---

## 2026-08-27 — Supabase backend (auth + Postgres + RLS)

Full-stack setup task: real backend for the EHR, dropping into the existing
`useAuth`/`appendAudit` contract so no page changed its auth calls.

### `supabase/migrations/`
- `0001_init.sql`: extensions (pgcrypto, pgjwt); `profiles` 1:1 `auth.users`
  (org tenancy + role); `organizations`; `patients` + clinical children
  (allergies/medications/labs/vitals/history/notes/orders/messages); `audit_log`
  (append-only); `shares` (one-time). FKs, indexes, RLS on every table. Helpers
  `current_org_id()`, `is_admin()`, `handle_new_user` trigger (auto-profile on
  signup), `append_audit` (SECURITY DEFINER).
- `0002_rpc.sql`: `redeem_share(token)` (anon EXECUTE, one-time, minimal PHI
  projection) for `/share/:token`; `verify_profile` (admin).
- `0003_seed.sql`: demo org + 5 staff (doctor/nurse/reception/admin/lab) + 2
  patients. Seed password hash is a placeholder — replace before non-local use.
- `config.toml`: local CLI (email confirmations on, Email OTP on).

### `src/lib/supabase.ts` (new)
Anon client from `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` +
`isSupabaseConfigured` guard + `requireSupabase()`.

### `src/auth.tsx` / `src/auth-demo.tsx` / `src/auth-supabase.tsx`
`auth.tsx` now holds the shared `AuthContext` + `useAuth` + `RequireAuth` +
`RouteAuthenticationGate` and a selector `AuthProvider` that uses Supabase when
env is set, else the demo provider. Demo impl moved to `auth-demo.tsx`;
backend impl in `auth-supabase.tsx` (signInWithPassword / signUp / signOut,
`currentUser` projected from `profiles`). App.tsx unchanged.

### `src/utils/audit.ts`
`appendAudit` routes to `append_audit` RPC when configured (captures real actor
server-side); localStorage fallback for demo.

### `src/vite-env.d.ts` (new)
Typed `VITE_SUPABASE_*` for strict tsc.

### `.env.example` + `.gitignore`
Documented anon keys only; `.env` ignored. Bootstrap: `scripts/bootstrap-supabase.mjs`.

### Verification
lint 0 errors (8 pre-existing react-refresh warnings) · tsc clean · vitest
32/32 · `npm run build` ✓ (688 kB). Full RLS/seed verification checklist in
`supabase/README.md`.

### Skipped (deliberate, documented)
- Real patient data migration from mockData to Supabase (pages still read mock
  data; only auth + audit are backend-backed this pass).
- Per-role RLS granularity (org boundary is the floor; role-scoped policies are
  an extension).
- Terraform: Supabase is managed; `config.toml` + Studio cover IaC. Add TF only
  if self-hosting on a VM/container.

---

## 2026-08-27 — Production-readiness hardening (no backend)

Goal: make the frontend artifact deliverable as a *labeled demo* and impossible
to ship broken. The repo is a client-only single-file SPA (vite-plugin-singlefile)
with mock data and no server; a real backend remains the gating delivery item
(see earlier "Backend migration plan" entry).

### `package.json`
`build` now runs `npm run typecheck && vite build` — the bundle fails closed if
`tsc` finds a type error (previously build skipped typecheck, so broken types
could ship).

### `.github/workflows/ci.yml` (new)
CI on push/PR: `npm ci → lint → typecheck → test → build`. This is the delivery
gate — a commit that breaks any check cannot be merged/delivered.

### `src/config.ts` (new)
`DEMO_MODE` flag (single source of truth) + `APP_NAME`. Flip `DEMO_MODE=false`
and wire the backend (per migration plan) before any non-demo go-live.

### `src/components/layout/AppLayout.tsx`
Sticky amber banner shown when `DEMO_MODE` is true: "DEMO BUILD — synthetic data,
no real backend or PHI. Not for clinical use." Prevents the artifact being
mistaken for a live EHR (real HIPAA liability).

### `src/pages/Orders.tsx` (bug fix surfaced by lint gate)
`submitOrders` was calling `useAuth()` inside a non-component function — a
react-hooks/rules-of-hooks violation. Hoisted `useAuth()` to `OrdersInner` and
reused `liveUser` inside `submitOrders`. `orderedBy` still resolves the real
signed-in user.

### Verification
lint 0 errors (6 pre-existing react-refresh warnings) · tsc clean · vitest
32/32 · `npm run build` pending.

---

## 2026-08-27 — Remove 15m idle auto-logout; route-level step-up re-auth

Task: remove the automatic 15-minute inactivity logout while preserving
security for sensitive actions, and fix the multi-account identity wiring
flagged earlier.

### `src/auth-doctor.tsx`
Removed the idle re-lock `useEffect` (mousemove/keydown/click listeners +
15m `setTimeout` that cleared `www-orders-unlocked`). `IDLE_MINUTES` dropped.
Doctor-code unlock now persists for the session. Security preserved by the
route-level step-up below — Orders still requires a fresh recent session.

### `src/auth.tsx`
- Added `RouteAuthenticationGate`: wraps app routes; for sensitive paths
  (`/orders`) it forces re-authentication when the session is older than
  `AUTH_MAX_AGE_MS` (8h). Demo step-up is gesture-only (server would prompt
  for credentials). This is age-based step-up, NOT idle-kill, so the 15m
  auto-logout is gone without weakening sensitive-action protection.
- `currentUser` already exposed correctly; no change to login/logout.

### `src/App.tsx`
Inserted `<RouteAuthenticationGate />` between `RequireAuth` and `AppLayout`.

### `src/pages/Settings.tsx` (was-disconnected identity fix)
Profile now reads the real signed-in user via `useAuth().currentUser`
(fallback to mockData demo meta). "Auto-lock session" row now shows
`Disabled`/"Sessions stay open until you sign out". "Sign out of all devices"
relabeled "Sign out" — `logout()` only clears this tab's session by design
(multi-tab = multi-account).

### `src/components/layout/Sidebar.tsx`, `src/pages/Dashboard.tsx`
Footer/sidebar/profile now show the live `currentUser` (name/id/initials)
instead of the static mockData `Dr. Sarah Chen`. Copy updated: "Auto-lock 15m"
→ "no idle auto-lock".

### `src/pages/Orders.tsx`
`orderedBy` now uses the live `currentUser` name (was hardcoded Sarah Chen).
CodeGate `recheck()` pings sessionStorage so the route step-up re-evaluates
after unlock.

### `src/utils/audit.ts`
`currentUserRef()` now derives `actorId` from the live session
(`www-sessions` + `www-session-id`) instead of hardcoding `PHY-0142`.

### `src/pages/Login.tsx`
Footer copy corrected: "Sessions open until sign-out". Removed false
auto-lock implication.

### Verification
`tsc --noEmit` clean · vitest 23/23 · `vite build` passes (459 kB).

---

## 2026-08-27 — Multi-account signup (demo, client-only) + account switching

Task: remove hardcoded-only access by adding a real signup flow; keep the
existing demo role-picker for quick evaluation. Repo has no backend/DB, so
this is a localStorage stand-in that mirrors the server shape for a storage-only
swap.

### `src/users.ts`
- Added `Account` interface + localStorage store (`www-accounts`).
- `signupAccount({name,email,role,password})`: validates name ≥2, RFC-5322-lite
  email, password ≥10, rejects a small common-password set, rejects duplicate
  email (case-insensitive), stores `sha256Hex(password)` (reuses `utils/crypto`).
- `verifyCredentials(email,password)`, `findAccountByEmail(email)`,
  `accountToUser(acc)` (maps Account → WWWUser for the session layer).
- Hardcoded `USERS` directory retained for the demo login picker.

### `src/auth.tsx`
- Extracted `startSession(user)` (shared by all login paths).
- Added `loginWithEmail(email,password)` and `signup({...})` to the context;
  both route through `startSession`. Demo auto-verifies email on first
  successful login (no mail backend); auto-logs-in after signup.

### `src/pages/Login.tsx`
Rewritten: email + password form (primary) above a divider + the demo
role-picker + an "Enter Demo Workspace" button. Link to `/signup`.

### `src/pages/Signup.tsx` (new)
Signup form: name, work email, role select (shows granted routes from
`ROLE_ROUTES`), password (≥10, with live hint) + confirm. On success → `/`.

### `src/App.tsx`
Added `<Route path="/signup" element={<Signup />} />` (outside auth gate).

### `src/components/layout/Sidebar.tsx`
Added "Switch account" button → signs out this tab and returns to `/login`.
Multi-account model = one account per browser tab (concurrent sessions cap 5).

### `src/users.test.ts` (new)
9 tests: signup validation (short pw, bad email, weak pw, duplicate),
credential verify (ok / wrong pw / unknown), case-insensitive lookup.
All green (32/32).

### Security notes (demo ceilings, server upgrade paths)
- Passwords hashed with SHA-256 only. `ponytail`: stands in for Argon2id;
  server must use a memory-hard KDF + per-user salt.
- No rate limiting / lockout on signup or login attempts here. Server must add
  per-IP + per-account throttling (the doctor-code 5-strike/15m lockout exists
  separately for Orders).
- No email verification mail is sent (demo auto-verifies). Server sends a link
  and gates `verified` before `startSession`.
- `localStorage` is readable by any script on the origin; fine for a demo, never
  for real credentials. Server auth replaces the whole store.

### §Backend migration plan (real multi-account / multi-tenant)
Data model (Postgres sketch):
```
orgs(id, name, slug, created_at)
members(id, org_id, email, pw_hash_argon2, full_name, verified, created_at)
member_roles(id, member_id, role)            -- role ∈ {doctor,nurse,reception,admin,lab}
sessions(id, member_id, token_hash, ip, ua, created_at, expires_at)
```
- `accounts` table ≡ `members`; `www-accounts` localStorage blob is dropped.
- `signupAccount` → `POST /signup` (creates member + sends verify email; never
  returns the hash). `verifyCredentials` → `POST /login` (Argon2id verify +
  rate limit; sets `sessions` row; returns httpOnly JWT cookie).
- `startSession` becomes server-issued JWT; `RouteAuthenticationGate` keeps the
  8h step-up but validates the token server-side.
- Switching accounts = `/logout` this session then `/login`; a true in-app
  account switcher adds `sessions.member_id` selection (future).
- Rollback: the client `Account`/`signupAccount` paths are isolated behind
  `useAuth().signup`/`loginWithEmail`; swap those two impls to call the API and
  delete `www-accounts` reads. No route/component changes needed (same contract).

### Verification
`tsc --noEmit` clean · vitest 32/32 · `vite build` pending.

---

## 2026-08-24 — RFD Phase 4: multi-user login, roles, session cap

Implements RFD §2.2/§2.3 (roles, ≤5 concurrent users) and §8.2 UX-level route gating.

### New `src/users.ts`
User directory (5 seeded: doctor/nurse/reception/admin/lab), `ROLE_ROUTES` access map,
`canAccess()` helper. Passwords not checked — demo ceiling marked for server auth.

### `src/auth.tsx` rewritten
- Session records (`sessionId`, user, device label, startedAt) persisted per browser;
  current tab binds via sessionStorage. Ghost sessions >12 h pruned on login.
- **6th concurrent login rejected** with visible `SESSIONS_EXHAUSTED` message (AC-11);
  rejection audited.
- Login/logout audited with user + role.
- `RequireAuth` now also enforces role-route access; unauthorized roles see an inline
  "Not available for your role" panel instead of the page.

### `src/pages/Login.tsx`
Username/password fields replaced by a role-tagged user picker (radio list, 44px rows,
role badge per row). Errors render in a dedicated alert region. Demo-workspace button signs
in the selected user.

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · build passes (458 kB).

---

## 2026-08-24 — RFD Phase 3: print & secure share

Implements RFD §4.5 / §8.5 (print, PDF, secure mail to external recipients).

### New `src/components/ui/ShareActions.tsx`
Print + Share buttons on the client chart header. Share dialog: recipient email validation,
one-time token link (72 h TTL), mailto: hand-off with prefilled subject/body; every share
audited (`create → Share`).

### New `src/utils/share.ts`
ShareRecord registry (localStorage stand-in for server-signed URLs — ceiling marked):
token, expiry, one-time `consumeShare()` semantics per RFD §8.5.

### New `src/pages/ShareView.tsx` + route `/share/:token` (`App.tsx`)
External-recipient read-only record sheet (demographics, allergies, recent history).
Invalid/expired/consumed tokens get a clear "Link unavailable" screen; valid tokens are
consumed on open and cannot be reused.

### Print stylesheet — `src/index.css`
`@media print`: hides all app chrome (header/sidebar/nav/buttons), strips padding, injects
branded "Wellness with Writingale EMR — Client Record" header with print date
(`data-print-date` set on `<main>` in AppLayout), avoids mid-record page breaks.
PDF = browser print-to-PDF; server-side generation noted as future fidelity upgrade.

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · build passes (455 kB).

---

## 2026-08-24 — RFD Phase 2: encryption, doctor-code gate, audit trail

Implements RFD §5 (orders gate + administration), §8.1/§8.3 (crypto + audit scaffolding).

### New `src/utils/crypto.ts`
Browser-native AES-256-GCM `encryptString`/`decryptString` (iv:ct base64) + `sha256Hex`.
`ponytail:` ceiling documented — device-stored DEK is obfuscation until the server-side KMS
implementation lands; call-site API mirrors the future backend contract.

### New `src/utils/audit.ts` — append-only AuditLog
`appendAudit(action, entity, entityId, detail)` + `listAudit()`; localStorage-backed, capped
at 500 entries. Actions: create/update/delete/unlock/sign/administer.

### New `src/auth-doctor.tsx` — DoctorCodeProvider (RFD §5)
First visit sets a personal doctor code (min 8 chars, SHA-256-hashed — Argon2id noted as
server-side replacement); unlock is session-scoped with 15-min idle re-lock; 5 wrong attempts
→ 15-minute lockout (RFD AC-7). Wired app-wide in `App.tsx`.

### Orders page (`src/pages/Orders.tsx`)
- Content now gated behind `<CodeGate />` until unlocked.
- **Order History moved to a side tab** (2-col grid): Signed-by column always visible;
  per-order **Administered** cell (Pending / Administered / Not Administered) with recipient
  name capture; persisted in localStorage, audited on every set.
- **Audit Trail panel** beside history shows the live log (sign/unlock/administer events).

### Types — `src/types.ts`
`AdministrationStatus` enum added to OrderItem (`administered?`, `recipientName?`).

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · build passes (447 kB).

---

## 2026-08-24 — RFD Phase 1: rename & structuring (docs/RFD-WWW-wellness-emr.md)

Implements §2.1, §3, §4.1, §7 of the Wellness with Writingale EMR RFD.

### Branding — `index.html`, `Sidebar.tsx`, `Login.tsx`, `Settings.tsx`
- Product renamed **Wellness with Writingale EMR** everywhere (title, meta, login panels,
  sidebar brand). No "Meridian" strings remain (grep-verified).

### Dashboard — `src/pages/Dashboard.tsx` (rewritten)
- KPI renames: Active Patients → **WWW Clients**; Bed Occupancy → **WWW Admitted Clients**
  (absolute census replaces % gauge); Today's Appointments → **WWW Scheduled Appointments**;
  Critical Alerts retained.
- Removed per RFD §3.3: critical-alerts banner, Today's Schedule card, Patient Snapshot card,
  Department Census card, Admissions & Discharges chart, Patients Requiring Attention table.
  Unused imports/derived values deleted.
- New **Demographics slot**: quick-intake form (first/last name*, DOB, gender, phone) that
  auto-saves to localStorage 800 ms after last keystroke with "Saved ✓" indicator
  (`ponytail:` comment marks the Phase-2 PATCH /patients/:id upgrade path).
- New **Medical Review slot**: client name (autocomplete over WWW clients), diagnosis*,
  history of events*, vital-signs fieldset (Temp °C, SpO₂, BP sys/dia, pulse, resp, weight)
  with inline range validation per RFD §4.4; on save → persisted entry listed under Recent
  Medical Reviews. Phase 2 wires these into encrypted MedicalHistory records.

### WWW Clients — `src/pages/Patients.tsx`
- Page title → **WWW Clients**; tiles now: WWW Clients / WWW Scheduled Patients /
  **WWW Priority Clients** (acuity Critical|Serious). Duplicate Outpatient + Critical Care
  tiles removed (RFD §4.1 dedup).

### Schedule removed — `App.tsx`, `nav.ts`, `BottomNav.tsx`, deleted `pages/Schedule.tsx`
- Route `/schedule` now redirects to `/`; sidebar item deleted; bottom-nav tab replaced with
  History. Appointments data stays (dashboard tile reads it).

### Orders — `src/pages/Orders.tsx`
- Page title → **WWW Orders**.

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · build passes · no "Schedule"/"Meridian"
strings remain in src.

Follows the front-end performance/UX plan delivered in chat. CSS-only responsiveness — no new
dependencies, no JS layout code.

### Foundation — `src/index.css` (append-only)
- `.min-h-screen` → `100dvh`: stops iOS Safari URL-bar clipping/jump.
- Safe-area padding on `header.sticky` via `env(safe-area-inset-top)` (notch devices).
- `.tappable` utility: 44×44px minimum hit area, flex-centered.
- Global `:focus-visible` ring (brand-600, 2px offset): consistent keyboard visibility.
- `img/video { max-width:100%; height:auto }`: media can never overflow containers.
- `Inter-fallback` @font-face with size-adjust/ascent-override: font swap without CLS.

### Touch targets ≥44px
- Topbar hamburger + bell → `.tappable` (was p-2/p-2.5 ≈ 36–40px).
- Sidebar close X → `.tappable`.
- Orders cart remove → `.tappable`; quick-add chips → `min-h-[44px] py-2.5`;
  priority selector → `min-h-[44px] py-2.5`.
- PatientDetail chart tabs → `min-h-[44px]`; medication filter chips → `min-h-[44px] py-2`.

### Contrast (AA)
- All meaningful `text-slate-400` body/metadata text → `text-slate-500` (66 occurrences across
  10 files; decorative icon strokes untouched).

### Keyboard/UX
- Sidebar drawer now closes on Escape (`useEffect` keydown listener).
- Bell already had `aria-expanded`; tabs/filters carry ARIA from previous pass.

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · `npm run build` passes (single-file dist).

### Deliberately skipped (per plan P2)
Tablet-portrait persistent sidebar (drawer stays — 288px sidebar eats 768px screens).

---

## 2026-08-24 — P2 pass: bottom nav + phone table columns

### BottomNav — new `src/components/layout/BottomNav.tsx`, wired in `AppLayout.tsx`
- Fixed 5-tab thumb bar, `lg:hidden` (Dash / Patients / Schedule / Messages / Orders), 48px
  targets, safe-area bottom padding. Content wrapper gains `pb-16 lg:pb-0` so the bar never
  covers page content. NavLink `isActive` handles highlighting; `end` on "/" only.

### Phone table column hiding — `hidden sm:table-cell` on th+td pairs
- Patients: "Last Visit" hidden on phones.
- LabResults: "Collected" hidden on phones.
- Orders history: "By" (prescriber) hidden on phones.
- Dashboard attention table: "Primary Dx" hidden on phones.
Rationale: each is the lowest-value column per table; identity/status/acuity always stay visible.
Horizontal scroll remains as fallback for mid sizes.

### Verification
`tsc --noEmit` clean · eslint 0 errors · vitest 23/23 · `npm run build` passes.

---

## 2026-08-24 — Audit remediation pass (findings #2–#19)

Source: full codebase review (see chat transcript). Finding numbers below match the review.

### #2 CDS allergy matching rewritten as data-driven rules — `src/utils/cds.ts`
**Why:** substring conditionals produced false negatives ("PCN G", "Augmentin" passed a severe
penicillin allergy) and inconsistent matching (exact vs substring per branch). Replaced with an
`ALLERGY_RULES` table (allergy → trigger tokens) + token-based `matchesTrigger()`; metformin renal
check now regex-matches any renal lab name (`/creatinine|egfr|gfr/i`) instead of only a lab literally
named "Creatinine". Ceiling marked: mock knowledge base, upgrade path = RxNorm-class data behind the
same `runCDS()` signature. Adversarial tests added in `cds.test.ts` (PCN G, Augmentin, sulfamethoxazole).

### #3 Guarded runtime lookups + root ErrorBoundary — `src/pages/Orders.tsx`, new `src/ErrorBoundary.tsx`, wired in `src/main.tsx`
**Why:** non-null assertions (`patients.find(...)!`) and unguarded `vitals[length-1]` dereferences
white-screen the whole SPA on one bad mock record (no boundary existed). Orders now early-returns;
a single root ErrorBoundary catches render throws. Per-route boundaries deliberately skipped (YAGNI).

### #4 `patientId` added to `OrderItem` — `src/types.ts`, `src/data/mockData.ts`, `src/pages/Orders.tsx`
**Why:** orders had no patient attribution; Order History showed a global stream regardless of the
selected patient. Seed orders attributed to clinically consistent patients (sepsis orders → P-1001,
DKA insulin → P-1004, stroke neuro checks/PT referral → P-1006). New orders stamp `patientId`;
history table filters by the patient selected in the CPOE form.

### #5 Unified vitals tone map — `src/utils/format.ts`, `src/pages/Dashboard.tsx`, `src/pages/PatientDetail.tsx`
**Why:** identical good/warn/bad→color maps were duplicated per page. Single exported
`toneTextClass` next to the threshold helpers; both page copies deleted.

### #6 Derived `age` from DOB — `src/types.ts`, `src/data/mockData.ts`, `src/utils/format.ts`, Dashboard/Patients/PatientDetail
**Why:** stored `age` beside `dateOfBirth` guaranteed drift. Field deleted from type + all records;
new `ageFromDob()` helper renders age at display time. Unit-tested in `format.test.ts`.

### #7 ISO timestamps for all stored datetimes — `src/data/mockData.ts`
**Why:** `"2026-01-10 06:00"` (space-separated) is not ISO 8601 and parses engine-dependently
(Safari risk); masked by `formatDate`'s echo fallback. All lab/note/order/message/alert datetimes
now use `T`. Appointment times intentionally remain clock strings (`"08:30"`) — Schedule displays
them directly and sorts lexically, which is correct there.

### #8 Test coverage for highest-risk behaviors — extended `format.test.ts`, `cds.test.ts`
**Why:** the two behaviors the app demonstrates (CDS blocking) had zero adversarial coverage.
Added beta-lactam/sulfa block tests, lookalike-word guard, `ageFromDob` cases. Component-level RTL
tests (auth redirect, sign-button disable) still open — noted as future work, not silently skipped.

### #9 Accessibility attributes on interactive controls — PatientDetail tabs/filters, Orders priority selector, Topbar bell
**Why:** stateless buttons announced wrong to screen readers. Added `role="tablist"/tab` +
`aria-selected` on chart tabs, `aria-pressed` on segmented toggles, `aria-expanded` on the
notifications bell, and `scope="col"` on every `<th>` (43 across 5 tables).

### #10 Single CDS evaluation per draft — `src/pages/Orders.tsx`
**Why:** `runCDS` ran twice per cart item (memo + inline row call), risking divergence between the
global block flag and per-row styling. One `cdsByDraft` Map memo feeds both.

### #11 Dependency audit dispositioned — `package.json`, lockfile
**Why:** 2 vulnerabilities (1 high: vite NTLMv2 hash disclosure / fs.deny bypass on Windows).
Upgraded vite ^7.3.2 → ^7.3.6, ran `npm audit fix`; **0 vulnerabilities remain**. Tests re-run green.

### #12 Alert/message times stored ISO, formatted at render — types unchanged (`string`), `mockData.ts`, Topbar/Messages
**Why:** `"Yesterday"`/`"07:42"` display strings can't be sorted or filtered. Now ISO; Topbar shows
`formatTime(n.time)`, Messages uses `formatDateTime()`. Sorting remains severity-based by design.

### #13 Time-aware greeting — `src/pages/Dashboard.tsx`
Good morning/afternoon/evening derived from local hour.

### #14 Removed identity ternary — `src/pages/Dashboard.tsx`
`statusTone(d.acuity === "Critical" ? "Critical" : …)` collapsed to `statusTone(d.acuity)`.

### #15 UUIDs for drafts/orders — `src/pages/Orders.tsx`
`Date.now()`-based ids replaced with `crypto.randomUUID()` (native, collision-free).

### #16 Login delay kept — deliberate demo theater (fake "Authenticating…" state). Not removed.

### #17 Cross-tab auth sync skipped — cosmetic in a single-user demo; `storage` listener would be the fix if wanted.

### #18 Copy-on-write over shared seed arrays — `Orders.tsx`, existing pattern in `Messages.tsx`
`useState([...initialOrders])` prevents accidental mutation of module-scope mock data. Marked with
`ponytail:` comment.

### #19 Dead nullable-prop scaffolding removed — `src/pages/PatientDetail.tsx`
Tab components typed as `Patient` directly; dropped the unreachable `if (!p)` branch and five
`NonNullable<ReturnType<typeof getPatientById>>` annotations.

### Excluded by user request
- #1 (decorative auth): left as-is per instruction. It remains demo-grade — see AGENTS.md warning.

### Verification at close of pass
`npx vitest run` 23/23 · `npx tsc --noEmit` clean · `npx eslint src` 0 errors (4 pre-existing
react-refresh warnings) · `npm run build` passes (single-file dist) · `npm audit` clean.
