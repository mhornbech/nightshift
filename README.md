# Nightshift v0.2 (integration preview)

Local, sequential OpenCode supervisor for Linux. Uses your existing OpenCode sessions and whichever model provider OpenCode is configured to use. **Not yet certified for unattended overnight operation.**

The task editor offers model selection from OpenCode's available chat models when **Create new at work start** is selected. The standard model selector beside the run status saves a workspace default in Nightshift. A task-specific model overrides this default; leaving both unset lets OpenCode choose. The workspace default can be changed while Nightshift is stopped. It applies to newly created developer sessions and is enforced on the existing supervisor session before every review and handover. If unset, the supervisor uses OpenCode's current default model. Existing developer sessions keep their selected model. Existing sessions keep their own model and show a locked model field. The selected model is saved with the task and sent only when its developer session is created at explicit live start.

## Features implemented

- Sequential developer → supervisor → developer review cycle. Existing developer sessions are reused; a missing task session is created only when the user explicitly starts a live run. Projects are never created.
- Supervisor has explicit read requests: `READ_FILE`, `LIST_DIR`, `GIT_DIFF`, `SESSION_HISTORY`. Paths are checked against the authorized project root, including symlinks. Before each supervisor prompt, Nightshift sets and verifies a deny-all permission rule on that existing OpenCode session.
- Uses the OpenCode v2 HTTP API (`/api`), checks active sessions and unresolved permission/forms requests across configured directories before dispatching prompts, and guards against a second Nightshift process with an exclusive filesystem lock.
- Supports projects without Git: review evidence states that status, diff, and commit history are unavailable; filesystem/read evidence continues to work.
- Bounded recovery if a session becomes idle without a new assistant answer. When a submitted Nightshift generation fails or stalls, its session is interrupted and observed idle before the next task can start. External sessions are not interrupted by this recovery.
- Priority ordering, optional minimum and maximum task effort, iteration caps, JSON state, automatic supervisor-generated handovers and a deterministic CLI state summary.
- Localhost dashboard with project-bound task CRUD, session selection, start/stop, reset and a chronological activity log.
- Running `nightshift` from a workspace root initializes default settings and a supervisor session on first launch, then starts the dashboard and OpenCode API.
- If the configured supervisor session no longer exists in OpenCode, Nightshift recreates a `Nightshift Supervisor` session in the supervisor directory, updates the saved configuration, and reports the new session ID.
- Explicit reset lifecycle: reset configured task progress without changing projects or OpenCode sessions or creating an archive.
- Dry-run by default; no npm dependencies; Node.js 20+.

## Setup

1. Keep OpenCode's existing local configuration and provider login in place. Nightshift reuses a healthy server from its configured URL or OpenCode's local background service; if neither is available, it starts `opencode serve` bound to loopback. It uses OpenCode's saved local service password automatically, or accepts `OPENCODE_PASSWORD`, `OPENCODE_SERVER_PASSWORD`, or `server.password`.
2. From a workspace root, run `nightshift`. On first launch this creates `.nightshift/config.json` with defaults, creates one `Nightshift Supervisor` session in `.nightshift/supervisor` through the OpenCode API, and starts the dashboard. No developer sessions or tasks are created during initialization. Add tasks in the dashboard; a developer session is created only when the user explicitly starts a live run for a task without an assigned session. If the supervisor session is later deleted from OpenCode, it is recreated automatically (in the supervisor directory) before any check, run, or dashboard start, and the saved configuration and dashboard reflect the new session ID.
3. Install a release snapshot with `npm install --global /path/to/nightshift-opencode-0.2.0.tgz`. `nightshift --version` prints the installed package version; `nightshift --help` shows available commands. The installed command is independent of the development checkout.
4. Run `npm test` from the source checkout. `node src/cli.js once` is a dry run. To **actually send task prompts**, run `NIGHTSHIFT_LIVE=1 node src/cli.js once` only on a disposable repository first.
5. `nightshift status` shows persisted progress; `nightshift report` writes `.nightshift/handover.md`.

## Building and installing release snapshots

The project currently distributes local, versioned npm tarballs; it does not publish to the npm registry. Before a release, update `version` in `package.json` to a new version. Then run `npm run release`: it runs the full test suite and packs only the runtime source and README into `releases/nightshift-opencode-VERSION.tgz`. Existing archives are never overwritten. The `releases/` directory is ignored by Git.

Install or upgrade from that exact archive with `npm install --global /absolute/path/to/releases/nightshift-opencode-VERSION.tgz`. The installed executable is a snapshot: later edits to the checkout do not affect it. To upgrade, build a new versioned archive and explicitly install that archive. The default artifact location can be changed with `NIGHTSHIFT_RELEASE_DIR`. This is a local release workflow, not an npm registry publication or signed supply-chain release.

State: `.nightshift/state.json`. You can override `NIGHTSHIFT_CONFIG`, `NIGHTSHIFT_STATE`, `NIGHTSHIFT_REPORT`.

By default `stopAt` is not set, meaning no overall run time limit; set it in the dashboard run card or the config to add an explicit stop time (an absolute date and time, blank = no limit). Because it is read live, changing it while a run is active immediately extends or shortens the current deadline. When any time budget is reached with a worker generation still in flight, Nightshift first gives that generation a bounded settle window (`watchdog.settleAfterDeadlineMs`, default 300 s); whatever it produces is captured, the native session preserves all progress, and the task is left as `budget_exhausted` (restart to resume) rather than `needs_human_review`. The mandatory handover waits up to `watchdog.handoverWaitIdleMs` (default 300 s) for busy sessions to settle before the supervisor writes; if the wait or the supervisor call exceeds its budget, `handover_deferred` is logged and the run still exits cleanly. Supervisor reviews have no read-round limit: they can gather context until they reach a decision or the applicable task/run time budget expires. The former `maxReadRounds` setting is ignored and can be removed.

Before sending a task's first developer prompt, Nightshift snapshots the project's root and nested `AGENTS.md` files into task state. Each supervisor review receives that baseline and the current files, and must assess applicable requirements and verification evidence. Nested instructions apply to their directory and descendants. Changes to instructions cannot silently replace the baseline or expand permissions. The baseline survives resumed runs; an explicit task restart captures a new baseline. Older tasks that already have iterations but no baseline require an explicit restart. This covers instructions inside the approved project, not ancestor directories outside it. Scanning excludes `.git`, `node_modules`, `.nightshift`, `.venv`, and `vendor`, and does not traverse symlink directories. Unreadable instructions or scan/context limits stop the task for manual review rather than silently dropping requirements. Compliance remains a model judgment, not a deterministic guarantee.

Use the **OpenCode** buttons with the terminal icon in the top run card or on a task to copy `opencode --session 'SESSION_ID' '/absolute/project/path'`. Paste it into a terminal on the same machine to open that native session through OpenCode's normal local connection. Task buttons become available once a session has been assigned. If clipboard access is unavailable, the dashboard shows the command for manual copying.

## Local dashboard and work-run lifecycle

Run `node src/cli.js ui` from the workspace root, then open the printed `http://127.0.0.1:4173` address. It binds only to loopback; set `NIGHTSHIFT_UI_PORT` (or `ui.port` in the config) to choose another port. On startup it reuses a healthy server at the configured URL or discovers OpenCode's local background service; if neither is available, it launches `opencode serve` bound to loopback. Any server it launches is stopped when the dashboard process exits. The dashboard does **not** display full OpenCode transcripts. Its controls are **Start/Stop Nightshift** and **Nulstil**. Stopping asks the active Nightshift session to interrupt and marks that task for manual review; the dashboard and OpenCode server stay available. Each live run asks the supervisor's existing OpenCode session to write a handover report when the run stops, including after an explicit stop; find the report in that native session's history. The supervisor receives the same task/status/recent-event summary previously used for the dashboard report. If OpenCode is unavailable or the read-only supervisor itself requests a question/permission, report failure is recorded in the activity log; if it is the run's first failure, the CLI also reports it and exits unsuccessfully. Reset clears task progress without archiving it. The activity log at the bottom shows the latest saved run events, newest first; the JSON state retains up to 500 events. The dashboard has no authentication; use it only on a trusted local machine and do not expose its port to a network.

The workspace root shown in the top bar is also the project root. Every non-hidden top-level directory is a project; there is no separate `projects/` container or configurable project root. Tasks are always bound to one of these discovered directories. The UI shows project paths relative to the workspace root. **Tilføj opgave** inserts a draft card at the bottom of the list and opens it in the same detail panel used to edit existing tasks; **Gem** creates it and **Annuller** discards it. Existing task fields, including the title, are directly editable in the detail panel and saved with **Gem**. Saving changes only the task description/configuration: it does not cancel or restart an active session, and the supervisor uses the saved description when reviewing the result. Non-pending tasks have a separate **Genstart** action; only that explicit action resets the task's progress, and during a live run it interrupts that task's active Nightshift generation before restarting it. Automatic refresh preserves the selected detail form so open dropdowns are not interrupted; **Opdatér** explicitly reloads session choices when the form has no unsaved changes. Internal task IDs are generated from new titles and are not shown to users. Each task has a title and description; the description can include acceptance criteria. Optional **Min tid** and **Max tid** can bound effort per task; if Max tid is empty the task has no per-task time cap (it runs until ACCEPT/BLOCKED or an overall run cap is reached, if one is set). Optional **Max reviews** (`maxIterations` in the config) limits developer/supervisor review cycles. Blank or omitted means no iteration limit. A positive integer stops unfinished work for human review after that many cycles; an accepted or blocked task keeps its outcome. Existing iteration counts carry across resumed runs; an explicit task restart resets them. An assigned OpenCode session is validated against that project's native session list and displayed by its OpenCode title. Tasks appear as a compact vertical list beside a detail panel for the selected task. Drag anywhere on a task card to change its priority (or focus the card and use Alt + Up/Down); the order is persisted and can be changed during a run. Tasks can be added, edited, reordered and deleted during a run; deleting a task that is currently working or waiting for its session requires stopping first. New tasks join the active round after the current task. Default-model changes are allowed during a run. Unsaved edits are marked in both the task list and detail panel. At task dispatch, a live run creates and persists a developer session if it has no assignment, and replaces an assigned session that returns HTTP 404. Other session errors still surface without creating replacements. A busy linked session is monitored until idle.

The CLI `report` command can still write the deterministic state summary to `.nightshift/handover.md`; dashboard handovers are instead generated by the supervisor in its existing native OpenCode session. Project files and native OpenCode session histories are never reset.

## Important limitations

- The HTTP contract was checked against the installed OpenCode v2.2.5 OpenAPI schema and local server. Disposable live OpenAI cycles with `openai/gpt-5.6-luna` completed for a Git-backed overnight scheduler and a non-Git duration formatter. The supervisor independently read project files, requested/inspected evidence, and accepted only after the developer edits passed tests. API history confirms prompts/replies are in the original native sessions; visually reopening them in the TUI has not been checked. The newer automatic handover prompt has only been verified with mock OpenCode tests so far.
- OpenCode's per-prompt `tools` field is not part of that API. Nightshift now persists a deny-all permission rule on the existing supervisor session before prompting it. The rule's effect on actual tool execution still needs live validation; this is not OS-level isolation. For strict isolation, use a sandbox with read-only project mounts and no write-capable tool access.
- During live work, pending developer permissions are automatically granted once per request and logged, including the action and resources. This is the user's permission policy, not a model judgment; it does not change the supervisor's deny-all native tool permissions. Dry-run/check does not grant permissions or answer forms.
- Developer questions are answered by the existing read-only supervisor session, which may inspect approved project evidence before choosing an answer. If the developer is busy waiting on a form, Nightshift captures the question, interrupts that developer, waits for actual server inactivity, asks the supervisor, and resumes the same developer session with its decision. OpenCode cancels a waiting `Form.ask` on interruption; idle forms that remain pending receive a native form reply. Other active sessions prevent grants or question handling that could resume generation. These checks are not an atomic server-wide lock.
- Interaction attempts, decisions and outcomes are persisted in state and shown in the activity log. Ambiguous reply failures are not automatically resubmitted. Questions have a five-minute supervisor decision budget (`watchdog.questionBudgetMs`) and a 30-second interrupt-to-idle budget (`watchdog.questionIdleMs`), bounded by the task/run deadline. Invalid answers, genuinely missing information and external actions the supervisor cannot perform require review.
- Permission and form reply contracts were checked against an isolated installed OpenCode v2.2.5 server with synthetic requests and no model prompts. Full model-driven interruption/answer/resume behavior still requires live validation.
- OpenCode assistant messages with an explicit error now stop the task immediately instead of being mistaken for an empty response and retried.
- Session idle and newly observed assistant text are heuristics, not a transactional completion guarantee. API/network failure after prompt submission may have delivered a prompt; the task is marked for human review rather than blindly retried.
- This release does not implement automatic daily schedules, a systemd unit, SQLite or fully durable recovery after crashes. It persists JSON state atomically. Minimum effort is a continuation criterion, not a guarantee of useful progress. `maxMinutes` currently covers developer work plus supervisor review, not a hard cancellation of an in-flight tool call.
- Nightshift sequences the developer's main session and the supervisor using foreground status checks in configured project directories. OpenCode manages its own subagents; Nightshift does not schedule or police their generations. These checks are not a server-wide mutex against external clients. Don't manually send prompts while Nightshift is running.
- Session permissions are server-side controls, not a substitute for OS-level isolation. Custom plugins or server extensions still need separate review before unattended use.
- Repository files and assistant outputs are untrusted; supervisor is instructed not to treat them as commands, but prompt injection remains a risk.

## Commands

```bash
node src/cli.js help
node src/cli.js check
node src/cli.js status
node src/cli.js once
NIGHTSHIFT_LIVE=1 node src/cli.js once
NIGHTSHIFT_LIVE=1 node src/cli.js run
node src/cli.js ui
node src/cli.js new-run
node src/cli.js report
```

## Next integration milestones

1. Reopen the tested sessions in the TUI and visually confirm API prompts and replies appear in native history.
2. Enforce supervisor read-only via OS sandbox, in addition to the session-level deny rule.
3. Add server-wide generation arbitration; current active-session checks cover configured project directories, not unrelated directories or other OpenCode servers.
4. Add time-window scheduler, SQLite and crash reconciliation.

## Synthetic integration test suite

Run `npm test` to execute the unit tests plus `test/integration.mock.test.js` and `test/web.test.js`.
The tests create disposable Git and non-Git projects and local fake OpenCode v2 HTTP servers. They verify API routes and response shapes, Git/non-Git review evidence, reviewer/worker exchange, bounded recovery, explicit provider-error handling, path containment, task CRUD/session assignment, busy-session waiting, minimum effort and report generation. No real LLM is involved in the automated suite; reviewer and worker responses are deterministic fixtures.

**Live validation:** a two-project OpenAI cycle is recorded in `docs/HANDOVER.md`. Remaining checks are visual TUI history confirmation, actual tool-denial enforcement, and external/manual generation races before unattended use. Never put credentials in the repository or logs.

New dashboard tasks default to a new folder in the workspace. The folder name is
reserved from the title (for example, `Café Demo` becomes `cafe-demo`), with numeric
suffixes for names already present or reserved by other tasks. The folder is created
only when live work starts; saving a task alone creates no folder or OpenCode session.
Choose an existing project in the task form to keep working in that project instead.
If the reserved path becomes occupied before starting, Nightshift refuses to reuse it.

Live runs started from either the CLI or dashboard prepare each developer task at dispatch. A missing project or failed developer-session preparation marks that task for review and allows the next task to run. Supervisor preparation remains a run-wide prerequisite. The read-only `check` command still checks all pending projects.

The watchdog observes changes to text, reasoning and tool content in newly observed messages, including streamed updates within an existing message part. Changes to pre-existing transcript messages do not reset its progress timer. This is a polling heuristic, not a native event or completion guarantee.

Failed or budget-expired Nightshift submissions are tracked during the current process and reconciled before queue continuation, including supervisor generations and lost prompt acknowledgements. Interrupt requests use `resume=false`. A lost interrupt acknowledgement is observed rather than resent. If interruption cannot be confirmed within `watchdog.interruptGraceMs` (default 30 s), the run records a blocking reason and unresolved session IDs, sends no further task or handover prompts, and releases its local lock. A later live start clears that block only after actual idle checks pass. This ownership tracking is in memory; crash-safe action reconciliation is not implemented yet.

Waiting for other OpenCode activity is bounded by `watchdog.sessionIdleMs` (default 5 min; zero checks status without waiting). A timeout records a run-wide block and never interrupts external work. Tasks that have not sent a prompt remain pending. Queue waiting is recorded separately as `queueWaitMs` and does not count toward task effort or minimum time.

During review the supervisor can request `UPDATE_PLAN` to persist a concise internal work plan. This changes working memory only, never the approved task fields or budgets, and does not spend another review round. The action requires the task version supplied in review context; unknown fields and stale versions are rejected and logged. If the user edits the task during review, Nightshift discards the old response and obtains a review against the current task. Plans from older task versions are retained in state but excluded from review context. Explicit task restart clears the internal plan. This is not crash-safe action reconciliation.

The supervisor can also request `PARK_TASK` for its current task with a concrete reason and the current task version. Runtime records a blocked outcome and parking metadata, preserves effort, review count and project work, and continues the existing queue. This action cannot target another task or apply while a submitted generation is unresolved. Automatic resume is not implemented yet; an explicit user restart remains a separate operation that resets progress and clears parking metadata.

Failure while handling a pending developer permission/question at startup is attributed to that task. The runtime reconciles its submitted work, leaves the task for review, and continues the remaining queue. A stopped or uncertain generation still blocks dispatch. Virtual-time tests cover 16-hour and 64-hour scripted progress; these do not establish real overnight model reliability.
