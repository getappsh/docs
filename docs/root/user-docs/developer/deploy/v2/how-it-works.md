---
id: deploy-v2-how-it-works
title: How It Works
sidebar_label: How It Works
sidebar_position: 2
---

# How It Works

The runtime mechanics behind [Deploy V2](./deploy-v2-overview) — detection, execution, recovery.

## Detection & entry

When a deploy is requested for a delivered release, the agent checks the release's artifacts
directory for `install.yaml`:

- **present** → the Deploy V2 engine takes over. It runs its **own** device-type, policy, and
  rule checks internally.
- **absent** → the classic [V1](../v1/deploy-v1-overview) deploy path runs, unchanged.

The V2 deploy is launched asynchronously (it does not block the request) and the deploy
record's status is set to `Start` immediately, so a UI reflects progress right away.

A normal deploy runs the manifest's `install` action. Any other
[lifecycle action](./deploy-v2-lifecycle-actions) is started by name — from the action API, from a
`Deploy/v2` / `FleetDeploy/v2` task, or from the orchestrator. Every start goes through the same
entry, which checks for loops, takes the action's single-run lock (a second start of a running
action is rejected with `409`), and then validates and runs that action's task tree. These start
checks run before the action's status is reset to `Start`, so a rejected start never overwrites it.

## Per-task flow

Each task is one unit of work — install a file, verify a step succeeded, undo one (revert),
pull in a dependency, or group several child tasks. A task carries its own:

- `Type` (what kind of task) and `DeployType` (the method that runs it) — see [Action](./deploy-v2-action)
- its input — an `ExeFile` (a delivered artifact) or a `Target` (an endpoint URL or removal
  handle)
- optional `Rule` (whether this device qualifies) and `OnRuleUnmet` (fail or skip when it doesn't)
- optional `Arguments` (with runtime placeholders)
- optional `LaunchTimeoutSec` / `ExecutionTimeoutMin`
- optionally its own nested `Tasks` — children it runs and waits for — see
  [Orchestrator](./deploy-v2-orchestrator)

That's what makes "a dedicated deploy flow per artifact" possible: each file, check, or step is
its own independently configured task, and related tasks can be grouped so they succeed or
fail together.

## Task lifecycle & states

Tasks run **in manifest order** (by index). A task that groups child tasks runs those children
and only finishes once they do (see [Orchestrator](./deploy-v2-orchestrator)); leaf tasks run one at a
time.

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Running: engine picks it up
    Running --> Done: success
    Running --> Failed: error / timeout / rule fail
    Pending --> Skipped: revert not needed / rule not met (OnRuleUnmet: Skip)
    Pending --> Cancelled: deploy cancelled
    Done --> [*]
    Failed --> [*]
    Skipped --> [*]
```

| Status | Meaning |
|---|---|
| `Pending` | Not started yet. |
| `Running` | Currently executing. |
| `Done` | Completed successfully. |
| `Failed` | Errored, timed out, or its rule was not satisfied (default `OnRuleUnmet: Fail`). Fails the whole deploy. |
| `Cancelled` | Skipped because the deploy was cancelled before it started. |
| `Skipped` | A **terminal, successful** state: a `Revert` task whose cleanup was not needed (its target succeeded and verified), or a task whose `Rule` was not met with `OnRuleUnmet: Skip` — plus all its children. It counts as complete for progress and status. |

:::note Fleet rollouts add per-device outcomes
A [`FleetDeploy`](./deploy-v2-orchestrator#which-devices-are-acted-on) task also classifies each
**target device** — *targeted*, *excluded*, *rejected*, or *deferred* — on top of the task's own
status above.
:::

:::warning Installs are all-or-nothing
An install step never silently "skips ahead". By default a rule mismatch, error, or timeout
**fails** the task and the deploy — it does not move on. If a step should only apply to some
devices, express that with a `Rule`: on non-matching devices the deploy fails loudly rather than
half-installing. To skip a step that simply doesn't apply (e.g. "node is already installed"),
opt in explicitly with `OnRuleUnmet: Skip` — the skip is logged and shown with its reason. See
[Skipping a task by rule](./deploy-v2-tasks#skipping-a-task-by-rule).
:::

## What happens for one Execute task

```mermaid
flowchart TD
    A[Task Running] --> B[Evaluate device Rule]
    B -- not met, OnRuleUnmet: Skip --> S[Skip task + children,<br/>deploy continues]
    B -- not met / evaluation error --> Z[Fail task + deploy]
    B -- passes --> C[Resolve Arguments placeholders]
    C -- error --> Z
    C --> D[Pick deployer for DeployType]
    D --> E[Resolve its input:<br/>ExeFile or Target]
    E -- missing / unresolvable --> Z
    E --> F[Stage 1: launch<br/>within LaunchTimeoutSec]
    F -- timeout/err --> Z
    F --> G[Stage 2: wait for completion<br/>within ExecutionTimeoutMin]
    G -- non-zero exit / non-2xx / timeout --> Z
    G -- success --> H[Task Done]
```

Each `Execute` task is **two-phase and time-bounded**:

1. **Launch phase** — the process (or API request) must *start* within `LaunchTimeoutSec`.
2. **Execution phase** — it must *finish successfully* (a process exit code `0`, an API `2xx`)
   within `ExecutionTimeoutMin`.

The input a task resolves depends on its `DeployType`: a file installer
(`MSI`/`RPM`/`DEB`/`Script`) locates its delivered `ExeFile`; an `API` trigger or a
`*_Uninstall` acts on a resolved `Target` (a `*_Uninstall` also accepts an `ExeFile`). If
either phase times out, or the process exits non-zero / the API returns non-2xx, the task
fails and the deploy stops.

What each handler captures as the task's result (`code`, `output`):

| Handler | `code` | `output` |
|---|---|---|
| `Script`, `RPM`, `DEB` and their uninstallers | exit code | trimmed stdout |
| `MSI`, `MSI_Uninstall` | exit code (e.g. `0`, `3010`, `1605`) | — |
| `API` | HTTP status | response body (headers are not captured) |
| `SSE` | — | the matched frame (compact JSON) |
| `Deploy`, `FleetDeploy`, `Group` | — | — (status and error only) |

Under a retry policy the result of the attempt that is kept (the passing one, or the last one of a
failed task) is the task's result. Text over **64 KiB** is truncated, with a warning in the deploy log,
and the task's result is marked `truncated: true` (readable as `{Task.<name>.truncated}`). A cut JSON
output is no longer valid JSON, so it is kept as text.

## Run state

Each action of a release keeps a small persistent **run state** on its status row, so values that
are only known at run time flow between tasks, runs, and actions:

| Slot | Holds |
|---|---|
| `current` | The run in progress — or the latest run, until the action starts again: `startedAt`, `finishedAt`, `param`, `caller`, `recorded`, and `task` (results of its named tasks with `KeepOutput: true`). |
| `previous` | The run before `current`, same shape. |
| `pending` | A start waiting to run (reserved — nothing writes it yet). |
| `const` | On the `install` row only: release-lifetime values any action of the release can read (reserved — nothing writes it yet); removed with the release on uninstall. |

- **A fresh start** (a repeatable action, or a once action with nothing to resume) moves `current`
  into `previous` and opens an empty `current`; `pending` and `const` are kept.
- **A resume** keeps `current`, so the tasks that already finished keep their stored results.
- **The run's end** (done or failed) only stamps `finishedAt`; nothing moves until the next start.
  A paused, cancelled, or crashed run also stays in `current` until the next fresh start.
- **An uninstall** of the release clears every action's state — `current`, `previous`, `pending` and
  `const`, the uninstalling action's own included — so a reinstall starts clean (`{Previous…}` and
  `{Action…}` see nothing from before). Each action's status row and its reported `messageLog` copy are
  kept. A once action that a later `uninstall` / `revert` finished after (e.g. `install`) also starts
  fresh instead of resuming its old run.

Tasks and rules read the state through the [run-state sources](./deploy-v2-tasks#run-state-sources).

## Crash recovery & resume

Every task's status and timestamps are persisted to the agent database, **per action**, as they
change. If the agent restarts mid-deploy and the same action is requested again, the engine
reloads saved state, **skips tasks already `Done`**, and resumes from the first unfinished task.
Task *definitions* always come fresh from the manifest — only *progress* (and the [run state](#run-state))
is restored. A [repeatable](./deploy-v2-lifecycle-actions#once-vs-repeatable) action is the exception: it
starts fresh on every run (except when resuming after a planned reboot).

## Cancellation

Each running action registers a cancellation token. Cancelling (pausing) an action marks all its
not-yet-started tasks `Cancelled` and stops the chain. Actions it started through `Deploy/v2` are
cancelled with it.

## Self-update (installing the agent itself)

When the deployed release **is the agent's own package**, the MSI stops the service and
replaces the running binary — the current process is killed mid-install. The engine handles
this: it launches the installer detached and exits; on the next startup it sees a task stuck
in `Running` and reconciles — if the running version now matches the target, the task is
`Done`; otherwise it resets to `Pending` and retries. No configuration is needed; the engine
detects a self-update by matching the release's project name against the agent's own name.

## Why it's designed this way

Understanding the rationale helps you predict behavior in new situations:

| Design choice | Why |
|---|---|
| **Manifest-as-data** (recipe ships with the release) | One agent installs anything; releases evolve without agent releases. |
| **Installs are all-or-nothing** | Deterministic, safe outcome — a mismatched device fails loudly instead of half-installing; the only planned skips are a revert that was not needed and a step whose rule opts in with `OnRuleUnmet: Skip`. |
| **Strictly ordered, parent-awaits-child** | Predictable, resumable, easy to reason about; a group finishes only when its children do. |
| **Per-task state persisted** | Enables resume after a mid-install restart (critical for self-update). |
| **Dependencies are themselves full V2 manifests** | Recursion reuses one engine — "a plan is a manifest of manifests". |
| **Placeholders resolved on-device at execution time** | One manifest adapts per device instead of being pre-rendered per target. |
| **Single UTF-16LE deploy log** | Agent lines and msiexec's own log read back as one consistent document. |

## Where it fits (architecture & dependencies)

### Call chain

```mermaid
flowchart LR
    Req[Deploy request<br/>or action start] --> SA[start_action<br/>loop guard + run lock]
    SA --> V2[deploy_comp_v2<br/>entry]
    V2 --> VAL[validation pipeline<br/>for the action]
    VAL --> EX[TaskExecutor]
    EX --> H{DeployType}
    H --> MSI
    H --> RPM
    H --> DEB
    H --> Script
```

### What Deploy V2 depends on

| Dependency | Role |
|---|---|
| **Delivery** | Artifacts and dependent releases must be delivered and "ready" before deploy. |
| **Rule engine** | Evaluates each task's `Rule` against device metadata/context. |
| **SettingsIO / CONFIG** | Backs `{DeviceConfig.*}` placeholders, timeout defaults, and `DEPLOY_MAX_DEPENDENCY_DEPTH`. |
| **GetConfig (synced config groups)** | Backs `{Config.*}`, `{ConfigJson.*}` and `{ConfigPath.*}` placeholders. |
| **Deployers** | Runs each task by a method keyed on `DeployType` — MSI/RPM/DEB/Script installs, MSI/RPM/DEB uninstall, and API/SSE handlers. |
| **Database** | Persists per-task state for resume. |
| **SSE** | Pushes live status on every task transition. |

### What uses it, and the alternative

- **Consumers** — the deploy request path, the UI (status/progress), and — in future — the
  [orchestrator](./deploy-v2-orchestrator#roadmap)
- **Alternative / boundary** — the classic [V1 deploy](../v1/deploy-v1-overview) (no `install.yaml`).
  Detection is automatic; the two never mix within one release

## See also

- [Overview](./deploy-v2-overview)
- [Tasks](./deploy-v2-tasks)
- [Logging & Status](./deploy-v2-logging-and-status)
