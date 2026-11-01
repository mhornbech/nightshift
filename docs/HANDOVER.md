# Nightshift — handover from ChatGPT to Codex

## Purpose
Nightshift should act as the user's AI engineering manager while they are away (nights/weekends). The user works on Linux with one Git repository per project and existing OpenCode sessions. The critical UX is returning to those exact projects and sessions the next day, as though a colleague had continued work, plus a concise scheduled handover report.

## Decisions made in conversation
1. OpenCode is the execution environment, both for a dedicated supervisor session and for developer sessions. Nightshift's deterministic runtime brokers communication via OpenCode HTTP API.
2. Strictly sequential work: no more than one *active/generating* session globally. Idle session records can coexist. A supervisor review happens after the developer stops; its feedback is queued and delivered when supervisor is idle.
3. Supervisor must independently read approved source files, inspect Git and session history, and critically review developer claims. Only developer session may modify project code. Read-only must eventually be enforced with OS-level isolation.
4. Keep all work in existing native OpenCode sessions. Do not create developer sessions or projects automatically. Supervisor may creatively direct investigations within authorized task scope.
5. Task priorities and duration budgets (including desired minimum effort) plus scheduled handover. Runtime, not LLM, enforces limits. Maximum time includes review by default.
6. Watchdog is essential because OpenCode sometimes silently stops. Inspect status and pending interactions; if idle and unfinished, send bounded continuation, verify progress, escalate/block on repeated failures. Never send `continue` to a busy session or blindly retry uncertain network submissions.
7. Linux host stays on 24/7; systemd later. tmux explicitly deferred. Model/provider must remain configurable through OpenCode. User currently runs a Qwen 27B-class model via Ollama, but wants to test with OpenAI through OpenCode; ChatGPT itself is not a persistent API provider.
8. Report should include completed/incomplete/blocked tasks, evidence/tests, elapsed time, session IDs and next decisions; schedule later.

## Actual code shipped in this archive
This archive is the **v0.2 integration preview plus synthetic test suite**, copied from the latest working source bundle. It is JavaScript ES modules on Node 20+ (not TypeScript yet), with no npm dependencies. Read `README.md` for commands and limitations.

Features represented in code: sequential developer-supervisor review loop; bounded recovery for an idle/no-response session; supervisor read requests with path checks; checks of configured session statuses; single-instance filesystem lock; task priority and maxMinutes; JSON state and Markdown report; dry-run by default.

Important **not yet implemented/verified**: live OpenCode API compatibility; actual LLM reviewer behavior; server-wide single-active-session enforcement against external clients; OS sandboxing of supervisor; interactive permissions/questions; automatic time-window scheduling; minimum-effort budgets; SQLite; robust crash reconciliation; hard cancellation of long-running calls. Do not mistake discussion-stage architecture for shipped features.

## Tests and evidence
The previous conversation reported 13/13 synthetic tests passing, including fake OpenCode server + disposable Git repo, and explicitly **no live OpenCode/OpenAI test**. Run tests in the present environment to establish fresh results. Fake supervisor responses are scripted; they do not prove an actual AI notices flaws.

## Immediate next steps
1. Run `npm test` and inspect the code, especially `src/core.js`, `src/engine.js`, `src/safety.js`, `src/cli.js`, and `test/integration.mock.test.js`.
2. Identify the actual installed OpenCode version and check session API, `prompt_async`, `session.status`, messages, event payloads and per-request tools restrictions. Update adapter with contract tests as needed.
3. Create a throwaway repository with a deliberately failing function and acceptance tests. Pre-create developer and supervisor sessions using OpenCode. Configure OpenAI provider in OpenCode (credentials supplied by user, not committed).
4. Verify an end-to-end cycle: developer claims done prematurely → supervisor independently reads file/diff → supervisor requests revision → developer fixes → tests pass → supervisor accepts → messages visible when TUI reopens original session.
5. Test silent idle recovery, busy timeout handling, pending permissions, dropped API responses, and external/manual session activity. Prefer fail-closed behavior.
6. Only after this, implement safe scheduling, controlled takeover/handover, and robust persistence.

## How to use
From this directory: `npm test`, then `cp examples/config.example.json config.json`, edit absolute paths and *existing* session IDs, start OpenCode server and run `node src/cli.js check`. `node src/cli.js once` is dry-run; `NIGHTSHIFT_LIVE=1 node src/cli.js once` sends actual prompts, so use disposable repos only until validated.

## Notes
This document summarizes a design conversation and the available artifact, not a verbatim transcript. Prior statements sometimes described v0.2 as fully implemented; trust the code and test results over aspirational architecture. No access to the user's actual project directories or API credentials is included.
