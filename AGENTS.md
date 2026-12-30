<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Restaurant OS - Development Workflow Rules

These rules preserve the owner's workflow for changes to Restaurant OS. Follow them together with the Next.js instructions above and all higher-priority safety requirements.

### Git and deployment

- Work directly on the existing `main` branch. Do not create a feature branch, worktree, or pull request unless the owner asks.
- Keep each change narrowly scoped. Do not stage or commit unrelated modified or untracked files.
- After completing a change, summarize what changed and give the exact Git commands to stage only the relevant files, commit, and push to `origin main`. Do not commit or push unless the owner explicitly asks.
- Pushing to `main` triggers a Vercel deploy. Never claim deployment succeeded until Vercel's deployment status confirms it.
- Do not change Vercel settings, environment variables, domains, or deployment configuration unless the owner asks.

### Supabase and SQL

- Before proposing database changes, inspect the relevant migrations, schema, policies, triggers, and functions. Distinguish checked-in SQL from SQL actually applied to a Supabase project.
- Never edit an existing migration file that may already be applied. Always create a new timestamped migration file in `supabase/migrations/`.
- Creating new additive, non-destructive migration files is allowed without asking. Prefer additive changes that preserve existing data and behavior.
- Before any SQL or migration is run against production, show the exact SQL and its expected effects, then wait for the owner's explicit approval of that specific action. Approval to write SQL is not approval to run it.
- Destructive or data-changing operations on production (drop, truncate, delete, update, backfill, archive, restore, finalize) need explicit approval of that exact operation. For the first archive or delete run, produce a read-only dry-run report first and require separate approval to execute.
- For large, risky, or destructive migrations, recommend the owner take a backup first. Otherwise do not bring up backups.
- Never claim a migration or query was applied, or that a database check passed, unless it actually ran against the identified target and succeeded.

### Code changes, checks, and reporting

- Read the applicable project and framework instructions before editing. For Next.js, follow `node_modules/next/dist/docs/` as required above.
- Make the smallest complete change that meets the request. Do not modify application code, database state, Supabase settings, or Vercel settings during an inspection-only task.
- When a change touches a database table, column, function, or shared type, search the whole project for every place that uses it and update all affected code.
- Run checks appropriate to the change: lint and TypeScript for touched code, plus tests when the change affects business logic. Report the exact checks run and their results. Never claim unrun checks passed.
- Preserve unrelated user changes. Inspect `git status` before staging. Never use destructive cleanup or reset commands to discard user work.
- Final report (keep it short): changed files, behavior, what was verified, and a clear separation of local code evidence from live production evidence.

### Production safety

- Treat production as live customer data. Read-only inspection is permitted when requested. Production writes require explicit approval.
- Never expose secrets, passwords, access tokens, or private environment-variable values in chat, logs, commands, or screenshots. When checking configuration, report only whether a value is configured.
- Do not manually invoke a scheduled production endpoint if it can cause writes or deletions. Use the configured scheduler and its logs unless the owner explicitly authorizes a safe invocation.
- Be precise about what is implemented, deployed, enabled, and actually executed. A successful build or deployment does not prove a production migration, scheduler, environment variable, or background job is operational.

### Efficiency

- Work efficiently. For small tasks inspect only directly relevant files, and do not re-read files or repeat successful commands without reason.
- Do not ask confirmation for routine, reversible coding decisions. Implement straightforward tasks directly.
- Break large tasks into focused stages and avoid lengthy progress reports.
- Exception: for database or shared-code changes, scanning for all usages is required, because correctness, security, and data integrity come before speed.

### Responsive scaling and adaptive layout

- Every page and component must work on phones, tablets (portrait and landscape), laptops, and desktops.
- Reuse the responsive tokens and primitives in `src/app/globals.css` (`--layout-gutter`, `--layout-content-max`, `--layout-touch-target`, `.ros-responsive-container`, `.ros-responsive-grid`, `.ros-touch-target`). Keep layouts mobile-first and follow the project's Tailwind CSS 4 conventions.
- Prefer fluid sizing (`clamp`, `minmax`, `min`, `max`, `fit-content`) and flexible Grid/Flexbox over fixed widths or heights. Add `min-width: 0` / `min-height: 0` where nested children must shrink, and assign scrolling to the intended region.
- Keep data tables readable with all columns, inside their own horizontal scroll region. Prevent page-level horizontal overflow.
- Preserve existing theme tokens, typography, spacing, routes, permissions, and business behavior. Do not fix mobile by globally shrinking the desktop UI.
- Touch controls need practical hit areas (`.ros-touch-target`) without distorting dense desktop controls.
- For new or materially changed UI, check layout at phone, tablet, laptop, and desktop sizes when a browser or preview is available. If it is not available, say the layout was not visually verified instead of claiming it was.