# AGENTS.md

Guidance for this monorepo lives in [`CLAUDE.md`](CLAUDE.md) — read it as written for any
coding agent (Codex included), then the per-package file it points to for the subtree you
edit. This file only points there so the two cannot drift (it once listed only `be/`·`fe/`).

CI runs on every pull request (`.github/workflows/ci.yml`: `node`, `fe`, `desktop` on macOS,
`worker`). Real-model smokes stay local and never run in CI.
