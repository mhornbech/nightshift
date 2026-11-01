# Nightshift v0.2 (integration preview)

Local, sequential OpenCode supervisor for Linux. Uses your existing OpenCode sessions and whichever model provider OpenCode is configured to use. **Not yet certified for unattended overnight operation.**

## Features implemented

- Sequential developer → supervisor → developer review cycle. Existing developer sessions are reused; a missing task session is created only when the user explicitly starts a live run. Projects are never created.
- Supervisor has explicit read requests: `READ_FILE`, `LIST_DIR`, `GIT_DIFF`, `SESSION_HISTORY`. Paths are checked against the authorized project root, including symlinks. Before each supervisor prompt, Nightshift sets and verifies a deny-all permission rule on that existing OpenCode session.
- Uses the OpenCode v2 HTTP API (`/api`), checks active sessions and unresolved permission/forms requests across configured directories before dispatching prompts, and guards against a second Nightshift process with an exclusive filesystem lock.
- Supports projects without Git: review evidence states that status, diff, and commit history are unavailable; filesystem/read evidence continues to work.
- Bounded recovery if a session becomes idle without a new assistant answer. Busy sessions without progress are **not** automatically interrupted.
- Priority ordering, optional minimum and maximum task effort, iteration caps, JSON state, automatic supervisor-generated handovers and a deterministic CLI state summary.
- Localhost dashboard with project-bound task CRUD, session selection, start/stop, reset and a chronological activity log.
- Explicit reset lifecycle: reset configured task progress without changing projects or OpenCode sessions or creating an archive.
- Dry-run by default; no npm dependencies; Node.js 20+.

## Setup

1. Keep OpenCode's existing local configuration and provider login in place. The dashboard reuses a healthy server from the configured URL or OpenCode's local background service; if neither is available, it starts `opencode serve` bound to loopback. It uses OpenCode's saved local service password automatically, or accepts `OPENCODE_PASSWORD`, `OPENCODE_SERVER_PASSWORD`, or `server.password`. If Nightshift starts a server without a supplied password, it generates one in memory. You never need to copy it to the browser.
2. Run Nightshift from the workspace root, with `.nightshift/` outside individual project repos. Ensure you already have a supervisor OpenCode session in a dedicated Nightshift directory. Developer sessions can be selected in the UI or created at explicit live-run start for tasks without one.
3. Copy `examples/config.example.json` to `.nightshift/config.json`; set relative supervisor/project directories and existing session IDs. Paths are resolved from the workspace root. A task may omit its developer session; the dashboard creates that session only when you start a live run.
4. Run `npm test`.
5. Try `node src/cli.js once` (dry-run). To **actually send prompts**, run `NIGHTSHIFT_LIVE=1 node src/cli.js once` on a disposable repository first.
6. `node src/cli.js status` shows persisted progress; `node src/cli.js report` writes `.nightshift/handover.md`.

State: `.nightshift/state.json`. You can override `NIGHTSHIFT_CONFIG`, `NIGHTSHIFT_STATE`, `NIGHTSHIFT_REPORT`.

## Local dashboard and work-run lifecycle

Run `node src/cli.js ui` from the workspace root, then open the printed `http://127.0.0.1:4173` address. It binds only to loopback; set `NIGHTSHIFT_UI_PORT` (or `ui.port` in the config) to choose another port. On startup it reuses a healthy server at the configured URL or discovers OpenCode's local background service; if neither is available, it launches `opencode serve` bound to loopback. Any server it launches is stopped when the dashboard process exits. The dashboard does **not** display full OpenCode transcripts. Its controls are **Start/Stop Nightshift** and **Nulstil**. Stopping asks the active Nightshift session to interrupt and marks that task for manual review; the dashboard and OpenCode server stay available. Each live run asks the supervisor's existing OpenCode session to write a handover report when the run stops, including after an explicit stop; find the report in that native session's history. The supervisor receives the same task/status/recent-event summary previously used for the dashboard report. If OpenCode is unavailable or the supervisor has a pending question/permission, report failure is recorded in the activity log; if it is the run's first failure, the CLI also reports it and exits unsuccessfully. Reset clears task progress without archiving it. The activity log at the bottom shows the latest saved run events, newest first; the JSON state retains up to 500 events. The dashboard has no authentication; use it only on a trusted local machine and do not expose its port to a network.

The workspace root shown in the top bar is also the project root. Every non-hidden top-level directory is a project; there is no separate `projects/` container or configurable project root. Tasks are always bound to one of these discovered directories. The UI shows project paths relative to the workspace root. **Tilføj opgave** inserts a draft card at the bottom of the list and opens it in the same detail panel used to edit existing tasks; **Gem** creates it and **Annuller** discards it. Existing task fields, including the title, are directly editable in the detail panel and saved with **Gem**. Saving changes only the task description/configuration: it does not cancel or restart an active session, and the supervisor uses the saved description when reviewing the result. Non-pending tasks have a separate **Genstart** action; only that explicit action resets the task's progress, and during a live run it interrupts that task's active Nightshift generation before restarting it. Automatic refresh preserves the selected detail form so open dropdowns are not interrupted; **Opdatér** explicitly reloads session choices when the form has no unsaved changes. Internal task IDs are generated from new titles and are not shown to users. Each task has a title and description; the description can include acceptance criteria. Optional **Min tid** and **Max tid** can bound effort; if Max tid is empty, the task uses the remaining overall run budget. Iteration limits are fixed internally, not task settings. An assigned OpenCode session is validated against that project's native session list and displayed by its OpenCode title. Tasks appear as a compact vertical list beside a detail panel for the selected task. Drag task cards by the handle to change their priority; the order is persisted and cannot be changed during a run. Adding, deleting, or reordering tasks remains unavailable during a run. A live run creates and persists sessions only for pending tasks without an assignment. A busy linked session is monitored until idle.

The CLI `report` command can still write the deterministic state summary to `.nightshift/handover.md`; dashboard handovers are instead generated by the supervisor in its existing native OpenCode session. Project files and native OpenCode session histories are never reset.

## Important limitations

- The HTTP contract was checked against the installed OpenCode v2.2.5 OpenAPI schema and local server. Disposable live OpenAI cycles with `openai/gpt-5.6-luna` completed for a Git-backed overnight scheduler and a non-Git duration formatter. The supervisor independently read project files, requested/inspected evidence, and accepted only after the developer edits passed tests. API history confirms prompts/replies are in the original native sessions; visually reopening them in the TUI has not been checked. The newer automatic handover prompt has only been verified with mock OpenCode tests so far.
- OpenCode's per-prompt `tools` field is not part of that API. Nightshift now persists a deny-all permission rule on the existing supervisor session before prompting it. The rule's effect on actual tool execution still needs live validation; this is not OS-level isolation. For strict isolation, use a sandbox with read-only project mounts and no write-capable tool access.
- Pending OpenCode permission requests and question/forms are detected and stop the run; Nightshift does not answer or approve them automatically.
- OpenCode assistant messages with an explicit error now stop the task immediately instead of being mistaken for an empty response and retried.
- Session idle and newly observed assistant text are heuristics, not a transactional completion guarantee. API/network failure after prompt submission may have delivered a prompt; the task is marked for human review rather than blindly retried.
- This release does not implement automatic daily schedules, a systemd unit, SQLite or fully durable recovery after crashes. It persists JSON state atomically. Minimum effort is a continuation criterion, not a guarantee of useful progress. `maxMinutes` currently covers developer work plus supervisor review, not a hard cancellation of an in-flight tool call.
- The single-active-session rule is enforced through status checks in configured project directories; it is not a server-wide mutex against external clients. Don't manually send prompts while Nightshift is running.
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
