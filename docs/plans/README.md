# Implementation Plans

Write a plan only when upfront alignment with a human is needed before implementing. Bugfixes, routine changes, and adjustments requested during implementation or review do not need a plan—explain what changed, why, and how it was verified directly in the PR description. See the [Change Design Gate](../../CONTRIBUTING.md#change-design-gate).

Active plans:

- [`0011-live-follow.md`](0011-live-follow.md) — live follow of a running session in the standalone dev server and `@rivus/dsh-estela` ([#104](https://github.com/PerfectPan/estela/issues/104)).

Delivered plans were retired after their lasting constraints moved into the [architecture overview](../architecture/overview.md), [`AGENTS.md`](../../AGENTS.md), the [public interface](../reference/public-interface.md), and the tests. Git history keeps the retired files.

Start from [`0000-template.md`](0000-template.md). Keep only the sections the change needs—typically background and goals, outline, detailed design, rollout, verification, and (for multi-PR or agent-executed work) the execution plan—and delete the rest. Keep a plan `blocked` while a material decision is unresolved. Unknown owners and dates stay "unconfirmed".

The design sections match the `technical-design-docs` skill when installed; this repository does not copy those rules.

Retire the plan in its final delivery PR following [`docs/AGENTS.md` §4](../AGENTS.md#4-retiring-a-plan) (see the [plan lifecycle](../../CONTRIBUTING.md#plan-lifecycle-and-retirement)).
