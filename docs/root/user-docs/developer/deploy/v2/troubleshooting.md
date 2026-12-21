---
id: deploy-v2-troubleshooting
title: Troubleshooting
sidebar_label: Troubleshooting
sidebar_position: 9
---

# Troubleshooting

Validating a manifest before you ship it, and debugging one that isn't deploying.

## Validating your manifest

Before shipping, check a manifest against the rules on [Tasks](./deploy-v2-tasks#validation--requirements):

1. **Schema** — PascalCase keys, `Type: Deploy/V2`, a non-empty `Actions` map (or the legacy
   top-level `Tasks`, never both), no two action keys naming the same action
2. **Identity** — `ReleaseId` equals the release you'll deploy it in
3. **Per-task** — each `Execute/v2` supplies its method's input (`ExeFile` for
   MSI/RPM/DEB/Script, `Target` for API, `ExeFile`/`Target` for `*_Uninstall`); each
   `Verification/v2` has a verify method (`API`/`Script`/`SSE`, and a `Message` for SSE); each
   `Revert/v2` has a removal method; each `Deploy/v2` / `FleetDeploy/v2` sets an `Action` that exists
   (in this manifest when it targets itself); each `FleetDeploy/v2` has a `Rule`; each `Group/v2` is
   non-empty; any `Rule` has at least one condition
4. **Ordering** — every `Verification`/`Revert` has a target (a preceding `Execute`, `Deploy`,
   `FleetDeploy`, or `Group` sibling, or an actionable parent); every rebooting task has a nested
   `Verification`
5. **Artifacts** — every `ExeFile` is actually included in the release; every `Deploy/v2`
   target is a registered dependency, delivered (`Done` + artifacts on disk), and itself a V2
   component
6. **Placeholders** — every `{Source.Path}` uses a known source and resolves to a value that fits
   its slot on the target device (a scalar in text; a whole `{Config.*}` group only as a `Body` /
   `Message` value)

At runtime the agent enforces all of these; a failure appears in
`<logs_dir>/deployments/<catalog_id>.log` with the failing stage or task index.

## Symptoms

| Symptom | Likely cause | Where to look |
|---|---|---|
| Deploy `Error` immediately, no task ran | Validation failed (parse/structure/main-release/version) | Deploy log — the `Validation of action '…' failed at stage '…'` line |
| Action `Error` with "Deploy V2 start rejected for …" in the log | The start was refused before running (release not delivered, no `install.yaml`, …) | The reason after the colon on that log line |
| "manifest ReleaseID … does not match requested deploy …" | `ReleaseId` ≠ the deployed release | Manifest `ReleaseId` vs. the release id |
| "Agent version … does not meet minimum required …" | Agent older than `MinAgentVersion` | Manifest `MinAgentVersion`; upgrade agent |
| "artifact not found for …" | An `ExeFile` wasn't delivered | Release contents vs. task `ExeFile` |
| "dependent … is not a registered dependency of …" | The `Deploy/v2` target isn't declared as a dependency of the parent in the catalog | The release's registered dependencies vs. the task `ReleaseId` |
| "delivery … has no artifacts" / "artifact … not found on disk" / "Item downloading not complete" | A release in the tree isn't fully delivered (status **and** state `Done`) or a file is missing | The delivery status/state and the on-disk artifacts |
| "dependent … is not a Deploy V2 component (no install.yaml)" | A dependency isn't V2 | Dependency release must ship `install.yaml` |
| "dependency cycle detected" / "action cycle detected" / "dependency depth exceeded" | A release + action that (directly or indirectly) runs itself, or too-deep nesting | The `Deploy/v2` chain; `DEPLOY_MAX_DEPENDENCY_DEPTH` |
| "Cannot resolve argument placeholder: `{…}`" | Unknown source, missing key, missing config group, or a non-scalar in a text slot | The placeholder and its source; for `{Config.*}`, the device's synced config groups |
| "… resolved to a JSON object/array, expected a scalar value" | A whole `{Config.<group>}` (or an object) used in an argument, target, header or param | Use a group + key path, `{ConfigJson.*}`, or move it to a `Body` value |
| A placeholder that used to read `config.yaml` now fails | `{Config.*}` reads the synced config groups | Switch it to `{DeviceConfig.*}` |
| `409 Conflict` — "action '…' is already running" | The same release + action is already running | Wait for it, or pause it first |
| `400` — "action '…' is not defined in the manifest" | The delivered manifest has no such action | The `Actions` keys of the delivered `install.yaml` |
| "… targets self action '…' which is not defined in this manifest" | A `Deploy/v2` / `FleetDeploy/v2` without a `ReleaseId` names a missing action | Add the action, or fix the `Action` name |
| "specify either a top-level Tasks (legacy) or Actions (new), not both" / "duplicate action" | Both manifest forms used, or two keys for one action (`Install` and `install`) | Keep only `Actions`, with one key per action |
| Starting a once action does nothing | It already finished `Done` | The action's status; run a state-changing action (e.g. `uninstall`) first, or mark it `Repeatable: true` |
| Task fails with "Launch timeout" / "did not complete within …min" | Installer slow or stuck | `LaunchTimeoutSec` / `ExecutionTimeoutMin`; installer behavior |
| Rule task fails on a device that "should" match | Rule condition/field mismatch | The task `Rule` and the device metadata in the log; if the step simply doesn't apply on some devices, set `OnRuleUnmet: Skip` |
| A task shows `skipped — rule not met (OnRuleUnmet: Skip): …` | Its `Rule` did not match this device, so the task and its children were skipped on purpose | The details after the colon, the task `Rule`, and the device metadata |
| Task fails with `Task[…].rule: evaluation error: …` even with `OnRuleUnmet: Skip` | The rule could not be evaluated — most often it reads a field **missing** from the device data (with a non-version operator such as `equals`) | Make sure the device reports the field, or use a version operator (`semver-*`), which treats a missing field as passing |
| `Task[…]: Verification needs a preceding Execute/Deploy/FleetDeploy/Group sibling or an actionable parent` (or `Revert needs …`) | A `Verification`/`Revert` is first in its list, at the top level or directly inside a `Group` | Add a step before it, or nest it under an `Execute` |
| `Task[…]: Group must have a non-empty tasks list` | An empty `Group/v2` | Give the group children, or remove it |
| `Task[…]: a task with CausesReboot: true must have a nested Verification child` | A rebooting task with no nested `Verification` | Add a `Verification` child under the reboot task |
| `Task[…]: SSE Verification requires a Message object` | An `SSE` verification with no `Message` | Add a `Message` object to match stream frames |
| `Task[…]: … requires an ExeFile or a Target` / `requires a Target` | A removal/API/SSE method missing its handle/endpoint | Supply `ExeFile` or `Target` as the method needs |
| A `{Task.<name>…}` resolves empty / fails | The task is unnamed, hasn't run yet in this run, its result has no such path (e.g. `output.<key>` on a text output), or it has `KeepOutput: false` — never readable through `{Previous…}` / `{Action…}`, and lost on a resume after an agent restart | Give the task a `Name`; order it before the reader; check what the handler captures; add a `\|` fallback (`{Task.probe.output.port\|8080}`) |
| "Cannot resolve argument placeholder: `{A\|B}` — no alternative resolved" | No alternative of a fallback chain resolved and there is no literal tail | Add a literal tail (`{A\|B\|default}` or `{A\|}` for empty) |
| "task Name '…' is not unique" | Two tasks of one action share a `Name` (case-insensitive) | Rename one |
| "'…' names task '…' which is not a named task of that action" | A `{Task…}` / `{Previous.task…}` / `{Action.<a>.task…}` or `$.…` rule path names a task that doesn't exist there | Fix the name, or add `Name` to the task |
| "'…' names action '…' which is not defined in this manifest" | `{Action.<a>…}` names a missing action | Fix the action name |
| "… is not a run slot field" / "… is not a task result field" | A path after `Previous` / `Action.<a>` is not `task`/`param`/`caller`/`recorded`/`startedAt`/`finishedAt`, or after a task name is not `status`/`code`/`output`/`error` | Fix the path |
| "… has KeepOutput: false and is never stored" | A stored-run reference to a task that keeps no output | Remove `KeepOutput: false`, or read it as `{Task…}` within the same run |
| "Task[…].mask: '…' must start with 'output'" | A `Mask` path outside the task output | Use `output` or `output.<key>` |
| "target release resolved empty" | A placeholder `ReleaseId` resolved to nothing (e.g. the param was not passed) | Pass the param, or gate the task with a `Rule` + `OnRuleUnmet: Skip` |
| "target release … is neither a registered dependency of … nor a release of the same project" | A placeholder `ReleaseId` resolved to an unrelated release | Pass a dependency or a release of the same project |

## Best practices

- Keep tasks **idempotent** (safe to re-run on resume)
- Prefer **metadata-driven timeouts** over hard-coded numbers where installers vary
- Scope tasks with **rules** instead of shipping the wrong artifact to the wrong device; use
  `OnRuleUnmet: Skip` for optional steps, and keep the default `Fail` for real requirements
- Keep **dependency trees shallow**

## See also

- [Tasks](./deploy-v2-tasks)
- [Lifecycle Actions](./deploy-v2-lifecycle-actions)
- [Logging & Status](./deploy-v2-logging-and-status)
