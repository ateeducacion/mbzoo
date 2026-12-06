# Contributing

## External contributions

External contributions are welcome. Pull requests may be submitted without prior approval only for focused fixes to existing bugs or issues labeled `good first issue`, within their defined scope.

New features, enhancements, refactoring, architectural changes, public API changes, and new dependencies must first be proposed in an issue, discussed with the maintainers, and explicitly approved before implementation. An open issue is not approval.

Keep pull requests within the agreed scope and avoid unrelated changes. Maintainers may close pull requests that do not comply with this policy without detailed technical review. Approval of a proposal does not guarantee that its implementation will be merged. Existing contribution, testing and security requirements still apply.


Thanks for helping MBZoo! Start with `README.md` for context and `AGENTS.md`
for repository conventions (they apply to humans and AI agents alike).

## Quick start

```bash
bun install          # Bun 1.4+ recommended
bun run dev:viewer   # viewer dev server
bun run check        # everything CI runs locally
```

## Ground rules

1. English everywhere (code, comments, docs, commits).
2. Every behavior change ships tests (happy path + edges + security
   regressions when touching parsers).
3. Durable technical decisions need an ADR — see
   `.agents/skills/architecture-decision/SKILL.md`.
4. Never commit real Moodle backups; fixtures policy in `AGENTS.md`.
5. Keep `packages/core` runtime-portable.

## Pull requests

- One focused change per PR.
- `bun run check` must pass locally.
- Reference research records (`ADR-NNNN`, `EXP-NNN`, …) when relevant.
