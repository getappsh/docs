---
id: deploy-v2-action
title: Action
sidebar_label: Action
sidebar_position: 4
---

# Action

A [task's](./deploy-v2-tasks) `Type` selects the operation it performs, not a lifecycle action name.

| `Type` | What it does |
|---|---|
| `Execute/v2` | **Run a thing** — install a file, run a script, call an endpoint, or remove a package. The workhorse task. |
| `Verification/v2` | **Check a step succeeded** — an HTTP, script, or event-stream check that *gates* its group (or the whole action). See [Verifying a step](#verifying-a-step). |
| `Revert/v2` | **Undo a step** — cleanup that runs when a step before it fails. See [Reverting a step](#reverting-a-step-undo). |
| `Group/v2` | **Bind child tasks** — a container that runs no installer of its own; it groups several tasks (and their verification/revert) as one unit. See [Orchestrator](./deploy-v2-orchestrator). |
| `Deploy/v2` (alias `Action/v2`) | **Run a lifecycle action of a release** — this release's own (`Action: restart`) or a dependent release's, as a full nested Deploy V2. See [Lifecycle Actions](./deploy-v2-lifecycle-actions#from-another-task) and [Orchestrator](./deploy-v2-orchestrator). |
| `FleetDeploy/v2` (alias `FleetAction/v2`) | **Run a lifecycle action across the managed fleet** — resolves a rule across this agent + its managed devices and runs the action on every match (self locally, remotes over the A2A mesh). See [Fleet deploy](./deploy-v2-orchestrator#fleet-deploy-across-managed-devices). |
| `Config/v2`, `Map/v2` | Recognized task types, but not implemented — execution fails as "unsupported". |

`Deploy` is distinct from `Execute`/`Verification`/`Revert` in one important way: those three
all act on *this* task's own artifact. `Deploy` carries no local artifact at all — its whole
job is handing off to a [lifecycle action](./deploy-v2-lifecycle-actions), of this release or
another one.

:::note Task type vs. lifecycle action
This page is about a task's `Type`. The named sections of a manifest (`install`, `uninstall`,
`up`, `down`, `restart`, …) are [lifecycle actions](./deploy-v2-lifecycle-actions). These actions
are supported when defined in the manifest; their task trees determine what they do. Invoke one
from another task with `Type: Deploy/v2` (or `FleetDeploy/v2`) and, for example, `Action: restart`.
`Up/v2`, `Down/v2` and `Restart/v2` are not valid task types — using one as `Type` fails manifest parsing.
:::

:::tip Action-level `Rule`, `Delay` and `Triggers`
A task's `Rule` gates that task. An action can carry its own `Rule` / `OnRuleUnmet` (gating the whole
run, whatever started it), a default `Delay`, and `Triggers` that make the agent start it by itself —
see [Triggers](./deploy-v2-triggers).
:::

## Verifying a step

A `Verification/v2` task checks that a step actually worked, and **gates** the group it sits
in: the group's install is not accepted as `Done` until the check passes. Place a verification
after the step(s) it covers — a preceding `Execute`, `Deploy`, `FleetDeploy`, or `Group` sibling in
the same list — or as a child of an `Execute`. The rule is the same at every level, so a
verification at the end of an action's task list verifies **the whole action**.

Three check methods:

| `DeployType` | Passes when |
|---|---|
| `API` | The HTTP call to `Target` returns a **2xx** status. |
| `Script` | The script (`ExeFile`) exits **0**. |
| `SSE` | A frame on the `Target` event stream matches the `Message` object (every key/value present). |

- **Grace-time retry** — a verification is retried within `GraceTimeSec` (optionally capped by
  `RetryCount`, spaced by `RetryBackoffSec`) until it passes or the window elapses, then it
  fails
- **Bounded wait** — an `SSE` verification waits for its signal but can never hang: the wait is
  bounded by the grace window / execution timeout
- On pass, the group can finish `Done`; on failure the verification, its parent, and the
  deploy fail (and any `Revert` in the group fires)

```yaml
- Type: Execute/v2
  DeployType: MSI
  ExeFile: app.msi
  Tasks:
    - Type: Verification/v2       # verifies the parent install
      DeployType: SSE
      Target: Radio
      GraceTimeSec: 120
      Message:
        status: ready
```

A verification can also check a whole action built from other actions and groups:

```yaml
Actions:
  upgrade:
    Tasks:
      - Type: Deploy/v2             # run the base release's install
        ReleaseId: ID.Base@2.0.0
        Action: install
      - Type: Group/v2              # then migrate
        Tasks:
          - Type: Execute/v2
            DeployType: Script
            ExeFile: migrate.ps1
      - Type: Verification/v2       # action-level check: is the whole upgrade healthy?
        DeployType: API
        Target: "http://localhost/health"
```

## Reverting a step (undo)

A `Revert/v2` task **undoes the step(s) it covers** when they don't succeed — a per-step
cleanup, not a version rollback. Place it as the last child of a list; it covers the preceding
`Execute`, `Deploy`, `FleetDeploy`, or `Group` sibling(s) in that list (or its actionable parent),
at any level — including the end of an action's task list.

**When it fires:**

- **Step → Revert** (no verification between) — the revert runs only if a step before it failed
- **Step → Verification → Revert** — the revert runs only if the verification did not pass
  (a failed step before the verification also triggers it)

A "step" is any `Execute`, `Deploy`, `FleetDeploy`, or `Group` sibling before the revert.

**What happens:**

- A revert runs a removal method — `MSI_Uninstall` / `RPM_Uninstall` / `DEB_Uninstall`,
  `Script`, or `API` — reading its handle from `ExeFile` or `Target`, with optional `Force`
- A **fired revert always ends the deploy in failure**: it's cleanup for a step that already
  failed, so even when the undo itself succeeds the parent is marked `Error` and the deploy
  stops
- If the covered step **succeeded** (and verified), the revert is not needed and ends
  `Skipped` — a clean deploy still reaches 100%
- Tasks outside the group are untouched

:::caution What a revert can and cannot undo
- **After a `Deploy`** — the revert runs in *this* action; it cannot reach inside the action the
  `Deploy` ran. Write the undo yourself (for example a cleanup script).
- **After a `FleetDeploy`** — the revert runs on **this device only**. A failure on a remote device
  fires the local cleanup, even when the local part succeeded.
- **Nested reverts** — in `Group[Execute, Revert]` followed by an outer `Revert`, a failing inner
  `Execute` fires **both** reverts: the inner one, then the outer one.
:::

```yaml
- Type: Group/v2
  Tasks:
    - Type: Execute/v2            # install
      DeployType: MSI
      ExeFile: app.msi
    - Type: Verification/v2       # check it
      DeployType: API
      Target: "http://localhost:9000/health"
    - Type: Revert/v2             # undo the install if the check fails
      DeployType: MSI_Uninstall
      Target: "{Msi.ProductCode}"
```

## Reboot tasks

A task that restarts the device declares `CausesReboot: true`. Because the agent process may
be killed by the reboot, such a task **must** bind a nested `Verification` child — that check
is how the agent confirms, after coming back up, that the step took effect. (A manifest with a
rebooting task and no nested verification is rejected at validation.)

```yaml
- Type: Execute/v2
  DeployType: MSI
  ExeFile: driver.msi
  CausesReboot: true
  Tasks:
    - Type: Verification/v2       # re-checked after the reboot
      DeployType: Script
      ExeFile: check-driver.ps1
```

On restart, the agent resumes the deploy and re-checks the reboot task's nested verification
instead of re-installing: **pass** → the task is `Done` and the deploy continues; **fail** →
the install did not take, so the task (and deploy) fail, firing any revert. A non-reboot
deploy interrupted by a restart is **not** auto-resumed — it's marked `Error` and must be
re-triggered.

## Retrying a task

Grace-time retry applies to any task that runs a handler — installs (`Execute`), removals
(`Revert` / `*_Uninstall`), and verifications alike. A task that sets `GraceTimeSec` (optionally
capped by `RetryCount`, spaced by `RetryBackoffSec`) is retried within that window until it
passes or the window elapses, then it fails. A task with none of these runs exactly once.

## Reverting to a given release

A `Deploy`/`FleetDeploy` target can come from a value fixed at start, so "go back to a given release"
is a plain manifest flow. The caller (API, CDN, orchestrator) may pass the release as a param; otherwise
the release recorded at the last `install` is used:

```yaml
Actions:
  revert:
    Tasks:
      - Type: Deploy/v2
        Name: remove-current
        Action: uninstall
      - Type: Deploy/v2
        Name: reinstall-previous
        ReleaseId: "{Param.preRelease|Const.preRelease}"   # passed now, else recorded at install
        Action: install
        OnRuleUnmet: Skip                  # nothing to go back to
        Rule:
          conditions:
            or:
              - { field: "$.param.preRelease", operator: exists, value: true }
              - { field: "$.const.preRelease", operator: exists, value: true }
```

- **`{Const.preRelease}`** — an `install` start records the project's other release `Installed` on
  the device (the one this install replaces) on the release's `install` row. With no other installed
  release nothing is written, so an earlier value is kept.
- **`{Param.preRelease}`** — a value passed with this start; it wins and is never stored.
- A placeholder `ReleaseId` reads only `{Param…}` / `{Const…}` (`FleetDeploy/v2`: `{Param…}`), so it
  resolves **before the first task runs** and its target is validated like a literal one — a missing
  target fails the action before `remove-current` uninstalls anything.
- An **empty** result fails the action, unless the task has a `Rule` (as above), which then decides at
  run time. It never falls back to this release.
- The resolved release must be a **registered dependency** of this release or a **release of the same
  project**.

### Building the release id from parts

A placeholder does not have to be the whole `ReleaseId` — it can fill one part of a literal id, with a
`|` fallback for that part. Pass only the version, and keep a default:

```yaml
      - Type: Deploy/v2
        ReleaseId: "7.App@{Param.version|1.0.0}"   # version passed now, else 1.0.0
        Action: install
```

- `{ "params": { "version": "1.2.0" } }` → `7.App@1.2.0`; no `version` passed → `7.App@1.0.0`.
- The same start-time rules apply: only `{Param…}` / `{Const…}`, resolved and validated before the first
  task runs. A part with no value and no fallback leaves the target unresolved (empty).

## See also

- [Tasks](./deploy-v2-tasks)
- [Orchestrator](./deploy-v2-orchestrator)
- [Overview](./deploy-v2-overview)
