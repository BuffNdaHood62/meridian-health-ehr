# meridian-health-ehr — EHR front-end SPA (demo mode today, production-gated)

Tech stack pins: React 19, Vite 7 (+ vite-plugin-singlefile), TypeScript 5.9, Tailwind CSS 4 (via @tailwindcss/vite), react-router-dom v7 (HashRouter), Vitest 3, ESLint 9 flat config, Node 24.

## Local Environment
- Windows / git-bash host. Use absolute paths (`/c/Users/Michael/meridian-health-ehr`).
- Repo-wide `npm run lint` and `npm run typecheck` can time out in this GUI environment; when they do, fall back to targeted checks on changed files (`npx eslint --ext tsx <file>`, `npx tsc --noEmit -p .`) and report the timeout as the blocker.
- Flat-config ESLint rejects old flags; use `npx eslint <file>` style invocations.
- No Postgres or Docker here. The Supabase CLI works through `npx supabase` against the linked project (`migration list`, `db push`, `db query` all ran without a password prompt), so migrations CAN be applied and verified from this machine — but `db dump` needs `pg_dump`, which is not installed, so take a restore point from the Dashboard or accept that the seed is reproducible. `supabase login` cannot run in this non-TTY shell; the user runs it in a real terminal.
- Build outputs a single self-contained HTML file (`vite-plugin-singlefile`).

## Run Modes (read before touching data code)
- `src/env.ts` resolves `VITE_APP_MODE`: explicit value wins, else `vite dev` → `demo`, `vite build` → `production`.
- `npm run build` = **production mode**: no backend env ⇒ the app refuses to boot (`StartupBlocked`) and `src/data/api.ts` throws rather than serving `mockData`. Never "fix" that by re-adding a mock fallback.
- `npm run build:demo` = demo artifact (fake data + banner + watermarked prints). This is what clinics preview.
- `.env.demo` is committed on purpose (no secrets); `.env.example` is the real contract.
- Gates key on the **mode**, never on "is a backend configured" — a demo build has no backend either. `demoFallback()` in `src/data/api.ts` is the canonical shape; `src/data/api.test.ts` is the regression guard for it.
- `vercel.json` builds the **production** artifact (`npm run build`), not the demo bundle. The Vercel project must have `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set at build time (and `0007`/`0008` applied); without them the deployment boots to `StartupBlocked` by design. Never set `VITE_APP_MODE=demo` in the Vercel project. Clinics preview the demo with `npm run build:demo` locally or via `.env.demo`.

## Identity (read before touching auth, profiles or RLS helpers)
- Supabase GoTrue is the identity provider. TOTP (AAL2) is the second factor. `CodeGate` is a per-screen view lock, never a factor (ADR-0002, ADR-0003).
- The client has an explicit identity state machine: `anonymous | password_ok | active | step_up_required | expired` (`src/identity/state.ts`). Adapters (`src/identity/demo-adapter.ts`, `src/identity/supabase-adapter.ts`) own the mechanism; pages only consume `useAuth()`. Do not collapse this back into `isAuthenticated: boolean` — that is what hid MFA and pending states.
- `profiles` is read-only to clients. Role, verification and org writes go through RPCs (`0008`, then `assign_role`/`claim_invitation` after `0010`/`0011`); never add an UPDATE/INSERT policy to `profiles`. Testing migration `0012` auto-approves clinical signup roles, but public signup must never honor `admin` metadata.
- Beneficiary records use explicit per-user `record_entitlements`; an existing clinic role does not grant access. Admins have implicit full access and grant viewer/health_staff access. Protected folders additionally require a server-verified bcrypt unlock session bound to the GoTrue session and folder password version.
- Any helper that answers "who is this?" (`current_org_id`, `is_admin`, `role_allows`, `role_can`) must require `verified and disabled_at is null`. `current_org_id()` returning null is the fail-closed floor every policy relies on.
- Server-side step-up = `has_recent_mfa()` (AAL2 + recent totp/webauthn amr). Live on the cloud project since 2026-10-26, with `require_step_up_for_orders = true` and **zero TOTP factors enrolled**. The app no longer has an Orders screen or route step-up gate; the database rule remains for direct orders-table writes if a future caller is added. Enrolment lives in Settings → Two-factor (Supabase adapter only; the demo adapter refuses and says why). The client's doctor-code lockout is UX only; do not describe `auth_events` as covering failed password attempts.
- An inactive/revoked Supabase profile is signed out by the adapter on sight and reported as a sign-in error. There is no waiting-approval route; `0012` removed the approval requirement for testing signups on 2026-11-27.
- Email link hosts come from the GoTrue **Site URL** unless the request names `emailRedirectTo` (signup does, in `supabase-adapter.ts`). GoTrue **silently drops** a redirect that is not on its Redirect URLs allowlist and falls back to Site URL — so the Dashboard values in `supabase/GO-LIVE-RUNBOOK.md` §4 are the fix, not the code (R-23: a localhost Site URL mailed real signups a dead link). Keep the redirect at the origin root: `HashRouter` means GoTrue appends `#access_token=…`, and a path-based `/confirm` route does not exist in a single-file build. Do not add a `VITE_APP_URL` — `window.location.origin` is the same fact without a second source of truth.
- Target provisioning model (ADR-0005, **not yet live**): platform ownership is a SET —
  `public.platform_owners` (wellnesswithwritingale@gmail.com, michaelnnamdi62@gmail.com) —
  never a role, never grantable by an admin, never equal to the break-glass identity, and
  the last owner cannot be removed. Access begins with an owner's email invite:
  `supabase/functions/invite` (the only holder of the service key) sends a GoTrue invite
  link, the person sets their **own** password, and `claim_invitation()` attaches membership
  + role on their next sign-in. Never generate a password and mail it. Single organisation,
  so `create_organization()` is dropped. Testing migration `0012` was applied on 2026-11-27
  and auto-approves public clinical signups into the first clinic; invite-only access remains
  unapplied and must not be described as live.

## Global Work Rules
- Shortest working diff wins. No speculative abstractions.
- Bug fix = root cause, not symptom; grep callers before editing shared helpers.
- Mark deliberate simplifications with `ponytail:` comments naming ceiling + upgrade path.
- Durable change records → `Documentation.md`. Decisions → `docs/adr/`. Open risks → `docs/risk-register.md` (keep R-IDs current; it is the required risk analysis for any real-PHI go-live).
- This is a demo with fake data: never add real PHI to any file. Never claim a control the code doesn't implement (no "encrypted", "HIPAA", "SOC 2", "HITRUST", "audited" in UI copy unless the mechanism exists).
- `src/utils/**` may not import `src/data/mockData` (ESLint boundary) — pure logic takes data from its caller.

## Verification
- `npm run test` — Vitest unit tests (env/cn/format/wwwRecords/users/identity). Fast, primary gate.
- `npm run lint`, `npm run typecheck` — see Local Environment caveats.
- `npm run build` AND `npm run build:demo` — both must pass before shipping (CI runs both).
- `npm run audit` — dependency advisories (6 open, 2 critical, all build-toolchain; see risk register R-10).
- **Before claiming a data-layer or screen-level change works, load `dist/index.html` in a browser and look at the dashboard.** Tests, `tsc` and lint do not execute `src/data/api.ts` — the broken demo fallback passed all three. Check the built artifact, not the dev server: only `dist/` carries the mode resolution.

## Architecture (high level)
- `src/App.tsx` — all routes, HashRouter, `RequireAuth` wraps the app layout.
- `src/main.tsx` — startup gate; mounts `StartupBlocked` instead of the app in production mode with no backend.
- `src/env.ts` / `src/config.ts` — mode contract + derived flags (`DEMO_MODE`, support contacts).
- `src/auth.tsx` — AuthProvider/useAuth/RequireAuth. The state machine is `src/identity/state.ts`; `src/identity/{demo,supabase}-adapter.ts` sit behind `src/identity/adapter.ts`, so pages never see GoTrue or localStorage. UI branches on `useAuth().mode`, not env guesses. `auth-doctor.tsx` = per-page, per-session doctor-code view gate (a UX control, not encryption — see ADR-0002).
- `src/lib/supabase.ts` / `src/data/api.ts` — the backend path (`requireBackend`, `demoFallback`) and Patient assembly; `src/data/mockData.ts` is a demo/test fixture, not a fallback.
- `src/data/beneficiaryRecords.ts` / `src/pages/Clients.tsx` — unified Clients module at `/clients`: month → folder → client → clinical visits and measurements. All server reads/writes go through SECURITY DEFINER RPCs; there is no mock fallback. The page requires an explicit server entitlement and a separate folder unlock session for protected records. Legacy `/patients` and `/beneficiary-records` routes redirect here.
- `src/pages/Messages.tsx` / `src/data/api.ts` — threaded secure messaging. Client never inserts into `messages`: `send_message()` is the only write path (direct/group/broadcast/reply), reads go through `list_message_threads`/`list_thread_messages` with participant-only RLS, and recipient search/broadcast scopes come from server RPCs so only messageable accounts are exposed. `20261220120000_group_messaging.sql` was applied to `zdtaludwhxnjutosrnvi` on 2026-12-20 and recorded in remote history (R-30 closed).
- `supabase/migrations/` — schema + RLS source of truth. **0001–0010 are applied to project `zdtaludwhxnjutosrnvi` (0007–0009 on 2026-10-26, 0010 on 2026-11-05)**; the gate checks in `supabase/GO-LIVE-RUNBOOK.md` §6 passed. `0008` requires `0007`; `0009` is a required forward fix, not optional — 0007/0008 call `digest()`/`gen_random_bytes()` under `search_path = public`, and hosted pgcrypto lives in `extensions`, so without it every audit write fails. `0010` (memberships, role instances, `role_permissions`, invitation lifecycle — ADR-0004) is **applied**: tenancy and authorisation now resolve through `org_memberships`/`role_assignments`, and `profiles.org_id`/`role` survive only as a cache written by `sync_legacy_profile()`. `0011_platform_owners_invite_only.sql` (two platform owners, invite-only provisioning — ADR-0005) is **authored and aborts on purpose** until the owner set is bootstrapped: `PLATFORM_OWNERS_BOOTSTRAP_REQUIRED`. The second owner account (`wellnesswithwritingale@gmail.com`) does not exist yet. `0012_auto_approve_signups.sql` was applied on 2026-11-27: public clinical signups now receive immediate verified membership while Admin requests are clamped to reception. `20261129205352_student_health_records.sql` and its two forward fixes were applied on 2026-11-29: explicit entitlements, monthly folders, bcrypt unlock sessions, measurements and append-only audit RPCs are live. `20261130081832_generalize_beneficiary_records.sql` renamed those objects to beneficiary/record terminology on 2026-11-30; row checksums, RPC grants and the rolled-back SQL harness verified the change. `20261207204634_unify_clients_clinical_visits.sql` bridged WWW registry visits into folder-based clinical visits. `20261218090000_consent_gated_clinical_writes.sql` and `20261219100000_unified_intake.sql` were **applied transactionally on 2026-12-19** and recorded in remote migration history: they add required-consent gating for visit/measurement RPCs plus the unified-intake beneficiary demographics, search/create, autosave and atomic `commit_intake` RPCs. `20261219130000_count_visit_vitals_as_readings.sql` was applied the same day. `20261220120000_group_messaging.sql` was **applied on 2026-12-20** with `supabase db query --remote --file` and recorded with `migration repair`: message threads/participants, `messages.thread_id`/`insert_seq`, the messaging RPCs, the admin `messages.insert` grant and the removal of `messages_write` are live. `20261220150000_fix_intake_search_alias.sql` was applied the same day, fixing the `search_intake_beneficiaries` alias error that the Dashboard intake search surfaced on every load. `0011` remains intentionally unapplied, so `db push` is still not the procedure for this project; apply future forward migrations with `supabase db query --file` and record them with `migration repair` until the `0011` bootstrap question is resolved. For any other project, run `supabase migration list` before assuming what is applied - never improvise the procedure.
- `src/pages/` — one file per route screen (child DOX).
- `src/components/layout/` — AppLayout/Sidebar/Topbar/nav (nav.ts is the sidebar source of truth). AppLayout owns one overlay-sidebar state; the sidebar never pushes content, and its dimmed blurred backdrop appears at every breakpoint when open.
- `src/components/ui/` — presentational primitives (Avatar, Badge, Card, PageHeader, StatCard, CodeGate, ErrorNote, Modal).
- `src/components/charts/Charts.tsx` — hand-rolled SVG charts (no chart lib).
- `src/utils/` — pure logic: recordExport.ts (print/email of a client record — DOM-built + audited), wwwRecords/demographics/appointments/labEntries/medicalReviews (demo localStorage stores), audit.ts, crypto.ts, format.ts, cn.ts; colocated `.test.ts` where logic matters.
- `src/types.ts` — every domain type. Change types here first, nowhere else.

## Child DOX Index
- `src/pages/AGENTS.md` — route screens
- `src/data/AGENTS.md` — mock data source of truth
- `src/utils/AGENTS.md` — pure logic + CDS rules
- (No child docs for `components/` or config files — scaffolding-level.)
