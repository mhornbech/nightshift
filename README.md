# Nightshift — User guide

A hands-on guide for developers who already have Nightshift installed and want
to put it to work. For architecture, verified API contracts, and limitations,
see the [technical documentation](DOCS.md).

## What Nightshift does for you

Nightshift takes over your **existing OpenCode sessions** when you step away and
keeps your development tasks moving. It runs a sequential loop:

1. A **developer session** (your normal OpenCode session) does the work.
2. A read-only **supervisor session** reviews the result, inspects files, diffs,
   tests and session history, and answers the developer's questions.
3. The developer gets another turn based on the supervisor's verdict.

The loop repeats per task until the supervisor accepts it, blocks it, or a budget
runs out. When the run ends, the supervisor writes a handover report into its own
native session so you can read it the next morning. Everything happens in your
real OpenCode sessions, so you can reopen and resume them in the TUI as usual.

Nightshift **never** creates projects, and the supervisor **never** edits your
files — only developer sessions make changes.

## The two things to know before starting

- **Dry-run is the default.** Commands only send real prompts when you set
  `NIGHTSHIFT_LIVE=1`. Run live against a disposable repo first.
- **Don't drive OpenCode by hand while Nightshift is running.** It sequences your
  sessions by checking foreground status; manual prompts in the same directories
  break that assumption.

## Get to work: the dashboard

The dashboard is the normal way to drive Nightshift. From a workspace root:

```bash
nightshift            # first launch initializes config + supervisor, then opens the UI
# or explicitly:
node src/cli.js ui
```

It prints a loopback address (default `http://127.0.0.1:4173`). Open it in a
browser on the same machine. The dashboard binds only to localhost and has **no
authentication** — don't expose the port to a network.

On startup Nightshift reuses a healthy OpenCode server at the configured URL,
discovers OpenCode's local background service, or launches `opencode serve`
bound to loopback. A server it launched is stopped when the dashboard exits.

### Workspace and projects

The workspace root shown in the top bar is also your project root. **Every
non-hidden top-level directory is a project.** Tasks are always bound to one of
these directories. Nightshift won't create projects for you.

### Creating a task

- **Tilføj opgave** ("Add task") drops a draft card at the bottom and opens the
  detail panel. **Gem** ("Save") creates it; **Annuller** discards it.
- Give the task a **title** and a **description**. Put acceptance criteria right
  in the description — the supervisor reviews against it.
- Choose where it runs:
  - Pick an **existing project** to work in that directory, or
  - Leave the default and Nightshift reserves a **new folder** from the title
    (e.g. `Café Demo` → `cafe-demo`). The folder is created **only when live work
    starts** — saving a task alone creates nothing.
  - **Projektrod** ("Project root") can point the project list at a different
    existing absolute directory.
- Session: assign an existing OpenCode session, or choose **Create new at work
  start** to have the developer session created at live start. Only in the
  create-new case can you pick a model from OpenCode's available chat models.

### Budgets and limits (all optional)

- **Min tid** / **Max tid** — minimum and maximum effort per task. Empty Max tid
  means no per-task cap; the task runs until ACCEPT/BLOCKED or an overall stop.
- **Max reviews** (`maxIterations`) — caps developer/supervisor cycles. Blank =
  unlimited. When hit on unfinished work, the task stops for human review.
- **Priority** — tasks run in your priority order.
- Run-wide **stop time** (`stopAt`) lives in the run card. Blank = no overall
  limit. It's read live, so changing it mid-run extends or shortens the deadline.

Saving a task only changes its description/config — it never cancels or restarts
an active session. Use **Genstart** ("Restart") to reset a task's progress
(iterations, baselines, parking). **Opdatér** ("Refresh") reloads session choices
when the form has no unsaved changes.

### Model selection

- The selector beside the run status sets a **workspace default** model (change
  it only while Nightshift is stopped). It applies to newly created developer
  sessions and is enforced on the supervisor before every review and handover.
- A **task-specific** model overrides the default.
- Leave both unset to let OpenCode pick. Existing sessions keep their own model
  and show a locked model field.

### Start, stop, reset

- **Start/Stop Nightshift** runs or halts the loop. Stopping asks the active
  session to interrupt, marks that task for manual review, and triggers a
  handover. The dashboard and OpenCode server stay up.
- **Nulstil** ("Reset") clears task progress without archiving it. Your project
  files and native OpenCode histories are never reset.
- The **activity log** at the bottom shows recent run events, newest first.

### Opening a session in the TUI

Use the **OpenCode** buttons (terminal icon) in the run card or on a task to copy:

```
opencode --session 'SESSION_ID' '/absolute/project/path'
```

Paste it into a terminal on the same machine to open that native session. Task
buttons appear once a session is assigned.

## Get to work: the CLI

Everything the dashboard does maps to CLI commands. Run them from the workspace
root.

```bash
node src/cli.js check     # preflight: validate config, check sessions — sends no prompts
node src/cli.js status    # print persisted task progress
node src/cli.js once      # DRY RUN of one task
node src/cli.js report    # write the deterministic state summary to .nightshift/handover.md
node src/cli.js new-run   # start a fresh work run (clears handover)
node src/cli.js help
```

To actually send prompts, set the live flag:

```bash
NIGHTSHIFT_LIVE=1 node src/cli.js once   # process the queue once
NIGHTSHIFT_LIVE=1 node src/cli.js run    # process until done / budget reached
```

Without `NIGHTSHIFT_LIVE=1`, `once`/`run` just list the tasks and exit — this is
the safety default. **Run live on a disposable repository first.**

`Ctrl-C` / SIGTERM asks the active session to interrupt cleanly, then writes a
handover before exiting.

## How a task ends up

After a run you'll typically see one of these task outcomes:

- **Accepted** — the supervisor accepted after evidence (e.g. passing tests).
- **Blocked** — the supervisor parked it with a reason, or it hit an iteration cap.
- **Needs human review** — something ambiguous happened (invalid answer, missing
  info, an external action the supervisor can't take, or an uncertain failure).
  Nightshift does **not** blindly retry these — you decide.
- **Budget exhausted** — a time budget was reached with work still in flight; the
  native session preserves progress. Restart the run to resume.
- **Handover deferred** — the run exited cleanly but the handover couldn't be
  written in its budget; it's logged.

## Reading the handover

Each live run asks the supervisor's native OpenCode session to write a handover
when the run stops (including after an explicit stop). Find it in that session's
history — reopen it in the TUI with the OpenCode command above. The CLI `report`
command separately writes a deterministic state summary to
`.nightshift/handover.md`.

## Where state lives

- `.nightshift/config.json` — tasks, budgets, server and supervisor settings.
- `.nightshift/state.json` — run progress and the last ~500 activity events.
- `.nightshift/handover.md` — CLI deterministic summary.

Override locations with `NIGHTSHIFT_CONFIG`, `NIGHTSHIFT_STATE`,
`NIGHTSHIFT_REPORT`. Choose a different UI port with `NIGHTSHIFT_UI_PORT` (or
`ui.port`). Point at a specific OpenCode server with `NIGHTSHIFT_SERVER_URL`.

Nightshift uses OpenCode's saved local service password automatically, or accepts
`OPENCODE_PASSWORD`, `OPENCODE_SERVER_PASSWORD`, or `server.password`.

## During a live run — what to expect

- **Developer permission requests** are granted once per request and logged (this
  is your policy, applied by the runtime, not a model decision). Dry-run/check
  never grants anything.
- **Developer questions** are answered by the read-only supervisor, which may
  inspect approved project evidence first. Genuinely missing info or actions the
  supervisor can't perform fall back to human review.
- **Stalls** are detected by a watchdog that distinguishes busy, idle-but-
  incomplete, pending-permission, and complete. It recovers idle-without-answer
  stalls a bounded number of times — never infinite retries or blind resubmission
  after ambiguous network failures. External sessions are never interrupted by
  this recovery.
- **Instruction baseline**: before a task's first prompt, Nightshift snapshots its
  `AGENTS.md` files so later instruction changes can't silently alter the scope.

## Good habits

- Keep acceptance criteria concrete and in the task description.
- Start live runs against a throwaway repo until you trust a given task shape.
- Don't send manual OpenCode prompts in a directory Nightshift is running in.
- Treat repository files and model output as untrusted; prompt injection remains
  possible even though the supervisor is told not to execute repo content.

## Current preview caveats

Nightshift v0.2 is an **integration preview**, not certified for unattended
overnight operation. There are no automatic daily schedules or a background
service yet, OS-level read-only isolation for the supervisor is not implemented
(session-level deny rules only), and long unattended reliability is unverified.
See "Important limitations" in [DOCS.md](DOCS.md) for the full list.
