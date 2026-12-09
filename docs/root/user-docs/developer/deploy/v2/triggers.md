---
id: deploy-v2-triggers
title: Triggers
sidebar_label: Triggers
sidebar_position: 10
---

# Triggers

An action can declare **when the agent starts it by itself** — at agent start, at a time, on an
interval, when a rule turns true, or on an agent event. A triggered run is an ordinary run of the
action: status, progress, logs, SSE and the upstream report are the same as for a start from the API.

```yaml
Actions:
  poll-status:
    Delay: 0                       # default wait before every start of this action
    OnRuleUnmet: Skip              # an unmet Rule skips the run (default: Fail)
    Rule:                          # action-level gate, checked for every way of starting
      conditions:
        and:
          - { field: "$.device.battery.level", operator: lt, value: 20 }
    Triggers:
      - { On: Start, Delay: 3h }                                     # 3h after install / agent start
      - { On: At, Time: 2026-12-25T03:00:00+02:00 }                  # once, at that time
      - { On: Interval, Every: "{Config.poll.every|5m}", Jitter: 1m }
      - { On: Rule, Every: 1m, For: 2m }                             # the Rule turned true and held 2m
      - { On: Event, Event: network.connected, Delay: 1m, MaxWait: 10m }
    Tasks:
      - Type: Execute/v2
        DeployType: API
        Target: "http://localhost:8080/status"
```

Only a **repeatable** action that does not change the component state can have triggers — not
`install`, `uninstall` or `revert`. A run is identified by its release and action, so a trigger
that comes due while the action is running is **skipped** (logged), and two triggers due together
start it once. Nothing is queued.

## Action fields

| Field | Description |
|---|---|
| `Delay` | Wait before every start of the action, `install` included. A trigger's own `Delay` wins; a start's `delay` [param](./deploy-v2-lifecycle-actions#from-the-api) overrides it. Applies to `/api/v2/actions` starts, auto-deploy on pull and CDN / orchestrator commands; nested starts and the older `/api/v2/deploy/…` start routes are never delayed. |
| `Rule` | Rule checked right before the action's tasks run, whatever started it (trigger, API, a `Deploy/v2` task, the orchestrator). |
| `OnRuleUnmet` | `Fail` (default) — the run fails; `Skip` — every task is `Skipped` and the run ends `Done`, the reason in its status. A rule that cannot be evaluated always fails. |
| `Triggers` | The list below. A param never overrides `Triggers`, `Rule` or `Tasks`. |

A trigger start is checked against the `Rule` inside the run, like any other start, so `OnRuleUnmet`
decides: with the default `Fail` an unmet rule fails the run; use `Skip` for a check that should just
end the run `Done`.

## Trigger kinds

Each trigger picks a kind with `On`. Fields that don't apply to a kind are ignored, as are unknown fields.

### `Start` — when triggers are registered

Fires when the release becomes installed, at every agent start, and when triggers are turned back on.

```yaml
- { On: Start, Delay: 3h }
```

| Field | Required | Meaning |
|---|---|---|
| `Delay` | ❌ | Wait after install / agent start before starting. |

### `At` — once, at a time

Fires once at `Time`, while the action has not run since then.

```yaml
- { On: At, Time: 2026-12-25T03:00:00+02:00 }
```

| Field | Required | Meaning |
|---|---|---|
| `Time` | ✅ | RFC 3339 time **with an offset**. |
| `Misfire` | ❌ | `Skip` (default): a time that passed while the agent was down is dropped. `Run`: it runs once when the agent is back. |

### `Interval` — on a fixed rhythm

Starts the action every `Every`, counted from the **previous start**. Use it for periodic jobs.

```yaml
- { On: Interval, Every: 5m, Jitter: 1m }
```

| Field | Required | Meaning |
|---|---|---|
| `Every` | ✅ | How often to **start** the action. At least `deploy.trigger_min_every_secs` (env `DEPLOY_TRIGGER_MIN_EVERY_SECS`, default 60 seconds). |
| `Jitter` | ❌ | A fixed per-device offset in `[0, Jitter)`, so a fleet on the same rhythm doesn't start together. |
| `Misfire` | ❌ | `Skip` (default) moves on to the next slot after downtime; `Run` runs the missed slot once when the agent is back. |

The next slot counts from the **previous start**, so a `Delay` on an interval lengthens the period, and
a missed slot run with `Misfire: Run` starts a fresh period.

### `Rule` — when a condition becomes true

Checks the action `Rule` every `Every`. It fires **once** when the rule turns true and has stayed true
for `For`, and fires again only after the rule goes false. Use it to react to a change, not to
repeat a job.

```yaml
- { On: Rule, Every: 1m, For: 2m }
```

| Field | Required | Meaning |
|---|---|---|
| `Every` | ✅ | How often to **check** the rule (not how often to start). Same minimum as `Interval`. |
| `For` | ❌ | How long the rule must stay true before firing (default `0`: fire on the first true check). Going false resets it. |

Needs an action-level `Rule`: that rule is the condition being watched.

### `Event` — on an agent event

Fires on each [agent event](#events) named `Event`.

```yaml
- { On: Event, Event: network.connected, Delay: 1m, MaxWait: 10m }
```

| Field | Required | Meaning |
|---|---|---|
| `Event` | ✅ | The event name. |
| `Delay` + `Collapse` | ❌ | Wait after the event. With `Collapse: Latest` (the default here) each new event restarts the wait, so a burst starts the action once, after it settles. |
| `MaxWait` | ❌ | With `Latest`: never wait longer than this from the first event of the burst. At least the `Delay`. |

### Fields every kind accepts

| Field | Meaning |
|---|---|
| `Name` | The trigger id: unique in the action, not all digits, not `api` (reserved for delayed API starts). Without it the id is the trigger's position (`0`, `1`, …). Shown as `{Trigger.id}` and in `/actions/schedule`. |
| `Delay` | Wait after the trigger fires, then start. Wins over the action's `Delay`. Every start waits through `Delay`; the waiting start is stored, so it survives a restart. |
| `Jitter` | A fixed per-device offset in `[0, Jitter)` added to the start time — to the scheduled time for `Start` / `At` / `Interval`, to the fire time for `Event` / `Rule` — so a fleet doesn't start together. |
| `Collapse` | `Event` / `Rule`: what a new fire does to the same trigger's start that is still waiting: `Latest` replaces it and restarts the wait (default for `Event`); `Earliest` keeps it and counts the fire (default for `Rule`). Has an effect only with a `Delay` or `Jitter`. |
| `MaxWait` | `Event` / `Rule`: upper bound from the first fire to the start when `Latest` keeps restarting the wait. |
| `Misfire` | `Skip` (default) or `Run`, for a start that came due while the agent was down. |

## Durations

`Every`, `Delay`, `Jitter`, `For` and `MaxWait` take:

- text with a unit — `30s`, `5m`, `3h`, `1d`;
- a bare integer — **minutes** (`5` is five minutes);
- a placeholder — `"{Config.poll.every|5m}"`, read when the trigger is armed or fires. It may read
  `Device`, `Config`, `Release`, `Installed` and `Const` (values that exist before a run) and follows
  the `|` fallback chain. Any other source fails validation.

A malformed value is an error, never zero; the maximum is 365 days. A placeholder that does not
resolve writes no start and warns once in the release's [deploy log](#logs); the next registration or
fire retries it.

## Waiting starts

Every wait — a `Delay`, an `At` time, the next interval slot — is a **waiting start** stored in the
action's [run state](./deploy-v2-how-it-works#run-state), one per trigger, so it survives an agent
or OS restart. At agent start the agent re-arms every waiting start:

- one that came due while the agent was down (or while triggers were off) is a **missed start**: run
  once with `Misfire: Run`; otherwise an `Interval` moves to its next slot and any other kind is
  dropped (logged).

A delayed API start is a waiting start too (id `api`, kind `at`) with the start's params. It is not
tied to a trigger, so it is kept as is and runs when due, even after a restart — also for a release that
is not installed yet (a delayed `install`).

When a **once** action starts (`install`, `uninstall`, `revert`, or any non-repeatable action), its
other waiting starts are dropped, since it runs only once; a repeatable action keeps them. Uninstalling
a release removes every waiting start of it, with a warning in its deploy log, and resets every action's
[run history](./deploy-v2-how-it-works#run-state) — so after a reinstall an `Interval` counts from the
install, not from a run before the uninstall. The next waiting start of
each action is `scheduledAt` in `GET /api/v2/actions/{catalog_id}`.

### Collapse and `MaxWait`

A new fire of a trigger whose start is still waiting:

| `Collapse` | Effect |
|---|---|
| `Latest` | Replaces the waiting start and restarts the delay, never past `MaxWait` from the first fire. A burst of events runs **once**, after it settles. |
| `Earliest` | Keeps the waiting start and its time; the fire is counted. |

Every collapse is logged with the old and new start time.

## Events

| Event | Fires when | Payload (`{Trigger.payload.*}`) |
|---|---|---|
| `network.connected` | The agent reaches its GetApp server after being disconnected. | `{}` |
| `server.primary` | The confirmed primary server URL changes. | `{ url, previous }` |

## What the run sees

The run reads what started it as `{Trigger.*}` / `$.trigger`:

| Field | Value |
|---|---|
| `id` | The trigger id; `api` for an API start. |
| `kind` | `start`, `at`, `interval`, `rule`, `event`, or `api` (an API start that ran at once; a delayed API start is `at`). |
| `event` | The event name (`event` triggers). |
| `firedAt` | When the trigger fired. |
| `payload` | The event payload. |

A nested start has no trigger; read it with a fallback: `{Trigger.kind|manual}`. A stored run keeps
its trigger (`{Previous.trigger.kind}`).

## Turning triggers off

The agent setting `deploy.triggers_enabled` (env `DEPLOY_TRIGGERS_ENABLED`, default `true`; also
`deployTriggersEnabled` in the device config) is a kill switch. `false` stops rule checks, trigger
starts and every waiting start, delayed API starts included — they stay stored. `true` re-registers
every trigger: a trigger start that came due meanwhile is a [missed start](#waiting-starts) (`Misfire`
decides), and a delayed API start that came due runs once right away.

## Logs

Every trigger line of an action — registered, fired, collapsed, started, skipped because the action is
running, a placeholder that did not resolve, a missed start — is written to the release's deploy log
(`logs/deployments/<catalog_id>.log`) with an `[action: <name>]` prefix, and to the agent log. A
repeated problem is a warning the first time and debug after that. Per-check heartbeats stay in the
agent log at `trace`.

## Actions API

The v2 API has an **Actions** section (`/swagger-ui/v2/`):

| Request | What it does |
|---|---|
| `GET /api/v2/actions/overall` | Counts of this device's actions — `totalCount`, `runningCount`, `doneCount`, `failedCount`, `pausedCount`, `canceledCount`, `scheduledCount`, `pendingCount`, `isIdle` (nothing running, no waiting start due), `allDone` (idle, nothing paused or failed). |
| `GET /api/v2/actions/schedule` | Every action with triggers or waiting starts: `triggers`, `pending` (`triggerId`, `runAt`, `trigger`, `collapsed`), `nextRunAt`, `lastRun`. |
| `GET /api/v2/actions/{catalog_id}` | The release's actions with their `repeatable` flag, `triggers` and `scheduledAt` (next waiting start). |
| `POST /api/v2/actions/{catalog_id}/{action}` | Start the action: `200` with its status, or `202` with `{ catalogId, action, runAt }` when a `delay` param (`"5m"`) or the action's `Delay` applies. A later delayed start of the same action replaces the waiting one. |
| `GET /api/v2/actions/{catalog_id}/{action}` | The action's status (`404` until it has run). |
| `POST /api/v2/actions/{catalog_id}/{action}/pause` | Pause the running action. |

The `/api/v2/deploy/action/…` and `/api/v2/deploy/{catalog_id}/actions` routes still work and are
deprecated in favor of these.

## See also

- [Lifecycle Actions](./deploy-v2-lifecycle-actions)
- [Tasks — run-state sources](./deploy-v2-tasks#run-state-sources)
- [Context](./deploy-v2-context)
