# Setup and weekly operation

> **Cutover order (read first).** Nothing here is live yet. The current public site still serves learner names, emails,
> phones and the old admin password until the new version is deployed and the old data is purged.
> 1. Create the Supabase project, apply the schema, disable sign-ups, create users, make admins (steps 1-5 below).
> 2. **Before deploying**, open the OLD site (github.io) in the browser that holds weeks 2-4 and note them; they exist only in that
>    browser's storage and can only be imported from that same address while the old version is up. Easiest: deploy the new
>    version to a different address first, or export from the old site's console. The Import button reads the old storage key on the
>    origin where it runs, so it must run on the same origin as the old site.
> 3. Fill `config.js`, then deploy. Deploying with the placeholder `config.js` shows a "not connected" banner and no data.
> 4. Check which branch GitHub Pages serves (Settings > Pages; the repo has both `main` and `gh-pages`) and deploy that one.
> 5. Run `node scripts/verify-deployment.mjs` (anon key only) against the real project, then purge git history (last section).

The dashboard is a static site (GitHub Pages) plus a free Supabase project that stores the weekly versions.
Learner details never live in this repository.

## One-time setup (about 15 minutes)
1. Create a free project at supabase.com. Note the **Project URL** and the **anon public key** (Project Settings > API).
2. Apply the schema: install the Supabase CLI, run `supabase link --project-ref <ref>` then `supabase db push`
   (or paste `supabase/migrations/20261209000000_init.sql` into the SQL editor and run it).
3. Turn off public sign-ups in the Auth settings (the setting is usually called "Allow new users to sign up"; the exact menu path may differ by dashboard version). Then run `node scripts/verify-deployment.mjs` to prove it: it should report sign-up refused and learner rows unreadable.
4. Authentication > Users > Add user: create an account for each administrator and each person who may see learner details.
5. Make the administrators admins (SQL editor):
   `insert into public.admins select id from auth.users where email in ('admin1@org.org');`
6. Put the Project URL and anon key in `config.js` (the anon key is public by design; never use the service_role key).
7. In GitHub: Settings > Pages > deploy from `main`. The `.github/workflows/keepalive.yml` workflow already uses the public URL and key (no setup), a twice-weekly API ping meant to keep the free project from pausing
   (Supabase says free projects pause after a week of inactivity but does not say what counts as activity, so verify after a quiet week).
   GitHub also disables scheduled workflows in repositories with no recent activity: re-enable it under Actions if that happens.
8. Signed-in admins: open Version Snapshots > **Import from this browser** on the device that holds the old versions (once).

## Who sees what
- Not signed in: aggregate KPIs and charts only. Learner names, emails and phones are hidden.
- Signed in: also the learner directory. Administrators: also Admin Data Ops (upload, publish, rename, delete).
All of this is enforced by the database (row level security), not by the page.

## Weekly update
1. In the Google Sheet, export the `Wxx_DA_Summary_mmdd` tab as CSV (check first that the tab has no active filter). Cybersecurity has finished and is no longer uploaded.
2. Dashboard > sign in > Admin Data Ops. Drop both files. The week label fills from the file name.
3. Check the Registered numbers (the master lists), read any validation messages, click **Parse & Update Dashboard**.
   The version is published for everyone on every device immediately.
Older weeks: Version Snapshots > open a version (your view only) or **Publish for everyone** to roll back.

## Rules (source of truth: the Google Sheet formula)
Data Analytics: highest class reached decides. Levels 1 to 4 (WALX_C#1, DA-1, PF-1, DA-2) are Off Track; level 5 and up
(PF-2, DA-3, DA-4, DA-5, PF-3, PF-4, PF-5) are On Track. Activated when level >= 1 or the tracker shows enrolment active.
The dashboard displays Status and Activation exactly as exported and warns when a row contradicts this rule.
Cyber Security: finished programme. Its final figures are fixed in `js/cs-final.js` (registered, onboarded, activated, on track, off track, graduates). Edit that file once and redeploy; no weekly update.

## Google Sheet fixes (outside this repo)
- Checked in the live Sheet (2026-12-09): the W26 DA Summary formula uses open ranges (`A2:A`, `AC2:AC`), so the 999-row limit is not a problem. The old export's cached values were from an earlier formula version.
- W21 to W23 point at a `Cleaned_1103` tab that does not exist and show identical totals; W2 reads the W1 tab.
- Keep one rule (the W26 mapping) in a single named range instead of copying it into every weekly tab.

## Backups and limits (Supabase free plan, per supabase.com/pricing)
500 MB database, 50,000 monthly users, unlimited API requests, **no automatic backups**, projects pause after 1 week idle
(restorable from the dashboard within a year). Use **Export backup** (Version Snapshots) after each weekly publish.

## Local development
`supabase start` then copy the printed URL and anon key into `config.local.js` (not committed; in this setup edit config.js locally and do not commit it) and serve the folder with any static server.

## Before making the repository safe
The repository history still contains learner data from earlier commits (spreadsheets, CSVs, seed file). Purge it with
`git filter-repo` and force-push only after agreeing it with the team; rotate nothing in the page, as no secret remains in it.


## Cybersecurity final learner list

The finished Cybersecurity programme keeps a fixed learner list in the `cs_final` table (signed-in users only). It was loaded once in the
SQL Editor from the final W12 Summary sheet and is never updated by the weekly upload. The fixed headline figures are in `js/cs-final.js`.

## Backups (free plan has none)

Use **Version Snapshots > Export backup** to download a backup file whenever you want one. Keep those files somewhere private: they contain learner details.
