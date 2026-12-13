<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Restaurant OS — Permanent Development Workflow Rules

These project rules preserve the owner's requested workflow for changes to Restaurant OS. Follow them together with the Next.js instructions above and all higher-priority safety requirements.

### Git and deployment workflow

- Work directly on the existing `main` branch for routine application changes. Do not create a feature branch, worktree, or pull request unless the owner explicitly asks for one.
- Keep a requested change narrowly scoped. Do not stage, commit, or include unrelated modified or untracked files.
- After completing an authorized code change, summarize what changed and provide the exact Git commands needed to stage only the relevant files, commit, and push to `origin main`. Do not commit or push unless the owner explicitly asks you to do so.
- Pushing an authorized commit to `main` is the normal deployment trigger. Vercel deploys from the connected GitHub production branch automatically; never claim deployment succeeded until the Vercel deployment status confirms it.
- Do not change Vercel project settings, environment variables, domains, or deployment configuration unless the owner specifically requests that change.

### Supabase and SQL approval

- Inspect the relevant migration, schema, policies, triggers, functions, and existing project state before proposing database changes. Distinguish checked-in SQL from SQL actually applied to a Supabase project.
- Prefer additive, non-destructive migrations that preserve existing production data and behavior. Never reset, recreate, truncate, or delete production data as a routine fix.
- Before any production SQL or migration is run, show the exact SQL or migration file and explain its expected effects. Wait for the owner's explicit approval of that specific production database action. Approval to inspect or prepare SQL is not approval to execute it.
- Never run archive, restore, finalize, backfill, update, or delete operations against production unless the owner explicitly approves that exact operation. For a first archive/delete run, produce and review a read-only dry-run report first and require separate explicit approval before execution.
- Do not create Supabase backups or ask the owner to create one unless the owner requests a backup.
- Never claim a migration or query was applied, or a database check passed, unless it actually ran against the identified target project and returned success.

### Code changes, checks, and reporting

- Read the applicable project and framework instructions before editing. For Next.js, follow the guide in `node_modules/next/dist/docs/` as required above.
- Make the smallest complete change that meets the request. Do not modify application code, database state, Supabase settings, or Vercel settings during an inspection-only task.
- Run only checks appropriate to the change and authorized by the user and applicable higher-priority instructions. Do not add new test files or broaden test scope unless requested. Report the exact checks run and their results; do not claim unrun checks passed.
- Preserve unrelated user changes. Inspect `git status` before staging; never use destructive cleanup or reset commands to discard user work.
- In the final report, identify the changed files, explain the behavior, state what was verified, and clearly separate local code/config evidence from live production evidence.

### Production safety

- Treat production as live customer data. Read-only inspection is permitted when requested; production writes require explicit approval as specified above.
- Do not expose secrets, passwords, access tokens, or private environment-variable values in chat, logs, commands, or screenshots. When checking configuration, report only whether a value is configured and, for non-secret feature flags, whether it matches the required value.
- Do not manually invoke a scheduled production endpoint if it can cause writes or deletions. Use the configured scheduler and its logs for verification unless the owner explicitly authorizes a safe invocation.
- Be precise about what is implemented, deployed, enabled, and actually executed. A successful code build or deployment does not by itself prove a production migration, scheduler, environment variable, storage object, or background job is operational.

## FAST EXECUTION AND EFFICIENCY RULES

1. Work efficiently and avoid unnecessary analysis.
2. For small tasks, inspect only directly relevant files.
3. Do not repeatedly scan the entire project.
4. Do not reread files already inspected unless necessary.
5. Avoid unnecessary planning for straightforward changes.
6. Do not ask for confirmation for routine, reversible coding decisions.
7. Implement straightforward tasks directly.
8. For large tasks, break work into focused stages.
9. Run only relevant tests, plus essential TypeScript checks.
10. Avoid unnecessary full builds when a smaller relevant check is sufficient.
11. Do not repeat commands that have already succeeded unless something changed.
12. Do not generate lengthy progress reports.
13. Never sacrifice correctness, security, data integrity or existing functionality for speed.
14. Preserve all existing AGENTS.md instructions.

## Responsive Scaling and Adaptive Layout Standards

- Every page and UI component must work on phones, tablets in portrait and landscape, laptops, and desktop monitors.
- Reuse the responsive layout tokens and primitives in `src/app/globals.css` (`--layout-gutter`, `--layout-content-max`, `--layout-touch-target`, `.ros-responsive-container`, `.ros-responsive-grid`, and `.ros-touch-target`). Keep layouts mobile-first and use the project's Tailwind CSS 4 conventions.
- Prefer fluid sizing (`clamp`, `minmax`, `min`, `max`, and `fit-content`) and flexible Grid/Flexbox layouts over arbitrary fixed widths or heights. Add `min-width: 0`/`min-height: 0` where nested layout children need to shrink, and assign scrolling to the intended content region.
- Keep data tables readable and preserve their columns; place wide tables in their own horizontal scroll region. Prevent page-level horizontal overflow and ensure forms and controls fit their parent.
- Preserve existing theme tokens, typography, spacing language, routes, permissions, and business behavior while adapting layout. Do not solve mobile layout by globally shrinking or zooming the desktop UI.
- Ensure touch controls have practical hit areas, using `.ros-touch-target` where appropriate without distorting dense desktop controls.
- Verify new or materially changed UI at representative phone, tablet, laptop, and desktop viewport sizes, including orientation changes where relevant. Check overflow, clipped content, controls, tables, and independent scroll regions before considering the UI complete.
