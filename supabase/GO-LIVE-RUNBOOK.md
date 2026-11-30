# Go-live runbook — apply 0007/0008 and switch the deployment to real auth

Date: 2026-10-26 · Owner: Michael · Read `docs/risk-register.md` first. The
identity and RLS defects (R-05, R-17, R-18, R-19) are closed and verified on the
cloud project; R-04, R-06, R-08, R-12, R-13, R-14 and R-15 are the reasons this
still must not hold real patient records.

> **Testing amendment (2026-11-27):** `0012_auto_approve_signups.sql` is authored to
> remove the administrator bottleneck. It auto-approves public clinical signups,
> creates active membership, and clamps Admin requests to reception. It was **applied
> on 2026-11-27** and migration history records `0012` remotely. There is no
> `/login/pending` route in the client. This intentionally reopens R-22/R-25 for
> testing and must be disabled or reversed before real PHI.

## Status on the cloud project (2026-10-26)

Sections 1–3, 5b, 6 and 7 are **done** on `zdtaludwhxnjutosrnvi`: `db push` applied
0007 then 0008 and then the 0009 fix, the schema is confirmed, the six gate probes
ran green, the seeded credentials are closed, and the production URL is live.
Sections 4 and 5 (MFA settings, one enrolled factor) and the ADR-0005 cutover are
**not done** — they are what stands between this project and a usable clinical
sign-in.

Everything here runs against a **Supabase project**, not the browser. The Supabase
CLI works from this machine through `npx supabase` for `link`, `migration list`,
`db push` and `db query` (no Docker, no password prompt); `db dump` does not,
because it shells out to a local `pg_dump` that isn't installed.

- [x] **Blocker cleared — `0009` applied.** Dry-running `approve_profile` (§5) hit
      `42883 function digest(text, unknown) does not exist` in
      `chain_audit_hash()`: pgcrypto lives in the `extensions` schema here, while
      the 0007/0008 functions pin `search_path = public`. Every `audit_log` insert
      failed, which took down `append_audit()` and with it `approve_profile`,
      `set_profile_access`, `set_profile_role`, `update_my_profile`,
      `create_invitation`/`accept_invitation` and the audited app actions (R-20).
      Applied 2026-10-26; the audit write now succeeds.
- [x] §5b **Seeded demo credentials closed (2026-11-03)** — four staff accounts
      revoked via `disabled_at`, `admin@www.clinic` retained as break-glass with an
      unknown password. Verified by impersonation probes.
- [x] §7 Vercel env vars set, `vercel.json` pushed (`npm run build`), and the
      production URL verified live 2026-11-03: real sign-in renders, no
      `StartupBlocked`, no demo banner or demo entry, and a bad credential returns
      GoTrue's own "Invalid login credentials" — so the anon key is inlined and the
      backend is genuinely reached.
- [ ] §4 **GoTrue URL configuration is wrong and breaks signup (R-23).** The live
      verification link redirected to `/wellnesswithwritingale.com` on the Supabase
      domain, which means the Site URL was saved as a bare domain without `https://`.
      Set Site URL + Redirect URLs to the absolute production URLs below before
      testing any signup path.
- [ ] §4 GoTrue: confirm **Confirm email = ON** and **TOTP = ON** in the
      Dashboard. Not verified from here — the CLI does not report auth settings.
- [ ] §5 First admin bootstrap + one enrolled TOTP factor. `auth.mfa_factors`
      currently has **0 rows** while `require_step_up_for_orders = true`, so no
      real session can author an order until a factor exists.
- [ ] §5c **Owner/admin account handover — procedure authored, not run.** The org
      owner is still `admin@www.clinic`, a disabled account that cannot act. Running
      §5c moves ownership + the Admin-1 instance to
      `michaelnnamdi62@gmail.com`; it is a postgres-bypass write (R-24) because
      `transfer_ownership()` needs a live admin session and an enrolled factor,
      neither of which exists.
- [x] §5 Approved the pending account: run as a verified admin,
      `select public.approve_profile('0cf4097a-8f37-406e-a984-bfb372e1fc9b','doctor')`
      — done 2026-10-26 for `michaelnnamdi62@gmail.com`. Impersonating the admin
      session with `set local role authenticated` + injected claims works, but note
      the actor recorded in `auth_events`/`audit_log` is whoever the claims name, so
      a real approval should come from a real admin session once the app can sign
      in.
- [ ] **ADR-0005 invite-only cutover — partially done.** `0010` is applied (2026-11-05):
      tenancy requires an active membership, so a self-signup already reads 0 rows.
      Remaining, strictly in this order:
      1. Create **both owner accounts** while public sign-up still works —
         `wellnesswithwritingale@gmail.com` does not exist yet.
      2. `supabase db push --remote` applies `0011_platform_owners_invite_only.sql`.
      3. Bootstrap the owner set (the migration aborts otherwise):
         `select set_config('app.identity_privileged','on',true);`
         `insert into public.platform_owners (user_id, granted_by) values ('<o1>',null),('<o2>',null);`
         `select public.set_break_glass_admin('<break-glass uuid>');`
      4. Deploy `functions/invite` with `INVITE_SERVICE_ROLE_KEY` and
         `INVITE_REDIRECT_TO`, then invite each owner their role instance.
      5. Disable public sign-up in GoTrue. **Step 1 must precede this one** — after
         it, only the Dashboard can create an account.
      6. Enrol TOTP for both owners (`revoke_platform_owner` and order authoring both
         require `has_recent_mfa()`).
      7. Client PR: `/signup` demo-only; complete the `?code=` invite exchange before
         deciding session state (with HashRouter the query lands on the path, so test
         it on the deployed origin); call `claim_invitation()` on sign-in when the
         profile has no membership; owner-only Members/Roles/Invites panel; a "no
         membership yet" screen.
      Without the owner bootstrap, `0011` aborts with
      `PLATFORM_OWNERS_BOOTSTRAP_REQUIRED` — that is the guard, not a failure. Note
      this CLI needs `--remote` on `db push`/`migration list`, and `db query` needs
      `--read-only` or `--yes`.

Two corrections to the procedure as written, learned by running it:

- `supabase db query --remote` is the practical way to run §6's probes without a
  psql client. It connects through the Management API using the login token, so no
  database password is needed. `supabase/db/check-*.sql` are the scripts that ran;
  they are gitignored scratch files, so re-create them from this section.
- Since v2.122 the CLI asks for confirmation before executing SQL remotely: pass
  `--read-only` for selects and `--yes` when you mean to write. `--linked` still
  works but prints a deprecation warning; use `--remote`.


Everything here runs against a **Supabase project**, not the browser. Nothing in
this repo can do it for you: there is no Postgres, Supabase CLI or Docker in the
development environment, so `0007` and `0008` have only ever been parser-checked.

## 0. Preconditions

- [ ] You know the project ref (Dashboard → Project Settings → Reference ID).
- [ ] The data in that project is **fake or staging data**. `0007`/`0008` are not
      written to be reversible in place; there is no down-migration.
- [ ] A restore path exists: `npx supabase db dump -f backups/pre-0007.sql`
      (needs `pg_dump`), or the accepted fallback — the seeded dataset is
      reproducible from `0003_seed.sql`.
- [ ] Nobody is mid-deploy on Vercel: `vercel.json` already builds production
      mode, so a push before section 7 is configured serves `StartupBlocked`.

## 1. Apply with the CLI (preferred — it records migration history)

Docker is only needed for `supabase start` / `db reset` (the local stack).
`link` and `db push` talk to the hosted project directly.

```bash
npx supabase login
npx supabase link --project-ref <ref>
npx supabase migration list
```

**Read `migration list` before pushing.** If 0001–0006 show as local-only — likely,
because this project was originally set up by pasting SQL into the Dashboard editor
— `db push` will re-run `0001` and abort on `create policy ... already exists`.
Mark them applied first:

```bash
npx supabase migration repair --status applied 0001..0006
npx supabase db push
```

Expected: `Applying migration 0007_www_registry_and_access_hardening`, then `0008`,
then ` Successfully type-checking` / `Finished supabase db push` with no errors.

## 2. Apply without the CLI (Dashboard → SQL Editor)

Run `migrations/0007_www_registry_and_access_hardening.sql` whole, then
`0008_identity_hardening.sql` whole, **in that order** (0008 depends on
`role_allows`, `forbid_mutation` and the registry tables from 0007). The
assertion blocks at the foot of both files are commented out, so pasting them
does not run any test SQL.

Then record the versions, or the next `db push` re-applies them:

```sql
insert into supabase_migrations.schema_migrations (version, name)
values ('0007','0007_www_registry_and_access_hardening'),
       ('0008','0008_identity_hardening')
on conflict (version) do nothing;
```

## 3. Confirm the schema landed

```sql
select column_name from information_schema.columns
 where table_schema='public' and table_name='profiles'
 order by column_name;
-- expect: disabled_at, requested_role, verified, role, org_id, ...

select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and proname in
   ('has_recent_mfa','approve_profile','set_profile_access','register_www_client',
    'role_allows','accept_invitation');   -- expect 6 rows
```

## 4. GoTrue settings (Dashboard, not SQL)

- [ ] **Authentication → URL Configuration — this is broken right now.** A bare
      `wellnesswithwritingale.com` Site URL makes GoTrue redirect to
      `https://zdtaludwhxnjutosrnvi.supabase.co/wellnesswithwritingale.com`, which
      returns `{"error":"requested path is invalid"}`. Use absolute HTTPS URLs:
      - Site URL: `https://wellnesswithwritingale.com`
      - Redirect URLs: `https://wellnesswithwritingale.com/` and
        `https://wellnesswithwritingale.com/**`
      - Optional Vercel origin: `https://meridian-health-ehr.vercel.app/**`
      - Optional local dev: `http://localhost:5173/**`
      Keep production to the exact origin. The router is `HashRouter`, so the link
      must land on `/` and let GoTrue append its `#access_token=…` fragment — a
      path-based `/confirm` URL does not exist in a single-file build and would 404.
      `signUp()` already sends `emailRedirectTo` from `window.location.origin`, but
      GoTrue **silently drops** a redirect that is not on this allowlist and falls
      back to Site URL, so setting the allowlist is the fix and the code alone does
      nothing.
      Verify after saving: run a real signup on the deployed site, open the mail, and
      confirm the link returns to `https://wellnesswithwritingale.com/#access_token=…`.
      After `0012` is applied, the confirmed tester should reach sign-in and then the
      dashboard with their selected clinical role; Admin is assigned separately (R-25).
- [ ] `INVITE_REDIRECT_TO` must be set on the `invite` Edge Function to the same
      origin, or ADR-0005 invitations inherit the localhost Site URL too.
- [ ] Authentication → Email Templates: paste the bodies from
      `supabase/email-templates/` — all six entries, not just Confirm signup. That
      folder's README maps each file to its Dashboard entry, its subject line, and
      whether this app actually sends it today (four do not). The Dashboard holds the
      only live copy, so edit the repo file and paste it there.
- [ ] Authentication → Providers → Email: **Confirm email = ON**. A session
      without a confirmed email is not a supported state (ADR-0003).
- [ ] Authentication → Multi-Factor Auth: TOTP ON, issue `aal2` on verify.
- [ ] Rate limiting left at GoTrue defaults. The client's doctor-code lockout is
      UX only — do not describe `auth_events` as a server-side login lockout.

## 5. Bootstrap the first admin, then one TOTP factor

No verified admin exists yet, so the first grant must be direct SQL (from the
`0008` header). After that, roles go through `approve_profile()`.

```sql
update public.profiles set role='admin', verified=true
 where id = (select id from auth.users where email='<admin email>');
```

Then enrol a factor for that admin. The supported path is in-app: sign in at AAL1,
open **Settings → Two-factor authentication → Set up → Start enrolment**, scan the
QR (or type the setup key), and confirm the 6-digit code. An enrolled-but-unconfirmed
factor satisfies nothing, so abandoning the wizard leaves the account exactly as
before. Only fall back to the console if the app itself cannot sign in:

```js
const { data, error } = await supabase.auth.mfa.enroll({ issuer: 'WWW EMR' });
// scan data.totp.qr_code with an authenticator, then:
const ch = await supabase.auth.mfa.challenge({ factorId: data.id });
await supabase.auth.mfa.verify({ factorId: data.id, code: '123456' });
```

Do not skip this. `require_step_up_for_orders` defaults ON, so an org with no
enrolled factor cannot author orders. The escape hatch is deliberately narrow:

```sql
-- SQL editor only: the guard passes when auth.uid() is null, and client roles
-- cannot write this column without a recent MFA entry.
update public.organizations set require_step_up_for_orders = false where slug='www';
```

Using it re-opens R-19; record that in `docs/risk-register.md`.

## 5b. Close the seeded demo credentials — mandatory once the URL is production

`0003_seed.sql` puts five staff accounts on the project sharing a password that is
printed in this repo. While the deployment served the demo build that was inert;
as soon as `vercel.json` builds production mode it is a working credential on a
public clinical URL. Confirm the exposure before acting:

```sql
select p.email, left(u.encrypted_password, 12)
  from public.profiles p join auth.users u on u.id = p.id
 order by p.email;
-- every seeded row shows the same prefix as the hash committed in 0003_seed.sql
```

Then revoke the clinical staff and neutralise the admin without deleting history:

```sql
update public.profiles set disabled_at = now()
 where email in ('doctor@www.clinic','nurse@www.clinic','lab@www.clinic','reception@www.clinic')
   and disabled_at is null;

-- generated inside the statement: nobody keeps the new password
update auth.users
   set encrypted_password = extensions.crypt(
         encode(extensions.gen_random_bytes(24), 'hex'), extensions.gen_salt('bf', 10)),
       updated_at = now()
 where id = (select id from public.profiles where email = 'admin@www.clinic');
```

`extensions.` qualification is not decoration — the same pgcrypto-in-`extensions`
layout that caused R-20 bites anything that calls `crypt`/`gen_salt`/`digest`
unqualified.

Verify by impersonation, the same way as §6: the revoked account must give
`current_org_id() IS NULL` and 0 patients, and a live account must still read its
rows. Write `access_changed` rows into `auth_events` and `audit_log` so the
revocation is evidence, not folklore.

To use the break-glass admin again, set a new password in Dashboard →
Authentication → Users; there is deliberately no known value.

## 5c. Hand the organisation's owner/admin account to `michaelnnamdi62@gmail.com`

Asked for 2026-11-13. The owner/admin today is `admin@www.clinic`: seeded with
`role='admin'` at `migrations/0003_seed.sql:35` and adopted as
`organizations.owner_user_id` by `0010`'s backfill (`0010:351-359`, expected state
recorded at `0010:1092`).

The audited path cannot run. `transfer_ownership()` (`0010:927-971`) demands
`is_org_owner()` from a live admin session **and** `has_recent_mfa()`.
`admin@www.clinic` was revoked via `disabled_at` in §5b with its password replaced
by a value nobody holds, so `current_org_id()` is NULL and the RPC raises
`FORBIDDEN`; and `auth.mfa_factors` still has **0 rows** (§5), so it would raise
`STEP_UP_REQUIRED` even from a working admin session.

This is therefore a privileged SQL-editor write — the same narrow escape hatch §5
already sanctions for `require_step_up_for_orders`, with the same consequence: it
bypasses a step-up control, and that is recorded as **R-24** rather than left as
folklore.

This is **not** the break-glass identity. `platform.break_glass_user_id` belongs to
`0011`, which is unapplied; break-glass stays `admin@www.clinic`, and it keeps its
Admin-1 assignment on purpose because ADR-0005:113-114 expects it to assign
non-admin roles during a recovery.

`supabase/db/transfer-owner-to-michael.sql` is the annotated copy; that directory
is gitignored, so the statements below are the tracked source. Run as one batch,
read the final select, then commit.

```sql
begin;

create temp table _h on commit drop as
select o.id            as org_id,
       o.owner_user_id as old_owner,
       (select p.id from public.profiles p
        where lower(p.email) = 'michaelnnamdi62@gmail.com') as new_owner
  from public.organizations o
 where lower(o.slug) = 'www' and o.status = 'active';

-- Refuse rather than half-do it: a null owner makes current_role_keys() return {}
-- for everyone and the org unmanageable.
do $$
declare v record;
begin
  select * into v from _h;
  if not found                 then raise exception 'ORG_NOT_FOUND';      end if;
  if v.new_owner is null       then raise exception 'TARGET_NOT_FOUND';   end if;
  if v.new_owner = v.old_owner then raise exception 'ALREADY_THE_OWNER';  end if;
  if exists (select 1 from public.profiles p
              where p.id = v.new_owner
                and (not p.verified or p.disabled_at is not null)) then
    raise exception 'TARGET_NOT_VERIFIED_AND_ACTIVE';
  end if;
  if not exists (select 1 from public.org_memberships m
                  where m.user_id = v.new_owner and m.org_id = v.org_id
                    and m.status = 'active') then
    raise exception 'TARGET_NOT_AN_ACTIVE_MEMBER';
  end if;
end;
$$;

insert into public.org_role_instances (org_id, role_key, slot_no, label)
select h.org_id, 'admin', 1, 'Admin-1' from _h h
on conflict (org_id, role_key, slot_no) do nothing;

insert into public.role_assignments (org_id, membership_id, role_instance_id, assigned_by)
select h.org_id, m.id, i.id, null
  from _h h
  join public.org_memberships m    on m.org_id = h.org_id and m.user_id = h.new_owner
  join public.org_role_instances i on i.org_id = h.org_id
       and i.role_key = 'admin' and i.slot_no = 1 and i.status = 'active'
 where m.status = 'active'
on conflict do nothing;

update public.organizations o
   set owner_user_id = h.new_owner
  from _h h
 where o.id = h.org_id;

select public.sync_legacy_profile(h.new_owner) from _h h;

-- The RPC writes this evidence itself; this path has to write it by hand.
insert into public.auth_events (org_id, user_id, event, detail)
select h.org_id, h.new_owner, 'ownership_transferred',
       jsonb_build_object('from', h.old_owner, 'to', h.new_owner,
                          'mechanism', 'sql-editor-as-postgres',
                          'reason', 'transfer_ownership() unusable: current owner '
                                    || 'disabled, no TOTP factor enrolled')
  from _h h;

insert into public.audit_log (org_id, actor_id, action, entity, entity_id, detail)
select h.org_id, null, 'update', 'organizations', h.org_id::text,
       jsonb_build_object('owner_user_id', h.new_owner,
                          'previous_owner_user_id', h.old_owner,
                          'granted_role_key', 'admin')::text
  from _h h;

select o.slug, po.email as owner_email,
       (select array_agg(distinct ri.role_key)
          from public.role_assignments ra
          join public.org_memberships m     on m.id = ra.membership_id
          join public.org_role_instances ri on ri.id = ra.role_instance_id
         where m.user_id = o.owner_user_id and ra.revoked_at is null) as owner_roles
  from public.organizations o
  join public.profiles po on po.id = o.owner_user_id
 where lower(o.slug) = 'www';

-- commit;   only after that row says michaelnnamdi62@gmail.com
```

What the result means:

- `owner_user_id` → Michael. `current_role_keys()` unions `'admin'` for the owner
  outright (`0010:258-259`), so authority follows the ownership flip immediately;
  the Admin-1 assignment is what makes it durable, visible and revocable on its own
  row.
- Michael keeps his doctor assignment. ADR-0005:52-54 says ownership is orthogonal
  to role and he retains clinical access, so `owner_roles` is expected to read
  `{doctor,admin}`.
- `profiles.role` is only the legacy cache (`0010:285-286`) and no policy reads it.
  `sync_legacy_profile()` picks the lowest `slot_no` active assignment, and doctor
  and Admin-1 are both `slot_no = 1`, so the cached value is a tie — do not read it
  as the authority.
- Nothing revokes `admin@www.clinic`'s Admin-1 row. While it is `disabled_at` it
  grants nothing.

Then verify by impersonation the way §6 does it, before declaring it done:

```sql
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"0cf4097a-8f37-406e-a984-bfb372e1fc9b","role":"authenticated","aud":"authenticated","aal":"aal1"}';
select public.is_admin(), public.current_org_id(), count(*) from public.patients;
reset role; rollback;
```

Expect `is_admin() = true`, a non-null org, and Michael's own patient count
unchanged from before. Re-run with `admin@www.clinic`'s uuid: still NULL / 0 rows.

Reversal is the same shape — repoint `owner_user_id` and
`update public.role_assignments set revoked_at = now()` for the Admin-1 row, with
its own audit rows. Be honest about what that buys: returning ownership to
`admin@www.clinic` restores a state that cannot act at all, which is the reason
this handover is worth doing.

## 6. Gate checks — these four decide whether the apply passed

Supabase's SQL editor runs as `postgres` and bypasses RLS, so impersonate the app
role inside a transaction. Repeat per case:

```sql
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"<uuid>","role":"authenticated","aud":"authenticated","aal":"aal1"}';
select count(*) from public.patients;
reset role; rollback;
```

| # | Check | Expected |
| --- | --- | --- |
| 1 | Unverified account (`verified=false`), or after `select public.set_profile_access('<uuid>', false)` | `select count(*) from patients` → **0**, no error. Fail-closed means filtered, not denied |
| 2 | As that user: `update public.profiles set role='admin' where id=auth.uid()` | `42501` — select-only policy, and the `guard_profile_mutation` trigger blocks it even under a future policy |
| 3 | Order insert at `aal1` vs a fresh TOTP session (`aal2` + recent `totp` in `amr`) | insert fails `42501` at `aal1`; succeeds at `aal2` |
| 4 | `select public.current_org_id()` for a member of org A, then read patients | only org A rows; `current_org_id()` is null for unverified/disabled |

The `aal2` case cannot be reached with a plain `set local request.jwt.claims`,
because the timestamp has to be current — build the claims with `set_config`:

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub','<uuid>','role','authenticated','aud','authenticated',
    'aal','aal2','amr', json_build_array(json_build_object(
      'method','totp','timestamp', floor(extract(epoch from now())))))::text, true);
insert into public.orders (patient_id,name,type,detail,priority,status,ordered_at)
 values ((select id from public.patients limit 1),'Runbook probe','Laboratory',
         'aal2 step-up check','Routine','Pending',now())
 returning id, name;
rollback;
```

Note the column values: `orders.type` is constrained to
`Medication|Laboratory|Imaging|Referral|Nursing` and `priority` to
`Routine|STAT|Urgent` — a probe that violates a CHECK constraint looks like a
pass for the wrong reason. RLS violations surface as `42501`.

Also run the RLS-matrix recipes at the foot of each migration (nurse cannot insert
an order, lab cannot read notes, reception cannot read labs, no role may delete a
visit, `anon` sees nothing), plus:

```sql
insert into public.audit_log (org_id, action) values (null,'x');  -- permission denied: RPC only
select public.redeem_share('bogus');                              -- throws INVALID_SHARE
```

## 7. Point the deployment at the project

Order matters: env **before** push.

1. Vercel → project → Settings → Environment Variables (Production):
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (**anon only — never
   service_role**), `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`. Do not set
   `VITE_APP_MODE` (unset resolves `vite build` to production).
2. Push `vercel.json` (`buildCommand: npm run build`, already set locally).
3. Load the deployed URL: it must show the real sign-in screen, **not**
   `Application not started` and **not** the demo banner. Then sign up an account,
   confirm the email, and sign in — after `0012` the tester must reach the dashboard
   with their selected clinical role and no approval wait.

A `StartupBlocked` page after step 3 means the env vars were missing at *build*
time — Vite inlines them, so a redeploy is required, not a restart.

## 8. If something fails halfway

There is no down-migration. `0007`/`0008` replace policies, triggers and
`handle_new_user`, so a partially applied state is not a state anyone should
debug under time pressure. Restore the section 0 dump, or forward-fix in the
project that has only fake data. Do not hand-edit the applied SQL to "undo" a
policy — re-apply from the file.
