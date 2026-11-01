# Nightshift v0.2 (integration preview)

Local, single-active-session OpenCode supervisor for Linux. Uses your existing OpenCode sessions and Ollama-backed models. **Not yet certified for unattended overnight operation.**

## Features implemented

- Sequential developer → supervisor → developer review cycle; no new sessions or projects are created.
- Supervisor has explicit read requests: `READ_FILE`, `LIST_DIR`, `GIT_DIFF`, `SESSION_HISTORY`. Paths are checked against the authorized project root, including symlinks. Supervisor's common native OpenCode tools are disabled per prompt request.
- Checks OpenCode session status across configured directories before dispatching any prompt. Single Nightshift instance guarded by an exclusive filesystem lock.
- Bounded recovery if a session becomes idle without a new assistant answer. Busy sessions without progress are **not** automatically interrupted.
- Priority ordering, elapsed-time budgets, iteration caps, JSON state and Markdown handover.
- Dry-run by default; no npm dependencies; Node.js 20+.

## Setup

1. Start OpenCode server, for example: `opencode serve --hostname 127.0.0.1 --port 4096`. Keep it on localhost; set `OPENCODE_SERVER_PASSWORD` if your server requires authentication.
2. Ensure you already have a supervisor OpenCode session in a dedicated Nightshift directory and at least one developer session in an existing project. This version never creates them.
3. Copy `examples/config.example.json` to `config.json`; replace the absolute directories and existing session IDs.
4. Run `npm test` then `node src/cli.js check`.
5. Try `node src/cli.js once` (dry-run). To **actually send prompts**, run `NIGHTSHIFT_LIVE=1 node src/cli.js once` on a disposable repository first.
6. `node src/cli.js status` shows persisted progress; `node src/cli.js report` writes `.nightshift/handover.md`.

State: `.nightshift/state.json`. You can override `NIGHTSHIFT_CONFIG`, `NIGHTSHIFT_STATE`, `NIGHTSHIFT_REPORT`.

## Important limitations

- **API integration has not been tested against a live OpenCode installation.** Verify `prompt_async`, session status, session message format and the `tools` request field against your installed OpenCode version before live use.
- The read-only supervisor boundary relies on disabling native tools in the OpenCode API request plus Nightshift's own checked read operations. For strict OS-level isolation, run the supervisor in a sandbox with read-only project mounts and no write-capable tool access. Do not rely on a system prompt for this.
- OpenCode permission dialogs/questions are not yet handled; they can cause a stall. No automatic answer/approval is issued.
- Session idle and newly observed assistant text are heuristics, not a transactional completion guarantee. API/network failure after prompt submission may have delivered a prompt; the task is marked for human review rather than blindly retried.
- This release does not implement automatic daily schedules, a systemd unit, minimum effort budgets, SQLite or fully durable recovery after crashes. It persists JSON state atomically. `maxMinutes` currently covers developer work plus supervisor review, not a hard cancellation of an in-flight tool call.
- The single-active-session rule is enforced through status checks in configured project directories; it is not a server-wide mutex against external clients. Don't manually send prompts while Nightshift is running.
- The supervisor's native tools are explicitly disabled by name, but custom plugin tools may exist. Disable those at the OpenCode server or OS sandbox layer before unattended use.
- Repository files and assistant outputs are untrusted; supervisor is instructed not to treat them as commands, but prompt injection remains a risk.

## Commands

```bash
node src/cli.js help
node src/cli.js check
node src/cli.js status
node src/cli.js once
NIGHTSHIFT_LIVE=1 node src/cli.js once
NIGHTSHIFT_LIVE=1 node src/cli.js run
node src/cli.js report
```

## Next integration milestones

1. Confirm exact OpenCode version and API payloads using a throwaway project.
2. Enforce supervisor read-only via OS sandbox, not only per-request tool restrictions.
3. Add permission/question event handling and server-wide generation arbitration.
4. Add time-window scheduler, graceful handover, SQLite and crash reconciliation.

## Synthetic integration test suite

Run `npm test` to execute the original unit tests plus `test/integration.mock.test.js`.
The integration tests create disposable Git repositories and a local fake OpenCode HTTP server. They verify a multi-turn reviewer/worker exchange, a bounded recovery after an empty response, path containment, and preflight rejection of busy sessions. No real LLM or OpenCode executable is involved; reviewer and worker responses are deterministic test fixtures.

**Next live test:** install and start OpenCode with an OpenAI provider, create a supervisor session and a developer session in separate disposable directories, set their IDs in `config.json`, and run `node src/cli.js check` before setting `NIGHTSHIFT_LIVE=1`. Never put production credentials in the synthetic repo. API payload compatibility, actual model behavior, and OS-level read-only isolation remain unverified.
