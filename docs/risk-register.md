# Risk register & control map — production transition

Date: 2026-10-09 · Owner: Michael (foundation technical lead) · Review cadence: quarterly, and before any real-PHI go-live.

This is the written risk analysis required before protected health information
can be processed (HIPAA §164.308(a)(1)(ii)(A); NDPA 2023 §19 technical and
organisational measures for sensitive personal data). It is deliberately
repo-specific: every row names the file that makes the risk real.

## Legal frame (read this before citing "HIPAA compliant")

No product is "HIPAA certified" — compliance is the organisation's posture across
people, process and technology. The binding law for WWW Clinic (Uyo, Nigeria) is
the **Nigeria Data Protection Act 2023**, where health data is *sensitive personal
data*: a DPIA is mandatory, consent/processing conditions are stricter, and NIPHIHE
governs exchange formats. HIPAA attaches if the platform ever holds data about US
patients. Strategy: implement the HIPAA Security Rule controls as the engineering
baseline because they are well-specified and satisfy NDPA's technical-measures
duty; keep the legal analysis (DPIA, consent, data-subject rights, breach
notification) on the NDPA track.

## Risk register

| ID | Risk | Where it lives today | Mitigation | Status |
| --- | --- | --- | --- | --- |
| R-01 | A production build with no backend silently serves 12 fake patients as if they were real | `src/data/api.ts` returned `mockData` whenever env was absent | `VITE_APP_MODE` + startup gate + `demoFallback()` throwing in production (ADR-0001) | **Closed** 2026-10-09 |
| R-02 | Same mis-deploy also removes authentication (demo role-picker login) | `src/auth.tsx:69-71` picks `DemoIdentityAdapter` only when no backend is configured | Production mode cannot boot at all without a backend (`StartupBlocked`), so the demo adapter is unreachable there | **Closed** 2026-10-09 |
| R-03 | UI claimed pages are "encrypted" when the control is a client-side view lock | `Sidebar.tsx`, `CodeGate.tsx`, `Login.tsx` ("SOC 2 · HITRUST · 256-bit"), `Messages.tsx` ("encrypted end-to-end … per HIPAA policy") | False certification/encryption claims removed and replaced with accurate wording; real confidentiality moves server-side (ADR-0002) | **Closed (copy)**; server-side control = R-04 |
| R-04 | Client records + AES key sit in the same browser storage | `www-*` keys in `localStorage`, `www-dek` in `src/utils/crypto.ts` | `0007` created the server-side registry (applied 2026-10-26); Phase 2 wires the app to it and purges device stores | **Open** — tables live, no client wiring yet |
| R-05 | Coarse RLS: `role_can()` ignored the action, `for all` policies let any org member update/delete PHI | `0004_role_rls.sql` (replaced) | `role_allows(entity, action)` + per-action policies + `revoke delete, truncate, references` from `anon`/`authenticated` | **Closed** — `0007` applied to `zdtaludwhxnjutosrnvi` 2026-10-26; 23 tables now carry per-action policies |
| R-06 | Audit trail is client-writable and capped at 500 rows | `src/utils/audit.ts` (`CAP = 500`, localStorage) — demo mode only | DB-side hash-chained `audit_log`, immutability trigger, admin/self-only reads; the R-20 search-path defect that made every hosted audit write fail is fixed by `0009` | **Partially closed** — server trail works and is verified on the hosted project; the demo store is browser-local by design |
| R-07 | Record export puts PHI into email; print sheet had no provenance or trail | `src/utils/recordExport.ts` (was `document.write` + raw `mailto:`) | DOM-built sheet (no markup injection), provenance + demo watermark, explicit recipient authorization step, every export audited | **Mitigated**; Phase 3 replaces mail body with an expiring share link |
| R-08 | WWW numbers 001-999 allocated by a client-side max+1 scan | `src/utils/wwwRecords.ts:111-121` | `register_www_client()` with a locked per-org counter row and a hard exhaustion error | **Open** — server function exists, client path still in use |
| R-09 | `VITE_APP_MODE=demo` against a real project would re-enable fake data | deployment config, not code | `vercel.json` now builds production mode (`npm run build`), so the deployed artifact refuses to boot without a backend. Remaining exposure is someone setting `VITE_APP_MODE=demo` in the Vercel project — a release-checklist item to verify before each deploy | **Mitigated (2026-10-26)** — env review still manual |
| R-10 | Six npm advisories remain, 2 critical, all in the build toolchain (`vitest`/`tinypool`, `vite-plugin-singlefile`) | `package-lock.json` | `npm audit fix` cleared 3; remaining need a **major** vitest 3→5 bump — a human decision. CI now reports audit on every run | **Open**, non-blocking by design |
| R-11 | CDS rules were a hand-written substring matcher, not a drug reference | Removed with the Orders section (`src/utils/cds.ts` deleted) | No client-side CDS remains; any future order-entry feature requires a validated drug knowledge base and clinical sign-off | **Closed (2026-11-30)** — feature removed |
| R-12 | CDS ruleset was unvalidated | Removed with the Orders section (`src/utils/cds.ts` deleted) | Reintroduce only with provenance, versioning, override-with-reason logging and clinical governance review | **Closed (2026-11-30)** — feature removed |
| R-13 | PHI residue already on clinic browsers from demo use | Any device that ran the demo | Export → validate → import script, then clear `www-*` stores; document as a migration-window task, not a code change | **Open** |
| R-14 | Shared accounts / no MFA / no idle auto-logoff | `Login.tsx`, `LoginMfa.tsx`, `Sidebar.tsx` footer states it plainly | `0008` gates direct orders-table writes on GoTrue AAL2/TOTP and adds `set_profile_access` revocation (applied 2026-10-26); the MFA challenge screen exists (`/login/mfa`), and the Orders-only step-up route was removed with that section. **The five seeded staff accounts were closed on the live project 2026-11-03**: four revoked via `disabled_at`, `admin@www.clinic` kept as break-glass with its password replaced by a value nobody holds | **Partially mitigated** — shared-credential exposure closed, and TOTP enrolment + password change now live in Settings (`mfaStatus/enrollMfa/verifyMfaEnrollment/changePassword` on the adapter seam). Remaining: an enrolled factor (**0 today**), named-account policy, idle auto-logoff |
| R-15 | No backups, no DR runbook, no monitoring, no CSP | infrastructure, none in repo | Phase 3/4: PITR + quarterly restore rehearsal, IaC, PHI-redacting log sink, Sentry, CSP after retiring `vite-plugin-singlefile` | **Open** |
| R-16 | The verification gates did not execute the data layer: `demoFallback()` threw in the *demo* artifact (gated on backend presence, not mode) while tests/typecheck/lint all passed, and unbacked security copy survived on the desktop-only Login panel | `src/data/api.ts`, `src/data/api.test.ts`, root AGENTS.md Verification | Fixed 2026-10-20: gate keys on `DEMO_DATA_ALLOWED`; `api.test.ts` asserts loaders resolve; a standing rule requires loading built `dist/index.html` in a browser before claiming a screen works | **Closed (2026-10-20)** |
| R-17 | Any signed-in user could make themselves an admin: signup role came from client metadata (`0001:211`) and `profiles_self` allowed `UPDATE` of the whole row (`0001:256`) | `supabase/migrations/0001_init.sql`, signup in `src/identity/supabase-adapter.ts` | `0008` stores `requested_role` only, starts accounts as reception + unverified, replaces the policy with select-only, moves role changes to audited admin RPCs, and adds a column-guard trigger. The adapter drops inactive sessions; `0012` auto-approves clinical signup roles for testing but clamps Admin to reception | **Closed for admin self-escalation** — applied 2026-10-26; probe as `authenticated`: `update profiles set role='admin' where id=auth.uid()` → `42501 permission denied for table profiles`. Testing role auto-approval is tracked separately as R-25 |
| R-18 | `verified`/revocation were not enforced by RLS: `current_org_id()` and `is_admin()` ignored them, so an unapproved or revoked profile kept reading PHI until JWT expiry | `supabase/migrations/0001_init.sql:175`, `evaluate()` in `src/identity/supabase-adapter.ts` | `0008` folds `verified and disabled_at is null` into every helper; `set_profile_access(..., false)` takes effect on the next query (no `auth.sessions` surgery); the adapter signs out a disabled/unverified profile and distinguishes revoked from pending in the message | **Closed** — applied 2026-10-26; probes as `authenticated`: unverified → `count(*) from patients` = **0**, `current_org_id()` = NULL; same account with `disabled_at` set → **0**, while a verified doctor still sees its org's 2 rows |
| R-19 | Step-up was demo-only: `RouteAuthenticationGate` returned `<Outlet/>` whenever Supabase was configured, so backend mode had no recent-auth check on `/orders` | Removed `RouteAuthenticationGate` and `LoginStepUp.tsx` with the Orders section; `stepUpReason()` remains in the identity adapters | `0008` still requires GoTrue AAL2 + recent TOTP `amr` for direct orders-table writes; no client route currently invokes step-up. Org switch defaults on and downgrades require step-up + audit | **Closed for the removed Orders UI (2026-11-30)** — database rule verified 2026-10-26: order insert at `aal1` → `42501`, same insert with `aal2` + fresh `totp` `amr` → succeeds |
| R-20 | Every `audit_log` write fails on the hosted project, so `append_audit()` — and with it `approve_profile`, `set_profile_access`, `set_profile_role`, `update_my_profile`, invitation creation/redemption and the audited app actions — error out | `chain_audit_hash()` in `0007`, `create_invitation`/`accept_invitation` in `0008`; Supabase installs pgcrypto in the `extensions` schema while these pin `set search_path = public` | Found 2026-10-26 by dry-running `approve_profile` (`42883 function digest(text, unknown) does not exist`). `0009_crypto_search_path_fix.sql` widens those three functions to `public, extensions` without touching their bodies; the longer-term shape is the built-in `sha256()` on PG 17 and no pgcrypto at all | **Closed** — `0009` applied 2026-10-26; `approve_profile` then wrote its audit row on the hosted project (`action=approve`, `actor=admin`, `row_hash` computed). Longer-term shape is still the built-in `sha256()` with no pgcrypto dependency |
| R-21 | Role wildcards grant **read access to every entity** to every role: `role_allows()` returns true for `select` regardless of entity, so `lab` and `reception` can read `notes` (and `history`, `medications`, …). The "lab cannot read notes" expectation in the `0007` assertion comments is not what the code does | `role_allows()` CASE in `0008:197`, consumed by `notes_read`/`history_read`/`medications_read` in `0007:480-486` | `role_permissions` in `0010` makes the matrix one row per `(role, entity, action)`, so tightening is a data change, not a helper rewrite. Preserved verbatim in `0010` because narrowing clinical read access is a clinical decision | **Open** — `0010` applied 2026-11-05, so the matrix is now data: narrowing it is 15-ish `delete from role_permissions` rows, not a helper rewrite. Still needs the clinical decision |
| R-22 | Open self-registration auto-grants **tenancy**: anyone can call `/signup`, and the trigger attaches the new profile to the first organisation because `profiles.org_id` is `not null`. Verification gates the *role*, not the *org*, so an unapproved stranger is already inside a clinic's tenant boundary | `0001:15` (`org_id not null`), `handle_new_user()` at `0001:204-213`, `src/pages/Signup.tsx`, `signup()` in `src/identity/supabase-adapter.ts` | ADR-0005: create accounts only by owner action, disable public sign-up in GoTrue, and let `0011` make `org_id` nullable so `handle_new_user` attaches nothing — no membership means `current_org_id()` is NULL and every policy fails closed. `create_organization()` dropped | **Accepted for testing (2026-11-27)** — `0010` originally made tenancy require an active `org_memberships` row, so a self-signup got no membership and read 0 rows. `0012` was applied to intentionally auto-create verified membership for public clinical signups because no administrator exists during testing. Public signup must be disabled or this behavior reversed before real PHI; `0011` remains the invite-only target |
| R-23 | Every email link GoTrue mints points at **localhost on the deployed site**, so a real signup can never confirm their email — the account stays unusable and nothing in the app explains why | GoTrue **Site URL** on `zdtaludwhxnjutosrnvi` (Dashboard → Authentication → URL Configuration), never set after provisioning; `signUp()` sent no `emailRedirectTo`, so the link inherited it | `signUp()` now sends `emailRedirectTo` from `window.location.origin`, which also covers preview deploys. The mandatory half is server config: Site URL + Redirect URLs set to the deployed origin per `GO-LIVE-RUNBOOK.md` §4, because GoTrue **silently drops** a non-allowlisted redirect and falls back to Site URL. Same exposure for `INVITE_REDIRECT_TO` on the `invite` function (ADR-0005) | **Open** — code half is in; Dashboard half is still not verified. On 2026-11-29 a bare `wellnesswithwritingale.com` Site URL produced `requested path is invalid`; set absolute HTTPS values per the runbook |
| R-24 | Moving the organisation's owner/admin account can only be done by a `postgres` SQL-editor write, which bypasses the two controls guarding exactly that action — a live owner session (`is_org_owner()`) and a recent second factor (`has_recent_mfa()`) | `transfer_ownership()` in `supabase/migrations/0010_org_memberships_roles.sql:927-971`; the current owner `admin@www.clinic` is `disabled_at` with an unknown password (§5b) and `auth.mfa_factors` has 0 rows (§5), so `current_org_id()` is NULL and the RPC is unreachable | `GO-LIVE-RUNBOOK.md` §5c makes the bypass explicit instead of silent: it asserts the target exists, is verified, is not revoked and is an active member before writing anything, hands over the Admin-1 instance alongside ownership, and writes its own `ownership_transferred` `auth_events` + `audit_log` rows. The real fix is not a better script — enrol TOTP for a working owner account (§5) so §5c and `transfer_ownership()` stop being alternatives to each other | **Open** — procedure authored 2026-11-13, **not yet run**. Closes when ownership moves through the RPC from a stepped-up session, or when no owner is a disabled account |
| R-25 | Testing auto-approval lets any public signup select a clinical role and immediately enter the clinic tenant | `0012_auto_approve_signups.sql`, `handle_new_user()`, `/signup` | Admin is excluded from the SPA and clamped to reception in SQL; email confirmation and revocation still apply; the waiting-approval UI is removed only to unblock testing | **Accepted for testing (2026-11-27)** — `0012` applied to `zdtaludwhxnjutosrnvi`; trigger, permissions and rolled-back Doctor/Admin-clamp probes verified. Must be disabled or reversed before real PHI or any public deployment |
| R-26 | Supabase Auth cannot delete a user whose `auth_events.user_id` must be cleared: the `ON DELETE SET NULL` update is rejected by the append-only trigger | `public.auth_events_immutable` → `public.forbid_mutation()` from `0008`; live Auth logs show SQLSTATE `P0001` | `20261127143005_allow_auth_user_event_cleanup.sql` uses a dedicated trigger that allows only the exact referential `user_id → NULL` cleanup after the Auth user is gone; all other updates/deletes stay forbidden | **Mitigated (2026-11-27)** — migration applied and recorded; rolled-back disposable-user delete cleared `auth_events.user_id` while ordinary event update/delete stayed blocked. Seven unrelated `NO ACTION`/`RESTRICT` foreign keys still intentionally block owners/recorded actors |
| R-27 | Signup confirmation emails fail because the live Dashboard template includes a missing `header.html` partial | Supabase Auth → Email Templates → Confirm signup; Auth logs show `no such template "header.html"`; the repository comment contained the same directive | Replace the whole Dashboard body with the now paste-safe repository template; client maps the known failure to retry/support copy | **Open (Dashboard action)** — repository comment removed and error handling fixed; live template not changed from this environment |
| R-28 | Beneficiary record access depends on explicit admin grants and per-folder passwords; a lost admin path or folder password can lock out a care team | `record_entitlements`, `set_record_folder_password`, `record_folder_sessions` | Admin-only grants and password recovery, append-only access logs, server-side unlock sessions, and no role-based implicit access | **Mitigated (2026-11-29)** — feature and SQL harness are live; the 2026-11-30 beneficiary rename is applied and its rolled-back SQL harness passed; establish an admin onboarding and folder-password recovery procedure before real PHI |
| R-29 | The beneficiary RPC rename is a breaking client/server contract: an older deployed bundle calls RPCs that the migrated database has removed | `20261130081832_generalize_beneficiary_records.sql`, `src/data/beneficiaryRecords.ts` | Commit and deploy the refactored client with its production Supabase environment, then verify the records module; do not roll back only one side | **Closed (2026-11-30)** — frontend committed and pushed to `master`; deployed bundle verified serving the new RPC names. The unified `/clients` clinical-visits migration was applied on 2026-12-07 and its rolled-back harness passed |
| R-30 | Threaded messaging was a breaking client/server contract: the thread-aware client called RPCs that did not exist on the live project, and production still carried the old `messages_write` policy that rejected admin sends | `supabase/migrations/20261220120000_group_messaging.sql`, `src/data/api.ts`, `src/pages/Messages.tsx` | Applied with `supabase db query --remote --file` + `migration repair` (not `db push`, because `0011` is still unapplied); post-apply probes verified the schema, RPC grants, RLS and admin grant | **Closed (2026-12-20)** — applied to `zdtaludwhxnjutosrnvi` and recorded in remote history; 0 orphan messages, `messages_write` gone, `messages_read` retained, 9 messaging functions present, `authenticated` SELECT-only on the new tables and no `anon` EXECUTE |

## What the app still must not do

The identity and access defects (R-05, R-17, R-18, R-19, R-20) are now enforced
and verified by the live database. They are not the remaining blockers. Until
**R-04, R-06, R-08, R-13, R-14, R-15, R-21, R-22, R-24, R-25, R-26, R-27, R-28 and R-29** are closed this build must
not hold real patient records: clinical records still live in browser storage, the
WWW-number and record-migration paths are unwired, the CDS ruleset is
unvalidated, anyone can still sign up and be attached to the clinic, no TOTP
factor is enrolled, the organisation's owner/admin account is a disabled one that
cannot act, there are no backups/monitoring/CSP, and every role can
currently read every entity including clinical notes.

Demo mode remains the only approved use, and the demo banner plus the print/email
watermark exist so that a demo artifact cannot be mistaken for a clinical
document.

## Phase acceptance evidence (2026-10-09)

- `npx vitest run` — 45 passed / 6 files, including `src/env.test.ts` proving the
  fail-closed mode matrix.
- `npx eslint . --max-warnings=0` (react-refresh exempted, as CI does) — exit 0,
  including the new `no-restricted-imports` boundary that keeps `src/utils/**`
  from importing the demo record set.
- `npm run build` (production mode) and `npm run build:demo` — both exit 0;
  single-file output 740 kB / 208 kB gzip.
- `supabase/migrations/0007_*.sql` parsed with libpg_query (`pglast`): 96
  statements, no syntax errors. PL/pgSQL function bodies are not validated by a
  parser and the migration has **not** been executed — no Postgres, Supabase CLI
  or Docker is available in this environment. Applying it to staging is the next
  gate, and the RLS matrix assertions at the foot of the file must run there.

## Phase acceptance evidence (2026-10-20)

- Browser verification of the built demo artifact (`dist/index.html` from
  `npm run build:demo`), which is what R-16 was missing: app boots, demo banner
  renders, dashboard KPIs populate from the fixture, Messages renders, Orders still
  shows the doctor-code gate, Settings shows live audit counts.
- Asserted absent from the rendered DOM: `HIPAA`, `SOC 2`, `audited`, `encrypted`,
  `12,000`, `trusted by`, `3 devices`, the fabricated `10.42.18.6` session IP.
- `npx vitest run` — 48 passed / 7 files (adds `src/data/api.test.ts`).
- `npm run build` (production) still refuses to boot without a backend — the
  behaviour the live site displayed. (At the time, `vercel.json` pinned the demo
  build; it now builds production mode — see R-09 and the 2026-10-26 entry in
  `Documentation.md`.)

## Identity hardening evidence (2026-10-26)

- `supabase/migrations/0008_identity_hardening.sql` parsed with libpg_query
  (`pglast`): 82 statements, no syntax errors. PL/pgSQL bodies are opaque to a
  parser, so this was evidence only up to 2026-10-26, when `0008` was applied to
  the cloud project and its behaviour was probed directly — see "0007 + 0008
  applied to the cloud project" below.
- Client seam implemented in `src/identity/` (`state.ts`, `adapter.ts`,
  `demo-adapter.ts`, `supabase-adapter.ts`), with `src/auth.tsx` owning the
  reducer and `RouteAuthenticationGate` calling `stepUpReason()` in every mode.
  `/login/mfa`, `/login/step-up` and `/login/pending` exist; `auth-supabase.tsx`
  and `auth-demo.tsx` are gone. 64/64 Vitest across 9 files, `tsc --noEmit`, the
  CI-equivalent ESLint command and both builds pass.
- Browser walkthrough of the built demo artifact: demo picker → dashboard,
  `/orders` step-up gate, aged session → `/login/step-up` → orders, direct visits
  to `/login/mfa` and `/login/pending` redirecting, signup → sign-in, wrong
  password, reception role denial, no console errors. **Demo mode only** — the
  Supabase adapter has not run in a browser against a backend-configured build;
  the server half was verified directly instead (see the apply section below).
- Screens not yet built: TOTP enrolment, admin approval, invitations (clients
  must be enrolled/approved out-of-band via SQL).
- Staging apply plus the assertion block at the foot of `0008` were the gate. The
  four checks that decide it: an unverified account reads 0 patients; a self
  update of `profiles.role` is denied; an order insert fails at `aal1` and
  succeeds with a fresh `totp` entry in `amr`; a revoked profile reads 0 rows on
  its next query without a new token. **All four ran green — see the next
  section.**

## 0007 + 0008 applied to the cloud project (2026-10-26)

Project `zdtaludwhxnjutosrnvi` (BuffNdaHood62's Project, West EU). Procedure:
`supabase/GO-LIVE-RUNBOOK.md`.

- `supabase migration list` first: remote history already recorded 0001–0006, so
  `migration repair` was not needed and `db push` applied exactly 0007 and 0008.
  CLI 2.122.0 over `npx`, no Docker, no `pg_dump`, no password prompt.
- Restore point: `db dump` needs a local `pg_dump`, which is not installed, so
  instead of a dump there is a DDL **manifest** of the pre-push state in
  `supabase/db/pre-0007-manifest.txt` (gitignored): the 16 `*_rbac`/`_org`
  policies, 0001–0006 functions, 15 tables, zero triggers on
  `profiles`/`audit_log`. That is the drift check, not a backup. The data itself
  is fake and reproducible from `0003_seed.sql`; recovering the schema means
  re-applying 0001–0006 onto an empty `public` schema.
- Post-apply state: migrations 0001–0008 recorded; `profiles` now has
  `requested_role`/`disabled_at`; `profiles_self` replaced by
  `profiles_self_read` + `profiles_admin_read`; `orders` carries
  `orders_read`/`orders_write`/`orders_update`; `www_clients`,
  `www_client_visits`, `www_client_demographics`, `medical_reviews`,
  `order_administrations`, `www_number_counters`, `invitations`, `auth_events`
  exist; 12 triggers live (`audit_hash_chain`, `audit_immutable`,
  `auth_events_immutable`, three registry immutability triggers,
  `orders_content_immutable`, `profiles_guard`, the org security-setting guard and
  audit, `www_demographics_audit`); 23 tables have policies; `delete`/`truncate`
  revoked from `anon`/`authenticated`.
- Gate checks, run as `set local role authenticated` inside rolled-back
  transactions with injected `request.jwt.claims` (`supabase/db/check-*.sql`):
  | Check | Result |
  | --- | --- |
  | unverified account, `patients` | **0 rows**, `current_org_id()` NULL |
  | verified doctor, `patients` | 2 rows, correct org — RLS is not over-blocking |
  | `update profiles set role='admin' where id=auth.uid()` | denied `42501` |
  | order insert at `aal1` | denied `42501` (RLS) |
  | order insert at `aal2` + `totp` `amr` 5s old | **inserted** |
  | doctor with `disabled_at = now()` | **0 rows**, `current_org_id()` NULL |
- The `aal2` row is a claim injection through the postgres role, not a real
  second-factor session. It proves the SQL gate reads `amr` correctly; it does not
  prove the GoTrue → `stepUpReason()` → `/login/step-up` path end to end. That
  still needs a browser against a backend-configured build.
- Rollback verified clean afterwards: probe order absent, `disabled_at` NULL
  again, `audit_log` still 0 rows.
- Open now: `require_step_up_for_orders = true` with **0 rows in
  `auth.mfa_factors`** — nobody can author orders from a real session until a
  factor is enrolled. GoTrue MFA has not been confirmed enabled in the Dashboard
  from here. `michaelnnamdi62@gmail.com` has since been approved (see below).
- **R-20 found, fixed and verified the same day.** Dry-running `approve_profile`
  (inside a transaction, rolled back, nothing written) hit
  `42883 function digest(text, unknown) does not exist` in `chain_audit_hash()`.
  pgcrypto is in the `extensions` schema on this project while the 0007/0008
  functions pin `search_path = public`, so `digest()` and `gen_random_bytes()` do
  not resolve — and since `chain_audit_hash()` is the BEFORE trigger on every
  `audit_log` insert, all audit writes failed. `0009_crypto_search_path_fix.sql`
  widens those three functions to `public, extensions` (3 statements, `pglast`
  clean); applied 2026-10-26 and `proconfig` confirmed on all three.
- Approval then ran for real: as the seeded admin (`7b2ec287-…`),
  `approve_profile('0cf4097a-…','doctor')` left `michaelnnamdi62@gmail.com` at
  `doctor verified=true disabled=null`, with one `auth_events` row
  (`profile_approved`) and one `audit_log` row (`approve profile`, actor = the
  admin, `row_hash` computed, `prev_hash` NULL as the first link). The same
  transaction, re-run as the approved user, returned
  `current_org_id() = 11111111-…` and **2 patients** — the pending→approved
  transition works in SQL end to end.
- Sequence detail: the two rolled-back attempts consumed `auth_events` ids 1–2,
  so the committed row is id 3. A rollback does not reuse a `nextval` — correct
  behaviour, not a gap.

## Seeded demo credentials closed on the live project (2026-11-03)

The site has been serving production mode since `vercel.json` flipped, which made
`0003_seed.sql`'s own warning live: five staff accounts on a public clinical URL
sharing the password printed in this repo. Confirmed before acting — all five had
the identical hash `$2b$10$eXdWw…`, i.e. exactly the committed hash for
`DemoPassw0rd!`.

Action taken (`supabase/db/revoke-seeded-accounts.sql`, one transaction):

- `disabled_at = now()` on `doctor@`, `nurse@`, `lab@`, `reception@www.clinic`.
  Access revocation, not deletion: the rows and their clinical history stay, and
  `current_org_id()` now resolves NULL for them.
- `admin@www.clinic` kept as break-glass, but its password was replaced in-place
  with `crypt(gen_random_bytes(24), gen_salt('bf',10))` — generated inside the
  statement, so no one holds it, including this agent. To use that account again,
  set a new password in Dashboard → Authentication → Users.
- Five `auth_events` rows (`access_changed`) and five `audit_log` rows written;
  all six audit rows carry `row_hash`, so the 0009 fix held for direct inserts too.

Verified by impersonation probes (`supabase/db/probe-revoked.sql`):

| Probe | Result |
| --- | --- |
| revoked doctor | `current_org_id()` NULL, `role_allows('patients','select')` false, patients **0** |
| your account | org resolves, patients **2**, `role_allows('orders','insert')` true |

Remaining exposure on this project: no TOTP factor is enrolled, so order writes
still fail closed for real sessions, and the break-glass admin cannot be used
until its password is reset.

## Invite-only model drafted and dry-run verified (2026-11-03)

ADR-0005 (decisions: new dedicated owner account, single organisation, Edge
Function deferred, break-glass admin retained) and
`supabase/migrations/0011_platform_owners_invite_only.sql` (re-authored, see below) are the intended end state. Neither
applied. `0010` is still unapplied too, so `0011` was exercised as a chain:
`begin; 0010; 0011; …; rollback;`.

Two runs, both rolled back:

1. **Guard fires.** 0010 + 0011 with no `platform` row aborted exactly as intended:
   `PLATFORM_BOOTSTRAP_REQUIRED: expected exactly 1 platform row, found 0. Run the
   insert from this file's header step 3, then re-apply.` The whole 0010 body and
   0011 §1–§7 executed before that point, so nothing is a syntax-only pass.
2. **Behaviour probes** with a stand-in owner and break-glass row inserted, all as
   `authenticated` with injected claims:

   | Probe | Result |
   | --- | --- |
   | `profiles.org_id` after `0011` | nullable — self-signup can no longer be force-attached |
   | owner `is_platform_owner()` | true; reads its org's 2 patients |
   | owner `transfer_platform_ownership()` at `aal1` | `STEP_UP_REQUIRED` |
   | `create_organization('Sneak Clinic')` | `function … does not exist` (dropped) |
   | break-glass `is_break_glass_admin()` / `is_admin()` | true / true |
   | break-glass `invite_member(email,'admin')` | `ADMIN_GRANT_OWNER_ONLY` |
   | break-glass `assign_role(user, admin slot)` | `ADMIN_GRANT_OWNER_ONLY` |
   | break-glass `invite_member(email,'nurse')` | ok, 64-char token |

Post-rollback check: no `platform`, no `org_memberships`, `org_id` NOT NULL again,
`profiles` still 6 rows.

Not yet done for R-22: applying `0010`→`0011`, creating the owner account **while
public sign-up still works**, bootstrapping the `platform` row, disabling sign-up
in GoTrue, and the client-side lockdown (`/signup` demo-only, `signup()` returning
the invitation-only error, an "awaiting assignment" screen for membership-less
accounts).

## 0010 applied, 0011 aborted on purpose (2026-11-05)

`supabase db push --remote` applied `0010_org_memberships_roles.sql` and refused
`0011_platform_owner_invite_only.sql`.

- **Ledger:** `migration list --remote` shows 0001–0010 remote, `0011` local only.
- **What landed:** `org_memberships` 6 rows, `org_role_instances` 6
  (`Admin-1, Doctor-1, Doctor-2, Lab-1, Nurse-1, Reception-1`), live assignments 6,
  `role_permissions` 31 rows seeded verbatim from the old `role_allows()` CASE.
  Accounts with no membership: 0 — the backfill assertion held.
- **Access unchanged after the helper swap**, probed as `authenticated` with
  injected claims: your account → org resolves, 2 patients,
  `role_allows('orders','insert')` true; the revoked seeded doctor → `current_org_id()`
  NULL, `is_admin()` false, **0 patients**. The deployed login page renders as before.
- **`0011` abort reason, verbatim:**
  `PLATFORM_BOOTSTRAP_REQUIRED: expected exactly 1 platform row, found 0. Run the
  insert from this file's header step 3, then re-apply. (SQLSTATE P0001)`
  It ran inside `db push`'s per-migration transaction, so nothing partial landed:
  no `platform` table, `create_organization()` still present, `profiles.org_id`
  still `not null`.
- **Two CLI notes:** this CLI version defaults `db push`/`migration list` to the
  *local* stack and needs `--remote`; and `db query` now requires `--read-only` for
  selects or `--yes` for writes, which protects against exactly the half-applied
  migration that running a migration file raw would cause.

What is still required before `0011` can apply: create the proprietor's account
while public sign-up still works, then `insert into platform (id, owner_user_id)
values (1, '<uuid>')`, then `db push --remote`. Until then the invitation-only
model is documented, not in force.

## 0011 re-authored for two owners, then dry-run verified (2026-11-05)

Requirement change: the platform has **two** owners — `wellnesswithwritingale@gmail.com`
and `michaelnnamdi62@gmail.com` — with public sign-up still going away. So ownership
is a set (`public.platform_owners`), not a column, and the superseded single-owner
draft (`0011_platform_owner_invite_only.sql`) was deleted before it was ever applied.

New guards beyond the single-owner version, each verified by `begin; … rollback;`
against the live project (head + bootstrap + probes + §9 assertion):

| Guard | Probe result |
| --- | --- |
| owner set is a set | `is_platform_owner()` true for an owner; owner still reads 2 patients |
| no ownerless platform | deleting the last owner → `CANNOT_REMOVE_LAST_OWNER` |
| owner rows are append/delete-only | `update platform_owners set granted_at…` → `PLATFORM_OWNERS_ARE_IMMUTABLE` |
| owner removal needs a fresh second factor | `revoke_platform_owner()` at `aal1` → `STEP_UP_REQUIRED` |
| only owners grant the admin role | owner `assign_role(user, Admin-1)` ok; break-glass same call → `ADMIN_GRANT_OWNER_ONLY`; break-glass `invite_member(email,'admin')` → `ADMIN_GRANT_OWNER_ONLY` |
| break-glass can still run the clinic | `platform_can_manage()` true, `invite_member(email,'nurse')` ok (64-char token), `is_admin()` false |
| break-glass and ownership cannot merge | assertion + insert guard reject it |
| single-org platform | `create_organization(...)` → function does not exist |

Post-rollback state confirmed clean: no `platform`/`platform_owners` tables,
`profiles.org_id` back to `not null`, `create_organization()` present, nurse's
`disabled_at` restored, memberships still 6.

Blocker for applying it: **`wellnesswithwritingale@gmail.com` does not exist yet**
(only 6 accounts: 5 seeded + Michael). It must be created *before* public sign-up is
disabled, and `0011` §9 aborts if the owner set was never bootstrapped — so the
order is fixed, not optional.

## Invite-link model verified (2026-11-05)

Decision change: invitees must not receive a mailed password — GoTrue's native
**invite link** is used and they set their own. That un-deferred the Edge Function,
because creating an account with a password needs a service key and the app has none.

`0011` was re-authored around `assert_can_invite()` / `record_invitation()` /
`claim_invitation()` and dry-run end to end (rolled back; confirmed after: 6 accounts,
no `platform` tables, `invitations.user_id` absent, `invite_member()` and
`create_organization()` still present, `org_id` back to `not null`). A fake invitee was
created inside the transaction to exercise the full path:

| Probe | Result |
| --- | --- |
| `handle_new_user()` after an invite click | profile with `org_id=NULL verified=false` — no tenancy granted |
| owner `assert_can_invite('nurse')` | ok |
| owner `assert_can_invite('admin')` | `ADMIN_GRANT_OWNER_ONLY` |
| owner opens `Nurse-2` / `Admin-2` slot | ok / ok |
| break-glass opens an `admin` slot | `ADMIN_GRANT_OWNER_ONLY` |
| break-glass `assert_can_invite` | `FORBIDDEN` (it can manage members, not send invites) |
| `record_invitation` as a signed-in user | `SERVICE_ROLE_ONLY` |
| `record_invitation` with a non-owner actor | `INVITER_NOT_AN_OWNER` |
| `record_invitation` happy path | invitation row created |
| invitee `claim_invitation()` | `{org_id, role_key: nurse}` → org resolves, roles `nurse`, verified flips, 2 patients visible |
| `claim_invitation()` twice | `NO_PENDING_INVITATION` |
| `claim_invitation()` for an unrelated email | `NO_PENDING_INVITATION` |
| `create_organization()` | function does not exist |
| owner removal at `aal1` | `STEP_UP_REQUIRED` |
| owner row UPDATE | `PLATFORM_OWNERS_ARE_IMMUTABLE` |
| break-glass added as owner | `BREAK_GLASS_CANNOT_BE_OWNER` |
| deleting the last owner | `CANNOT_REMOVE_LAST_OWNER` |

Two defects the dry run caught, both fixed in the migration before it was finalised:
`create_role_instance()` still gated on `is_admin()`, which would have left break-glass
unable to staff a second nurse — now `platform_can_manage()`, with `admin` slots kept
owner-only; and the slot must be opened before a claim succeeds, otherwise
`claim_invitation()` fails `NO_FREE_ROLE_SLOT` (correct behaviour, easy to misread as a
bug — so the invitation flow must create slots deliberately).

`supabase/functions/invite/index.ts` is **authored but not deployed and not
type-checked** — there is no Deno runtime here. R-22 stays Mitigated, not closed, until
`0011` is applied, the function is deployed, and public sign-up is switched off.

## Group messaging threads authored and dry-run verified (2026-12-20)

`20261220120000_group_messaging.sql` was executed against
`zdtaludwhxnjutosrnvi` inside `begin; … rollback;` together with
`supabase/tests/group_messaging.sql`. Every assertion passed; a read-only probe
after the run confirmed `message_threads`/`thread_participants`,
`messages.thread_id`/`insert_seq`, the messaging RPCs and the admin
`messages.insert` grant were all absent from production, so the rollback held.

| Probe | Result |
| --- | --- |
| search: partial, case-insensitive name/email | matching members only, caller excluded |
| search: disabled or unverified member | not returned |
| search: no match | empty set, no error |
| broadcast scopes | `all` + one `role:<key>` per staffed role, live counts |
| direct send | one thread, participants only |
| repeat direct send, same pair | same thread id (continuity) |
| group send | one thread, all recipients see it |
| `role:<key>` broadcast | only that role's active members are participants |
| unknown/disabled recipient | `RECIPIENT_UNAVAILABLE` |
| no recipients and no scope | `NO_RECIPIENTS` |
| unknown broadcast scope | `INVALID_BROADCAST_SCOPE` |
| reply with recipients/scope | `THREAD_APPEND_ONLY` |
| direct `insert into messages` as `authenticated` | denied by RLS (policy dropped) |
| non-participant read / list / mark-read / reply | `FORBIDDEN` |
| lab broadcast visibility | lab member sees it, non-lab does not |
| same-transaction ordering | `created_at`, then `insert_seq` |
| admin `send_message` | succeeds (the reported failure is gone) |

R-30 tracked the remaining step; it is now closed: the migration was applied on
2026-12-20 with `supabase db query --remote --file` and recorded via
`supabase migration repair`, and the post-apply probes above were repeated on
the live schema (schema, RLS, grants, admin send permission).
