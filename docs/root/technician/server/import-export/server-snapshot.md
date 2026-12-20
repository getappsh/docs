---
id: server-snapshot
title: Server Snapshot
sidebar_label: Server Snapshot
sidebar_position: 4
---

# Server Snapshot

A server snapshot packs this server's resources into a **release** that a GetApp agent downloads. With
the release come the files and docker images of every release in the snapshot, and the
[get-out / get-in scripts](./snapshot-scripts) that carry them to a target server — typically on a
disconnected network — and import everything there.

```mermaid
flowchart LR
  A[POST /api/v2/server-snapshot] --> B["release getapp-server-snapshots@#lt;time#gt;<br/>install.yaml · resources.yaml · scripts · registry-compose.yaml"]
  B -->|dependencies| C[released releases of the snapshot<br/>+ server components]
  B --> D[agent downloads it<br/>install = GetOut: config files + images into the local registry]
  D -->|disk carried over| E[agent on the target network<br/>GetIn: install server components, upload files, push images, import]
```

## Create a snapshot

```bash
curl -X POST "$GETAPP/api/v2/server-snapshot" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "publish": true }'
```

| Body field | Default | Meaning |
|---|---|---|
| `keys` | — | Partial snapshot: only these resources (`<kind>/<id>`, e.g. `User/dana`, `UserGroup/lab`, `Release/46.dockers@1.0.0`) **and everything they depend on**. Keys that do not exist go to `skipped`. When set, `kinds` and `includeUsers` are ignored. |
| `kinds` | all | Only these kinds, and what they depend on. |
| `includeUsers` | `true` | Include the roles, user groups and users, as `Role`, `UserGroup` and `User` documents (needs `view-user`). |
| `includeConfigProjects` | `true` | Include config projects (device config projects, config maps) with their active revision. |
| `includeAllConfigRevisions` | `false` | Every revision of each config project (archived and draft too). |
| `includeServerDependencies` | `true` | Include the [server components](#server-components). |
| `serverPlatform` | `TRANSFER_SERVER_PLATFORM`, else `centralized` | [Server platform](#server-platform): the platform whose components are included, and that a new snapshot project targets. |
| `noServerPlatform` | `false` | No server platform at all: `serverPlatform` and `TRANSFER_SERVER_PLATFORM` are ignored. No server components, a new snapshot project is an `infra` project targeting no platform, and no `server-transfer` config map is set up. In the UI: **No platform**. |
| `project` | `TRANSFER_SNAPSHOT_PROJECT`, else `getapp-server-snapshots` | Project holding the snapshot releases (created when missing, as a system update of the server platform). |
| `version` | current UTC time, e.g. `2026.11.29-t095822` | Release version. An existing version is a `409`. |
| `name` | `<project>-<version>` | Release name. |
| `source` | `TRANSFER_SOURCE_NAME`, else `BASE_PATH` | Server name written into every document. |
| `publish` | `true` | Release the snapshot (offerable to agents); `false` leaves it a draft. |
| `targetOs` | — | Leave out for the default layout (one action per step, tasks gated by `OnRuleUnmet: Skip`). Set `linux` / `windows` for agents that don't support `OnRuleUnmet`: see [Per-OS actions](#per-os-actions). |

The response is a JSON summary; `?format=manifest` downloads the generated `install.yaml` instead.

```json
{
  "name": "getapp-server-snapshots-2026.11.29-t095822",
  "project": "getapp-server-snapshots",
  "version": "2026.11.29-t095822",
  "catalogId": "67.getapp-server-snapshots@2026.11.29-t095822",
  "status": "released",
  "resourceCount": 189,
  "counts": { "Role": 12, "UserGroup": 4, "User": 7, "ProjectType": 4, "Project": 30, "Release": 120, "Rule": 12 },
  "skipped": [],
  "artifacts": [{ "name": "install.yaml", "size": 4123, "sha256": "..." }],
  "dependencies": ["1.test@5.0.0", "46.dockers@1.0.0"],
  "serverPlatform": "centralized",
  "serverComponentsFrom": "system-update",
  "serverDependencies": ["1.test@5.0.0"],
  "customScripts": [],
  "manifest": "ReleaseId: ..."
}
```

Needs every export role (`SNAPSHOT_ROLES`), and `view-user` when roles, user groups and users are included.

## What the release holds

Every artifact is an **installation file** (the agent downloads only those):

| Artifact | Content |
|---|---|
| `install.yaml` | The Deploy/V2 manifest: the actions below. |
| `resources.yaml` | Every resource of the snapshot, in the [export format](./export#the-file), in dependency order (roles, user groups and users first). |
| `get-out.sh` / `get-out.ps1` | Run by `install`: fetches config files through the agent and copies the docker images into the agent's [local registry](./snapshot-scripts#the-local-registry-registry2). |
| `get-in.sh` / `get-in.ps1` | Run by `GetIn`: uploads files and images to the target, points the server at Nexus and imports `resources.yaml`. |
| `registry-compose.yaml` | The agent's local registry (`registry:2`), which the scripts start and remove. Its image: `registry:<TRANSFER_LOCAL_REGISTRY_TAG, default 2>` from the server's `DOCKER_REGISTRY_URL`, else Docker Hub. |
| `images-list.txt` | Only when some exist: the docker images of the snapshot's releases with `isInstallationFile: false`, which the agent does not pull with their release. The scripts copy them too. See [The snapshot's own images-list.txt](./snapshot-scripts#the-snapshots-own-images-listtxt-images-that-are-not-installation-files). |

A file identical to the same file of an earlier snapshot is not uploaded again; the new release references the
existing object. `registry-compose.yaml` is reused across snapshot projects too.

Artifacts marked `isInstallationFile: false` are exported like any other into `resources.yaml`, with the flag.
The agent does not download them; for docker images, the snapshot's `images-list.txt` makes them travel anyway.

### Dependencies

Every **released** release in the snapshot (earlier snapshots excepted) is registered as a **dependency** of
the snapshot release, so an agent that downloads the snapshot also downloads their files and pulls their
docker images. They are only downloaded: the snapshot's `install` does not install them.

Config projects cannot be release dependencies; `get-out` fetches their files through the agent instead.

### Server platform

The snapshot's server platform is `serverPlatform`, else `TRANSFER_SERVER_PLATFORM`, else **`centralized`**.
Discovery creates that platform, with the device type **`server`** (the agent that installs the GetApp server
and runs get-in), at startup when they are missing.

- A platform that does not exist on this server is **never a failure**: the snapshot has no server components
  and targets no platform.
- A **new** snapshot project is a **system update** of the platform (without a platform: `infra`). Publishing a
  snapshot then pins it in the offering tree of the platform's device types, and its policy lets only the
  platform master install it: the agent that downloads snapshots is the master `server` device of the platform.
  An existing snapshot project keeps its type.
- Releasing a system update version does **not** archive its older versions.
- Creating a snapshot creates the config map **`server-transfer`** (when missing), linked to the `server` device
  type: the group `transfer` with every [get-in setting](./snapshot-scripts#the-transfer-config-group), empty.
  It travels with the snapshot; fill it on this server, and set what may not be stored here on the target agent.

### Server components

The target server's own components travel with the snapshot and are installed before the import. For the
server platform, the snapshot takes:

1. the **latest released release of each system update project** of the platform, when it has one (the
   system update's own dependencies are the components);
2. otherwise, the **latest released release of every project offered to the platform's device types** (config
   projects excepted).

Latest = highest semver, else the most recently released. The response's `serverComponentsFrom` says which
was used (`system-update` or `latest-releases`). Those releases:

- are dependencies of the snapshot (downloaded with it, not installed by `install` / `GetOut`);
- are installed by `GetIn`, one `Deploy/v2` task each, **before** the get-in script runs.

`includeServerDependencies: false` leaves them out. Each server component must be a
Deploy/V2 release (it has its own `install.yaml`), or its GetIn task fails.

## install.yaml

```yaml
# install.yaml — getapp-server-snapshots-2026.11.29-t095822 · 166 resources + 23 roles / user groups / users · source http://localhost:3000
# generated 2026-11-29T09:58:22.000Z by Create server snapshot · Role 12 · UserGroup 4 · User 7 · ProjectType 4 · Project 30 · Release 120 · Rule 12
# get-in settings: GetConfig group 'transfer' on the agent (target URL and token, MinIO, docker registry)
# dependencies: 2 release(s) downloaded with this one, not installed by install (get-in reads their files and images from resources.yaml)
#   - 1.test@5.0.0
#   - 46.dockers@1.0.0
# server components (platform server_platform): GetIn installs these 1 before get-in
#   - 1.test@5.0.0
ReleaseId: "67.getapp-server-snapshots@2026.11.29-t095822"
Type: Deploy/V2
Actions:
  install:
    Description: "Runs GetOut"
    Tasks:
      - Name: "GetOut"
        Type: Deploy/v2
        Action: "GetOut"
  GetOut:
    Description: "download the config files of the device config projects through this agent, and copy the docker images of the dependency releases into the agent's local registry (registry:2, in its data folder)"
    Repeatable: true
    Tasks:
      - Name: "copy docker images to the local registry (linux)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-out.sh
        ExecutionTimeoutMin: 360
        Rule:
          conditions:
            and:
              - { field: device.os.name, operator: equals, value: "linux" }
        OnRuleUnmet: Skip
      - Name: "copy docker images to the local registry (windows)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-out.ps1
        ExecutionTimeoutMin: 360
        Rule:
          conditions:
            and:
              - { field: device.os.name, operator: equals, value: "windows" }
        OnRuleUnmet: Skip
  GetIn:
    Description: "install the 1 server component(s), then upload the release and config files to the target MinIO, push the docker images to the target registry, point the server at the Nexus registry, then import resources.yaml (166 resources + 23 Keycloak roles / user groups / users)"
    Repeatable: true
    Tasks:
      - Name: "install 1.test@5.0.0"
        Type: Deploy/v2
        ReleaseId: "1.test@5.0.0"
        Action: install
      - Name: "get in (linux)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-in.sh
        Arguments: "--config {ConfigPath.transfer}"
        ExecutionTimeoutMin: 360
        Rule: { conditions: { and: [{ field: device.os.name, operator: equals, value: "linux" }] } }
        OnRuleUnmet: Skip
      - Name: "get in (windows)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-in.ps1
        Arguments: "-Config {ConfigPath.transfer}"
        ExecutionTimeoutMin: 360
        Rule: { conditions: { and: [{ field: device.os.name, operator: equals, value: "windows" }] } }
        OnRuleUnmet: Skip
  GetIn-dry-run:
    # the same two script tasks with --dry-run / -DryRun; no server component installed
```

Snapshots created before server components existed have no `# server components` header lines and no install
task in `GetIn`; their dependency line reads `not installed (get-in reads ...)`.

| Action | Runs | Where |
|---|---|---|
| `install` | `GetOut` | On the agent that downloads the snapshot (runs once, on install) |
| `GetOut` | `get-out.sh` / `get-out.ps1` | Fetches the config files and saves the images again (repeatable) |
| `GetIn` | `install` of each server component, then `get-in` | On the agent that can reach the target server (repeatable) |
| `GetIn-dry-run` | `get-in` with `--dry-run` / `-DryRun`; no server component installed | Reports what the import would do, writing nothing |

How the pieces work:

- **`Rule` with `OnRuleUnmet: Skip`** limits a task to one OS (`device.os.name` equals `linux` / `windows`): the agent
  skips it on the other OS instead of failing. That is how each action carries both scripts; it needs an agent that
  supports `OnRuleUnmet` (otherwise use [per-OS actions](#per-os-actions)).
- **`Type: Deploy/v2` with `Action`** runs another action of the same manifest (`install` → `GetOut`).
  With a `ReleaseId` it runs that action of **another release** the agent has downloaded — how GetIn installs
  the server components. The agent skips an `install` that already completed.
- **`Type: Execute/v2`, `DeployType: Script`** runs a script of the release (`ExeFile`) from the release folder:
  `.sh` with bash, `.ps1` with PowerShell. `ExecutionTimeoutMin: 360` because uploading every file and image
  takes longer than the agent's 15-minute default.
- **`{ConfigPath.transfer}`** is the path of the agent's GetConfig group `transfer`: get-in reads the target URL,
  token, MinIO and registry settings from it, so no secret appears in the manifest or the deploy log. See
  [The `transfer` config group](./snapshot-scripts#the-transfer-config-group).
- **`Repeatable: true`** lets GetOut and GetIn run again (after fixing a setting, or for another target).

No resource document is embedded in `install.yaml`: get-in reads `resources.yaml`.

### Per-OS actions

Agents that don't support `OnRuleUnmet` fail a task whose rule is not met. For them, create the snapshot with
`targetOs` (`linux` or `windows`, the OS of the agent that downloads it):

```bash
curl -X POST "$SERVER/api/v2/transfer/snapshot" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "targetOs": "windows", "publish": true }'
```

`install.yaml` then has one action per OS, without rules:

| Action | Runs |
|---|---|
| `install` | `GetOut-<targetOs>` |
| `GetOut-linux` / `GetOut-windows` | `get-out.sh` / `get-out.ps1` |
| `GetIn-linux` / `GetIn-windows` | `install` of each server component, then `get-in.sh` / `get-in.ps1` |
| `GetIn-dry-run-linux` / `GetIn-dry-run-windows` | get-in with `--dry-run` / `-DryRun` |

Run the action of the agent's own OS. The [drive scripts](./snapshot-scripts#removable-drive-scripts) detect this layout and
run the right one.

## Replace a snapshot script

Each of the 4 scripts can be replaced for every snapshot created afterwards:

```bash
URL=$(curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  "$GETAPP/api/v2/server-snapshot/scripts/get-in.sh" | jq -r .uploadUrl)
curl -T my-get-in.sh "$URL"      # within 15 minutes (TRANSFER_SCRIPT_UPLOAD_URL_EXPIRY_SEC)
```

`POST /api/v2/server-snapshot/scripts/{name}` (`get-in.sh`, `get-in.ps1`, `get-out.sh`, `get-out.ps1`) returns a
presigned upload URL. The custom script is kept in the bucket at `transfer-snapshots/scripts/<name>`;
uploading again replaces it, and deleting the object brings the default back. A snapshot lists the custom
scripts it used in `customScripts`.

## Settings (upload service)

| Variable | Default | Meaning |
|---|---|---|
| `TRANSFER_SERVER_PLATFORM` | `centralized` | Default `serverPlatform` (discovery creates it with the `server` device type) |
| `TRANSFER_SNAPSHOT_PROJECT` | `getapp-server-snapshots` | Default project of the snapshot releases |
| `TRANSFER_SOURCE_NAME` | `BASE_PATH` | Server name written into the documents |
| `TRANSFER_SCRIPTS_DIR` | `scripts/snapshot` | Where the default scripts are read from (a missing script fails the snapshot) |
| `TRANSFER_SCRIPT_UPLOAD_URL_EXPIRY_SEC` | `900` | Lifetime of a script upload URL |
| `TRANSFER_RPC_TIMEOUT_MS` | `120000` | Timeout of the list / export calls to the other microservices |

On the api gateway: `TRANSFER_SNAPSHOT_TIMEOUT_MS` (default 15 minutes), `TRANSFER_IMPORT_TIMEOUT_MS`
(10 minutes per document) and `TRANSFER_LIST_TIMEOUT_MS` (2 minutes).

---

[← Previous: Import](./import) | [Next: get-out & get-in Scripts →](./snapshot-scripts)
