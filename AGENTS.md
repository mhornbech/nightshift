# Nightshift — instructions for Codex

## Mission
Build a small, local-first AI engineering supervisor that takes over the user's existing OpenCode development sessions outside work hours, critiques results, asks follow-up questions, recovers from silent stalls, and hands back the same native sessions and Git repositories. Do not replace OpenCode or create a general agent platform.

## Hard requirements / decisions
- Target Linux; machine is powered on continuously.
- Control OpenCode through its native HTTP API. **Do not add tmux in this iteration.**
- **Nightshift sequences the developer's main session and the supervisor; OpenCode manages its own subagents.** Do not add supervisor/runtime orchestration, resource accounting or a separate generation lock for OpenCode child agents. Existing idle sessions may remain in history. Never rely on a Nightshift-only lock to prevent manual/external activity; reconcile actual foreground server status before Nightshift dispatches work.
- A supervisor is itself an OpenCode session, operating sequentially with an existing developer session. The supervisor makes technical judgments; deterministic runtime enforces budgets, permissions and state transitions.
- Use only existing projects. Reuse an existing developer session when assigned; when a task has none, create its developer session only at the user's explicit live-run start. Never create projects automatically. Supervisor session is pre-created in this preview and automatically recreated if it no longer exists.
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
- Installed v2.2.5 requires `location.directory` in the session creation body. Prompt IDs are durably deduplicated. Distinguish queued input (PATCH to steer) from already-steered input (wake with the same prompt ID); a steer-to-steer PATCH returns 409. Preserve these verified native contracts rather than infer behavior from mocks.
- Reserve native session IDs before creation. Foreground idle after a backend crash does not prove completion: require a new native `idle` message with `outcome: succeeded`. Preserve bounded, journaled continuation and do not review earlier partial text as the final answer. These contracts were checked live on v2.2.5.
- Never claim OS-level read-only isolation, server-wide locking, crash safety, or scheduling are implemented unless demonstrated.
- Avoid destructive Git commands, deployments, secret access and external side effects in automated tests.
