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
  A[POST /api/v2/server-snapshot] --> B["release getapp-server-snapshots@#lt;time#gt;<br/>install.yaml · resources.yaml · scripts"]
  B -->|dependencies| C[released releases of the snapshot<br/>+ server components]
  B --> D[agent downloads it<br/>install = GetOut: config files + docker-images.tar]
  D -->|disk carried over| E[agent on the target network<br/>GetIn: install server components, upload files, push images, import]
```

## Create a snapshot

```bash
curl -X POST "$GETAPP/api/v2/server-snapshot" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "serverPlatform": "server_platform", "targetOs": "windows", "publish": true }'
```

| Body field | Default | Meaning |
|---|---|---|
| `keys` | — | Partial snapshot: only these resources (`<kind>/<id>`, e.g. `User/dana`, `UserGroup/lab`, `Release/46.dockers@1.0.0`) **and everything they depend on**. Keys that do not exist go to `skipped`. When set, `kinds` and `includeUsers` are ignored. |
| `kinds` | all | Only these kinds, and what they depend on. |
| `includeUsers` | `true` | Include the roles, user groups and users, as `Role`, `UserGroup` and `User` documents (needs `view-user`). |
| `includeConfigProjects` | `true` | Include config projects (device config projects, config maps) with their active revision. |
| `includeAllConfigRevisions` | `false` | Every revision of each config project (archived and draft too). |
| `targetOs` | `windows` | OS of the agent that downloads the snapshot: its `install` runs `GetOut-<targetOs>`. |
| `includeServerDependencies` | `true` | Include the [server components](#server-components). |
| `serverPlatform` | `TRANSFER_SERVER_PLATFORM` | Platform of the GetApp server whose components are included. |
| `project` | `TRANSFER_SNAPSHOT_PROJECT`, else `getapp-server-snapshots` | Project holding the snapshot releases (created when missing). |
| `version` | current UTC time, e.g. `2026.11.29-t095822` | Release version. An existing version is a `409`. |
| `name` | `<project>-<version>` | Release name. |
| `source` | `TRANSFER_SOURCE_NAME`, else `BASE_PATH` | Server name written into every document. |
| `publish` | `true` | Release the snapshot (offerable to agents); `false` leaves it a draft. |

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
  "targetOs": "windows",
  "serverPlatform": "server_platform",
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
| `get-out.sh` / `get-out.ps1` | Run by `install`: fetches config files through the agent and saves the docker images into `docker-images.tar`. |
| `get-in.sh` / `get-in.ps1` | Run by `GetIn-<os>`: uploads files and images to the target and imports `resources.yaml`. |

A file identical to the same file of an earlier snapshot is not uploaded again; the new release references the
existing object.

### Dependencies

Every **released** release in the snapshot (earlier snapshots excepted) is registered as a **dependency** of
the snapshot release, so an agent that downloads the snapshot also downloads their files and pulls their
docker images. They are only downloaded: the snapshot's `install` does not install them.

Config projects cannot be release dependencies; `get-out` fetches their files through the agent instead.

### Server components

The target server's own components travel with the snapshot and are installed before the import. They are
taken from the platform named in the request's `serverPlatform`. When the request has no `serverPlatform`,
the platform comes from the `TRANSFER_SERVER_PLATFORM` environment variable of the upload service (see
[Settings](#settings-upload-service)). For that platform, the snapshot takes the
**latest released release of every project offered to the platform's device types** (config projects
excepted; latest = highest semver, else the most recently released). Those releases:

- are dependencies of the snapshot (downloaded with it, not installed by `install` / `GetOut`);
- are installed by `GetIn-<os>`, one `Deploy/v2` task each, **before** the get-in script runs.

Without a platform in the request or in `TRANSFER_SERVER_PLATFORM`, the request is a `400` — unless it sets
`includeServerDependencies: false`. An unknown platform is a `404`. Each server component must be a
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
    Description: "Runs GetOut-windows"
    Tasks:
      - Name: "GetOut-windows"
        Type: Deploy/v2
        Action: "GetOut-windows"
  GetOut-linux:
    Description: "linux: download the config files of the device config projects through this agent, and save the docker images of the dependency releases into docker-images.tar"
    Repeatable: true
    Tasks:
      - Name: "save docker images (linux)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-out.sh
        ExecutionTimeoutMin: 360
  GetIn-linux:
    Description: "linux: install the 1 server component(s), then upload the release and config files to the target MinIO, push the docker images to the target registry, then import resources.yaml (166 resources + 23 roles / user groups / users)"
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
  GetIn-dry-run-linux:
    Description: "linux: check the local files and images and report what the import would do on the target, writing nothing"
    Repeatable: true
    Tasks:
      - Name: "get in, dry run (linux)"
        Type: Execute/v2
        DeployType: Script
        ExeFile: get-in.sh
        Arguments: "--config {ConfigPath.transfer} --dry-run"
        ExecutionTimeoutMin: 360
  # GetOut-windows / GetIn-windows / GetIn-dry-run-windows: the same with the .ps1 scripts
  # (-Config {ConfigPath.transfer}, -DryRun)
```

Snapshots created before server components existed have no `# server components` header lines and no install
task in `GetIn-<os>`; their dependency line reads `not installed (get-in reads ...)`.

| Action | Runs | Where |
|---|---|---|
| `install` | `GetOut-<targetOs>` | On the agent that downloads the snapshot (runs once, on install) |
| `GetOut-linux` / `GetOut-windows` | `get-out.sh` / `get-out.ps1` | Fetches the config files and saves the docker images images  (repeatable) |
| `GetIn-linux` / `GetIn-windows` | `install` of each server component, then `get-in` | On the agent that can reach the target server (repeatable) |
| `GetIn-dry-run-linux` / `GetIn-dry-run-windows` | `get-in` with `--dry-run` / `-DryRun`; no server component installed | Reports what the import would do, writing nothing |

How the pieces work:

- **`Type: Deploy/v2` with `Action`** runs another action of the same manifest (`install` → `GetOut-<os>`).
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

Environment variables of the upload service.

| Variable | Default | Meaning |
|---|---|---|
| `TRANSFER_SERVER_PLATFORM` | — | Name of the platform of the GetApp server, used when a snapshot request has no `serverPlatform`. Set it to the platform your server components are offered to (e.g. `server_platform`). |
| `TRANSFER_SNAPSHOT_PROJECT` | `getapp-server-snapshots` | Default project of the snapshot releases |
| `TRANSFER_SOURCE_NAME` | `BASE_PATH` | Server name written into the documents |
| `TRANSFER_SCRIPTS_DIR` | `scripts/snapshot` | Where the default scripts are read from (a missing script fails the snapshot) |
| `TRANSFER_SCRIPT_UPLOAD_URL_EXPIRY_SEC` | `900` | Lifetime of a script upload URL |
| `TRANSFER_RPC_TIMEOUT_MS` | `120000` | Timeout of the list / export calls to the other microservices |

On the api gateway: `TRANSFER_SNAPSHOT_TIMEOUT_MS` (default 15 minutes), `TRANSFER_IMPORT_TIMEOUT_MS`
(10 minutes per document) and `TRANSFER_LIST_TIMEOUT_MS` (2 minutes).

---

[← Previous: Import](./import) | [Next: get-out & get-in Scripts →](./snapshot-scripts)
