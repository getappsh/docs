---
id: deploy-v2-lifecycle-actions
title: Lifecycle Actions
sidebar_label: Lifecycle Actions
sidebar_position: 3.5
---

# Lifecycle Actions

A manifest can describe more than "how to install". With **`Actions`** a release ships a named
task tree for every step of its lifecycle — `install`, `uninstall`, `configuration`, `restart`,
or anything you name — and each one can be run on its own, from the API, from another task, or
across the managed fleet.

:::note Not the same as a task's `Type`
A **lifecycle action** is a named section of the manifest (`install`, `restart`, …). A task's
`Type` (`Execute/v2`, `Verification/v2`, …) is what one task does — see [Action](./deploy-v2-action).
:::

## The `Actions` map

```yaml
ReleaseId: ID.MyService@3.2.0
Type: Deploy/V2
Actions:
  install:                       # the action a normal deploy runs
    Tasks:
      - Type: Execute/v2
        Name: install-service
        DeployType: MSI
        ExeFile: my-service.msi
  configuration:                 # repeatable by default — re-applies every time it runs
    Description: Re-apply the service config
    Tasks:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: apply-config.ps1
        Arguments: "-Config {ConfigPath.my_service}"
      - Type: Deploy/v2          # then run this release's own restart action
        Action: restart
  restart:
    Tasks:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: restart-service.ps1
  uninstall:
    Tasks:
      - Type: Execute/v2
        DeployType: MSI_Uninstall
        Target: "{Release.metadata.productCode}"
```

| Field | Required | Description |
|---|---|---|
| *key* | ✅ | The action name. Known names — `install`, `uninstall`, `configuration`, `restart`, `up`, `down`, `revert` — are matched case-insensitively (`Install` is `install`). Any other name is a **custom** action and keeps its spelling. Two keys naming the same action are rejected. |
| `Tasks` | ✅ | The action's ordered task tree — exactly the same task syntax as everywhere else ([Tasks](./deploy-v2-tasks)). |
| `Repeatable` | ❌ | Overrides the action's [run mode](#once-vs-repeatable). |
| `Delay` | ❌ | Wait before every start of the action (`5m`, `30s`, or minutes). See [Triggers](./deploy-v2-triggers#action-fields). |
| `Rule` | ❌ | Action-level gate checked before the action's tasks run, whatever started it. |
| `OnRuleUnmet` | ❌ | `Fail` (default) or `Skip` — what an unmet action `Rule` does: fail the run, or skip every task (the run ends `Done`). |
| `Triggers` | ❌ | When the agent starts the action by itself. See [Triggers](./deploy-v2-triggers). |
| `Description` | ❌ | Free text for authors and UIs. |

`install` is **not** required. It is only the action a normal deploy runs (auto-deploy after
delivery, or the install-only start endpoint), so a release that is never deployed that way may
define only the actions it needs.

### Legacy manifests

A manifest with a top-level `Tasks:` list (and no `Actions:`) still works: its tasks become the
`install` action. Use one form or the other — a manifest with **both** `Tasks:` and `Actions:` is
rejected.

:::caution Deprecated
A top-level `Tasks:` is supported for backward compatibility only. New manifests should use
`Actions:`.
:::

## Once vs. repeatable

Every action runs in one of two modes:

| Mode | Default for | Behavior |
|---|---|---|
| **Once** | `install`, `uninstall` | Keeps progress. A run that failed or was interrupted **resumes** from the first unfinished task. An action that already finished `Done` is **not re-run** — starting it again returns immediately and re-reports its status. |
| **Repeatable** | every other action — `configuration`, `restart`, `up`, `down`, `revert`, and custom actions | Starts **fresh** every time — every task runs again on each invocation. |

Set `Repeatable: true` / `false` on an action to override its default.

For example, this manifest makes `restart` a **once** action even though it is repeatable by
default:

```yaml
ReleaseId: ID.X@1.0.0
Type: Deploy/V2
Actions:
  Install:
    Tasks:
      - Type: Execute/v2
        DeployType: MSI
        ExeFile: a.msi
  Uninstall:
    Tasks:
      - Type: Execute/v2
        DeployType: MSI_Uninstall
        Target: "{ProductCode}"
  restart:
    Repeatable: false
    Tasks:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: restart.ps1
```

Here, `Install` and `Uninstall` use their default once mode. `restart` also preserves progress
and skips a completed run because of its explicit override. Set `Repeatable: true` instead to
start fresh on every invocation.

A once action becomes runnable again when a later **state-changing** action finishes after it:
`install` → `uninstall` → `install` runs the install again.

## What an action does to the component state

When an action finishes `Done`, the release's component state follows the action:

| Action | Component state |
|---|---|
| `install` | `Installed` |
| `uninstall`, `revert` | `Uninstalled` — a `revert` undoes this release, whatever it restores in its place |
| any other (`configuration`, `restart`, `up`, `down`, custom) | unchanged |

While a state-changing action (`install` / `uninstall` / `revert`) is running, the component is
in `Deploy`. Lifecycle actions such as `restart` run on an installed component and never flip its
state. The same rule applies to the view of child devices on their orchestrator.

## Running an action

### From the API

| Request | What it does |
|---|---|
| `POST /api/v2/actions/{catalog_id}/{action}` | Start the action, with an optional JSON body `{ "params": { … } }` (no body ≡ no params). Returns the action's status, or `202` with the start time when it is [delayed](#delayed-starts). |
| `GET /api/v2/actions/{catalog_id}/{action}` | That action's status (`404` until it has run once). |
| `POST /api/v2/actions/{catalog_id}/{action}/pause` | Pause the running action (`404` when it isn't running). A later start resumes it. |
| `GET /api/v2/actions/{catalog_id}` | The release's actions, each with its `repeatable` flag and `triggers`. |
| `GET /api/v2/actions/overall`, `GET /api/v2/actions/schedule` | Counts of this device's actions, and the [schedule](./deploy-v2-triggers#actions-api) of triggered actions. |

The same operations under `/api/v2/deploy/action/{catalog_id}/{action}` (start, status, `/pause`) and
`GET /api/v2/deploy/{catalog_id}/actions` still work and are deprecated. Their starts keep the older
contract (`200` with the status) and are never delayed.

**Params.** A start may carry `key → value` text params, plus an optional `nested` list naming the
keys that also reach every action this start calls (local `Deploy/v2` and `FleetDeploy/v2` children
alike; they stay nested all the way down). By default nothing is nested.

```json
{ "params": { "repeatable": "true", "preRelease": "ID.App@1.2.0" }, "nested": ["repeatable"] }
```

- **Every param** is readable in each action it reaches as `{Param.<key>}` / `$.param.<key>`.
- **A param named like a property of the action's YAML** (first letter's case ignored — `repeatable`
  for `Repeatable`) **overrides that property** for this run; e.g. `"repeatable": "true"` re-runs a once
  action that is already `Done`. The value is read as YAML (`true` → a boolean); a value that doesn't
  fit is ignored with a warning. `Tasks`, `Rule` and `Triggers` are never overridden; `Delay` and
  `OnRuleUnmet` are, like `Repeatable`. Task fields are made overridable by writing
  them as placeholders, e.g. `ExecutionTimeoutMin: "{Param.timeout|15}"`.
- **`forceResume: "true"`** is a plain param the engine reads: it forces a resume past persisted
  task-state drift (an edited `install.yaml`).
- An entry in `nested` with no value in `params` is ignored with a warning.

```bash
curl -X POST http://localhost:2220/api/v2/actions/ID.App@2.0.0/revert \
  -H 'Content-Type: application/json' \
  -d '{ "params": { "preRelease": "ID.App@1.2.0" } }'
```

#### Delayed starts

A `delay` param (`"5m"`, `"30s"`, or minutes; literal text only), else the action's `Delay`, makes the
start wait: the answer is `202` with `{ "catalogId", "action", "runAt" }`, and the start is stored in the
action's run state, so it survives an agent restart and runs with the params it was given. A later delayed
start of the same action replaces the waiting one. Any action can be delayed, `install` included. The
action's `Delay` also holds back auto-deploy on pull and CDN / orchestrator commands; nested starts and
the older `/api/v2/deploy/…` start routes are never delayed.
The waiting start is stored as `api` (the run sees `{Trigger.id}` = `api`, `{Trigger.kind}` = `at`) and
waits while `deploy.triggers_enabled` is `false`; see [Triggers](./deploy-v2-triggers#waiting-starts).

An overridden property is logged at `info`, and the run keeps its params (and `nested` keys) in its
[run state](./deploy-v2-how-it-works#run-state), so it is visible why the run behaved differently.

A start that **resumes** an earlier run (a once action continuing from its last incomplete task, or a run
continuing after a reboot) defaults to the params that run was started with, so an automatic resume (e.g.
after an agent restart) needs none. Any param passed with the resuming start **overrides** the stored value
of the same key (or adds a new one), so a mistaken value can be corrected; the overridden keys are logged
at `info` and the run stores the merged params.

:::caution `force_resume` is deprecated
The `force_resume` query flag (on this endpoint and on `POST /api/v2/deploy/start/{catalog_id}`)
still works as an alias of a **nested** `forceResume` param (a value in the body wins) and logs a
deprecation warning. Pass `{ "params": { "forceResume": "true" }, "nested": ["forceResume"] }` instead.
:::

Responses to know:

- **`409 Conflict`** — that action is already running for the release. Only **one run per
  release + action** at a time; *different* actions of the same release can run side by side
  (for example a `configuration` while a `restart` is still going).
- **`400 Bad Request`** — the delivered manifest doesn't declare that action, the body isn't valid JSON
  of the shape above, or a `delay` param isn't a duration. An empty body means no params.

These checks run **before** the action's status is reset to `Start`, so a rejected start never
leaves a stale `Start` behind. A `409` leaves the running action's status untouched; any other
rejected start is written to the release's deploy log (`Deploy V2 start rejected for …`) and
marks that action `Error`.

The older install-only endpoints — `POST /api/v2/deploy/start/{catalog_id}`,
`GET /api/v2/deploy/{catalog_id}` and `POST /api/v2/deploy/pause/{catalog_id}` — still work and act
on the `install` action; the start accepts the same optional `{ "params": …, "nested": … }` body and is
never delayed. They are deprecated in favor of the action endpoints above.

### Listing actions without a delivery

`GET …/actions` first reads the release **metadata**, then falls back to the delivered manifest:

| Metadata key | Effect |
|---|---|
| `supportedActions` | `["install", "restart", …]` — the action names. Lets a UI list actions before the release is delivered. An empty list counts as absent: the names come from the delivered manifest. |
| `repeatableActions` | `["restart", …]` — exactly the actions shown as repeatable (an empty list means none). Without it, the manifest's setting (or the action's default) is used. |

The list is for display only — running an action always follows the delivered manifest.

### From another task

A `Deploy/v2` task runs an action of a release on this device; a `FleetDeploy/v2` task runs it on
the matched devices of the managed fleet. Both take an **`Action`** selector:

```yaml
Tasks:
  - Type: Deploy/v2              # run this release's own `configuration` action
    Action: configuration
  - Type: Deploy/v2              # run another release's `uninstall` action
    ReleaseId: ID.OldService@1.0.0
    Action: uninstall
  - Type: FleetDeploy/v2         # restart the service on every matched device
    Action: restart
    Rule:
      conditions:
        and:
          - { field: $.device.type, operator: equals, value: edge-sensor }
```

- **`ReleaseId`** is optional — omitted (or equal to the manifest's own) means **this release**.
  Any other release must be a registered dependency (see [Orchestrator](./deploy-v2-orchestrator)).
  It may also be a placeholder reading `{Param…}` / `{Const…}` such as `{Param.preRelease|Const.preRelease}`,
  resolved before the first task runs (see
  [Reverting to a given release](./deploy-v2-action#reverting-to-a-given-release)).
- A self-targeted action must exist in this manifest, or the manifest is rejected. Any action of this
  release may be invoked, `install` included: a done `install` is skipped as already done unless the
  start passes `repeatable` as a nested param, which re-runs it. An action calling itself is a cycle.
- Only the params the start marked [`nested`](#from-the-api) reach the invoked action (still marked
  nested); other params stay with the action they were passed to.
- `Action/v2` and `FleetAction/v2` are accepted as aliases of `Deploy/v2` and `FleetDeploy/v2`.
- The invoked action's progress and messages roll up onto the calling task, like any nested
  deploy.

:::caution Always set `Action`
An omitted `Action` falls back to `install`. This fallback is deprecated (a warning is logged) and
will become an error — write the action explicitly.
:::

### From the CDN / orchestrator

`POST /api/cdn/devices/action` accepts an `action`, `params`, and `nested` inside the payload for
`deployStart` (`action` also for `deployPause`):

```json
{
  "action": "deployStart",
  "devices": ["device-17"],
  "payload": { "catalogId": "ID.MyService@3.2.0", "action": "restart", "params": { "mode": "fast" }, "nested": ["mode"] }
}
```

The action and params travel to child agents in the managed-command payload (`params` and
`nestedParams` on `ReactiveCommandEventDto`), and their status reports carry the action back, so each
action is tracked separately on the orchestrator too. An omitted `action` means `install`. The
payload's `force` flag is deprecated: it is copied into a nested `params.forceResume` (a value in
`params` wins).

## Validation is per action

Running an action validates the manifest **shell** (release id, `Type`, at least one action) and
then **only that action's tree** — plus every action it invokes through `Deploy/v2` (self or
another release), followed all the way down. A broken or artifact-missing sibling action never
blocks an unrelated one; it is validated when it is itself run.

Loops are rejected by **release + action**: `A → B → A` across releases and
`configuration → restart → configuration` within one release both fail with an
"action cycle detected" / "dependency cycle detected" error.

A loop through a `Deploy/v2` task that has a `Rule` is a **conditional cycle** and passes validation —
the rule is its stop condition. At run time an action is still never re-entered while it runs: if the
rule lets the call through, that task fails with the cycle error. Gate the call on the calling chain:

```yaml
Actions:
  reload:
    Tasks:
      - Type: Deploy/v2
        Action: configuration
        OnRuleUnmet: Skip
        Rule:
          conditions:
            and:
              # skip when configuration is already running above this reload
              - { field: "$.caller.chain", operator: not-contains, value: configuration }
```

`$.caller.chain` lists every calling action, the origin first; `$.caller.origin` is the action that
started the chain. On a direct start the chain is empty, so the call runs.

## Status and logs

- Each action keeps its **own status row**, so running `restart` never overwrites the `install`
  status. The release status view shows the most recent **state-changing** action (`install`,
  `uninstall`, `revert`).
- Every action of a release writes into the same deploy log,
  `<logs_dir>/deployments/<catalog_id>.log`; the engine's lines name the action
  (`… action 'restart' …`) so runs are easy to tell apart.
- A task's optional **`Name`** is used as its label in the log and status lines.

## See also

- [Tasks](./deploy-v2-tasks)
- [Orchestrator](./deploy-v2-orchestrator)
- [Logging & Status](./deploy-v2-logging-and-status)
- [Example](./deploy-v2-example)
