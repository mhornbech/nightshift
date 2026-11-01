# Nightshift — instructions for Codex

## Mission
Build a small, local-first AI engineering supervisor that takes over the user's existing OpenCode development sessions outside work hours, critiques results, asks follow-up questions, recovers from silent stalls, and hands back the same native sessions and Git repositories. Do not replace OpenCode or create a general agent platform.

## Hard requirements / decisions
- Target Linux; machine is powered on continuously.
- Control OpenCode through its native HTTP API. **Do not add tmux in this iteration.**
- **At most one actively generating OpenCode session at a time**, including supervisor and developer. Existing idle sessions may remain in history. Never rely on a Nightshift-only lock to prevent manual/external activity; reconcile actual server status.
- A supervisor is itself an OpenCode session, operating sequentially with an existing developer session. The supervisor makes technical judgments; deterministic runtime enforces budgets, permissions and state transitions.
- Use only pre-existing developer sessions/projects. Do not create new projects or developer sessions automatically. Supervisor session is pre-created in this preview.
- Supervisor has direct read access to approved project files, Git diffs/status, session history and test results. It **must not modify project files**; developer sessions perform edits. Enforce restrictions in tools/OS sandbox, not just prompts.
- Preserve native OpenCode session histories so API-sent prompts and answers can be viewed and resumed in TUI.
- Local models are currently served through Ollama (user's current model: Qwen ~27B), but **do not hardcode provider or model**. Nightshift talks to OpenCode, which selects provider/model. OpenAI via OpenCode is desired for initial live validation.
- Follow user-approved task priorities, max/min effort, and scopes; allow exploratory investigation within a given task. No autonomous creation of unrelated work.
- Watchdog must distinguish idle-but-incomplete, busy, pending permission/question, and genuinely complete. Bounded `continue` recovery only when safe; no infinite retries or blind resubmission after ambiguous network failures.
- Configurable handover reports and eventual work schedules; no unattended deployment until validated.

## Engineering guidance
- Inspect existing source and tests before modifying. Treat v0.2 as an unverified preview, not a production-ready implementation.
- Prefer minimal dependencies and incremental tests. Preserve dry-run as default and explicit opt-in for live prompts.
- Verify actual OpenCode API behavior against the installed version; current mock tests cannot prove live compatibility.
- Never claim OS-level read-only isolation, server-wide locking, crash safety, or scheduling are implemented unless demonstrated.
- Avoid destructive Git commands, deployments, secret access and external side effects in automated tests.
- Record what changed, what was tested, and what remains unverified in docs/HANDOVER.md.

## Start here
Read `docs/HANDOVER.md` and `README.md`; run `npm test`. Then build a reproducible, disposable **real OpenCode + OpenAI provider** end-to-end test: supervisor reviews a deliberately flawed implementation, requests a correction, and the developer fixes it in the same session. Confirm API prompts appear in TUI history. Keep live credentials out of repos and logs.
