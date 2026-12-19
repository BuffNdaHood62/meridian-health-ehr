# pages/ — route screens

## Purpose
One file per route in `src/App.tsx`. Screens read through `src/data/api.ts`, which resolves the fake record set ONLY in demo mode and throws in a production build with no backend — pages never fetch on their own and must not re-add a mock fallback.

## Ownership
- Screen files may be edited freely; keep one screen = one file.
- Routes are registered ONLY in `src/App.tsx` — don't add routing here.

## Local Contracts
- `Dashboard.tsx` - "Wellness with Writingale" header (`WwwLogo`), subtitle "Good <dayPart>, <firstName>". No KPI cards and no hospital admission, bed-occupancy, priority-client or appointment metrics. The body is the unified `IntakeWizard` (`src/components/intake/IntakeWizard.tsx`): Identify client (hard gate, stable beneficiary id) -> Demographics (optional fields, N/A flags, autosave on blur/Next via `saveIntakeDemographics`) -> Clinical (in-memory draft, derived age band, required findings/status/vitals validation) -> Consent (`ConsentSection`, inline missing items block Next) -> Review & Commit (single atomic `commitIntake` with idempotency key). In demo mode it writes browser-local stores only; production without a backend fails closed. NO reviews list - privacy; committed visits/reviews surface only on Clients + the access-restricted Medical History.
- `MedicalHistory.tsx` — gated behind `<CodeGate pageKey="history" page="Medical History" />`; merges Dashboard reviews as "Medical Review" timeline events.
- `Clients.tsx` — unified Clients module at `/clients` (legacy `/patients` and `/beneficiary-records` redirect here). Month → folder → client → clinical visits + reading history (health measurements plus vitals recorded during clinical visits). Server data comes from `src/data/beneficiaryRecords.ts` RPCs with no mock fallback; in demo mode it renders browser-local WWW visits grouped by month/facility/client read-only. Server entitlements and folder sessions are authoritative; UI capability flags only hide actions.
  - `CodeGate` is a per-page, per-session **view lock** (SHA-256 of the doctor code in localStorage, unlock audited as `unlock`), not encryption of the underlying data — the record still sits in the client store. Keep gate labels "access-restricted".
- `Messages.tsx` — folder counts derived from message read state; keep empty states rendered. Times via `formatDateTime`. Compose is a modal (`Modal.tsx`); reading a message opens a centered popup (replaces the old side-by-side pane) so mobile stays single-column. Composed messages are `sent: true` and land in the Sent folder.
- `Login.tsx` — email/password form (`loginWithEmail`) plus "Enter Demo Workspace", which routes to `/demo`; both the divider and the button are gated on `DEMO_MODE`, so a backend-configured build offers no demo entry at all (`/demo` stays reachable by URL and says the accounts are disabled). `loginWithEmail` resolves to `{error, next}`; `next` is `mfa` (→ `/login/mfa`) or `app`. Demo credentials are checked client-side against `www-accounts` in localStorage (`verifyCredentials` in `users.ts`); with Supabase configured the GoTrue adapter is used instead. Read `useAuth().mode` for copy, not `isSupabaseConfigured`.
  - **Copy rule for this screen and Signup/Settings/Sidebar/CodeGate:** describe only what runs. No "encrypted", "HIPAA", "SOC 2", "HITRUST", "audited", "securely", or invented usage stats (ADR-0002, root AGENTS.md). The `hidden lg:flex` marketing panel is where these survived longest — check it at desktop width.
- `DemoPicker.tsx` — public `/demo`: role radio list (44px rows), access lists derived from `ROLE_ROUTES`, `login(userId)` is async. With a backend configured it shows an amber notice because the Supabase adapter refuses demo role sign-in.
- `LoginMfa.tsx` — `/login/mfa`, only valid in `password_ok` (password accepted, AAL1). Six-digit TOTP → `verifyMfa()`; cancel signs out. Any other state redirects (active → `from`, anonymous/expired → `/login`). Never render the app from this state.
- `Signup.tsx` — name/email/role/password. Public signup auto-approves the selected role in demo and Supabase testing, **including Admin** (testing-only, via `20261211165040_allow_admin_signup.sql` superseding the 0012 clamp; reverse before real-PHI/public deployment). If GoTrue requires email confirmation and returns no session, the form asks the tester to confirm their email and sign in. There is no waiting-approval route.
- `Settings.tsx` — session/account view. **No batched save.** There is deliberately no "Save changes" button: every control on the page either writes through the adapter or is marked as not built, so a header button would promise a write with no transport behind it. If you add a control, it must save itself or wear a `Not in this build` badge — do not reintroduce a batch button. **Two-factor authentication and Change password are real** and go through `useAuth()` → the adapter (`checkMfa`, `enrollMfa`, `verifyMfaEnrollment`, `changePassword`); never call `supabase.auth.mfa` or `updateUser` from a page. The panel lists only *verified* factors, explains that GoTrue issues no TOTP recovery codes, and in demo mode states plainly that no second factor can exist there — the demo adapter refuses rather than pretending. Changing a password re-authenticates with the current one, so the copy says the session drops back to password-only and will ask for a code again. **Default chart tab is real** and device-local via `src/utils/preferences.ts`; the note under the card says so, and `saveDefaultChartTab` returning false prints the storage refusal instead of success. Biometric / trusted-devices / high-contrast / all three notification switches render `Not in this build` badges (no contrast stylesheet, no email transport, no push service), because a switch that silently does nothing tells a clinician a control protects them; the one notification row that does work — critical alerts in the top-bar bell — says `Working`. "Photo upload is not in this build." replaces the dead "Change photo" button. The "Activity Log" card reads real counts from `listAudit()` and says plainly that demo events are browser-local, not a compliance trail.
- `ShareView.tsx` — public route `/share/:token`; one-time token → read-only record sheet; invalid/expired/consumed → "Link unavailable".

## Work Guidance
- Reuse `src/components/ui/*` primitives and `cn()` before writing local markup variants.
- Tone/color mapping for vitals lives in `src/utils/format.ts` (`toneTextClass`) — reuse, don't re-branch per page.
- Mobile: touch targets ≥44px (`.tappable` util or `min-h-[44px]`); bottom nav handles primary nav under `lg`.
- Mark simplifications with `ponytail:` comments.

## Verification
- `npx eslint src/pages/<file>` + targeted `tsc --noEmit` on changed files (repo-wide runs time out here; see root AGENTS.md).
- `npm run test` must stay green.

## Child DOX Index
- None (flat directory).
