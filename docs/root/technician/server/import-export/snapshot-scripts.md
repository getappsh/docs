---
id: snapshot-scripts
title: Snapshot Scripts (get-out / get-in)
sidebar_label: get-out & get-in Scripts
sidebar_position: 5
---

# Snapshot Scripts: get-out and get-in

Every [server snapshot](./server-snapshot) carries four scripts, one pair per agent OS:

| Script | Run by | Does |
|---|---|---|
| `get-out.sh` / `get-out.ps1` | `install` → `GetOut-<os>`, on the agent that downloads the snapshot | Fetches the config files through the agent and saves the docker images into `docker-images.tar` |
| `get-in.sh` / `get-in.ps1` | `GetIn-<os>`, on the agent that can reach the target server | Uploads files and images to the target, then imports `resources.yaml` |

The typical flow: an agent on the source network downloads the snapshot and its dependencies, and its
`install` runs get-out. The agent's data disk is carried to the disconnected network, where `GetIn-<os>`
installs the server components and runs get-in.

```mermaid
sequenceDiagram
  participant S as Source server
  participant A as Agent (source side)
  participant B as Agent (target side)
  participant T as Target server
  S->>A: snapshot release + dependency releases (files, images pulled)
  Note over A: install → get-out<br/>config files via the agent API<br/>docker images → docker-images.tar
  A-->>B: data disk carried over
  Note over B: GetIn → install server components → get-in
  B->>T: files → MinIO (S3)
  B->>T: images → docker registry
  B->>T: resources.yaml → POST /api/v2/import
```

## Where everything is on the agent

Under `{data_dir}/data/comps/`:

| What | Folder |
|---|---|
| The snapshot: scripts, `resources.yaml`, `docker-images.tar` (made by get-out) | `<snapshot project>/<version>/` |
| Files of a release the snapshot depends on (with its `images-list.txt`, if it has one) | `<project>/<version>/` |
| Files of a device config revision (with the config map files that apply to the device) | `config_<deviceId>/<version>/[<group>/]` |

The scripts run from the snapshot folder; `comps` is two folders up. They learn which releases and files the
snapshot holds from `resources.yaml`, and use those the agent actually has: a release counts when its folder
exists.

## get-out

1. **Config files.** Config projects cannot be release dependencies, so their files are not downloaded with
   the snapshot. For every *active* device config revision (`config:<deviceId>`) in `resources.yaml` that has
   files, get-out asks the agent to sync that device's config (`POST <agent>/api/cdn/config/devices/sync`),
   then waits until every file is in `config_<deviceId>/<version>/` with the right sha256 (up to 30 minutes).
   Config map files arrive with the configs of the devices they apply to. Archived revisions cannot be
   fetched: their import reports `files-not-here` unless the target already has the files.
2. **Docker images.** The agent pulled the images of the dependency releases into docker, which a disk
   carried to another network does not hold. get-out saves every installation image of the downloaded
   releases, plus the images of their [`images-list.txt`](#extra-images-images-listtxt), into
   `docker-images.tar` next to the scripts. Each image is saved once.

A config file that does not arrive, a missing image or a missing docker makes it exit 1.

| Option (sh / ps1) | Default |
|---|---|
| `--agent-url` / `-AgentUrl` | `http://localhost:2220` (the agent's `GATEWAY_PORT`) |
| `--config-timeout` / `-ConfigTimeout` | `1800` seconds |
| `--images-list` / `-ImagesList` | `images-list.txt` |
| `--resources`, `--comps`, `--out` / `-Resources`, `-Comps`, `-Out` | `resources.yaml`, two folders up, `docker-images.tar` |

## get-in

1. **Files.** Uploads to the target MinIO, at the object key each file has on the source:
   - the installation files of every release in `resources.yaml` that this agent downloaded, after checking
     their sha256 (releases this agent did not download are reported and skipped). A file of a downloaded
     release that is missing or has another sha256 is reported and not uploaded; the import still runs and
     sets that file in error state (see [Import](./import#releases-with-missing-files));
   - the config files get-out fetched: a device config revision's files from its device folder, a config map's
     files from any device folder holding them with the same sha256.

   A file already on the target with the same size is skipped. Uploads are signed with AWS Signature V4.
2. **Docker images.** Loads `docker-images.tar`, retags every image of the downloaded releases and of their
   `images-list.txt` to `dockerRegistry` and pushes it. The source registry host is replaced:
   `harbor.src:5000/team/app:1.0` becomes `<dockerRegistry>/team/app:1.0`, and `busybox:1.36` becomes
   `<dockerRegistry>/busybox:1.36`. Without `dockerRegistry` images are not pushed and keep their names.
3. **Import.** Posts `resources.yaml` — with the new image names — to
   `<targetUrl>/api/v2/import?failOnError=true`. The import binds the uploaded files by sha256, so releases
   and config revisions arrive with their files. It prints what did not import (`pending`, `files-not-here`,
   `failed`) and the counts.

When an upload of a file or an image fails, nothing is imported.

`--dry-run` / `-DryRun` (the `GetIn-dry-run-<os>` actions) checks the local files and images and asks the target
what the import would do (`?dryRun=true`). Nothing is uploaded, pushed or written.

| Option (sh / ps1) | Default |
|---|---|
| `--config` / `-Config` | required: the `transfer` group file (`{ConfigPath.transfer}`) |
| `--dry-run` / `-DryRun` | off |
| `--images-tar` / `-ImagesTar` | `docker-images.tar` next to the script |
| `--images-list` / `-ImagesList` | `images-list.txt` |
| `--resources`, `--comps` / `-Resources`, `-Comps` | `resources.yaml`, two folders up |

## The `transfer` config group

get-in reads its settings from the agent's configuration, not from environment variables. Add a
[GetConfig](/docs/root/technician/agent/configurations/getconfig) group named **`transfer`** to the agent that
runs `GetIn` (in its device config project, or in a config map linked to it). The manifest passes the
group's file with `{ConfigPath.transfer}`, so no value appears in the manifest or the deploy log.

```yaml
# target server
targetUrl: https://getapp.target.local        # required
targetToken: eyJhbGciOi...                    # an access token, or the three keys below
tokenUrl: https://keycloak.target.local/realms/getapp/protocol/openid-connect/token
clientId: getapp-transfer
clientSecret: "..."

# target MinIO (S3): where the release and config files are uploaded
minioUrl: https://minio.target.local:9000
minioAccessKey: getapp
minioSecretKey: "..."
minioBucket: getapp                           # the target server's BUCKET_NAME
minioRegion: us-east-1                        # optional

# target docker registry: where the images are pushed
dockerRegistry: registry.target.local:5000/getapp   # optional: without it, images are not pushed
dockerUser: robot$getapp                            # optional: without it, no docker login
dockerPassword: "..."

insecure: false                               # true: skip TLS certificate verification
```

| Key | Required | Used for |
|---|---|---|
| `targetUrl` | Yes | Base URL of the target GetApp server |
| `targetToken` | Yes, unless `tokenUrl` is set | Bearer token of a user or service account allowed to import every kind in the snapshot. A user's token expires within minutes: prefer client credentials |
| `tokenUrl`, `clientId`, `clientSecret` | Instead of `targetToken` | A client of the identity provider with a service account and the import roles; get-in gets a fresh token on each run |
| `minioUrl`, `minioAccessKey`, `minioSecretKey`, `minioBucket` | When the snapshot has files | The target's MinIO and the bucket its server uses |
| `minioRegion` | No | S3 signature region (default `us-east-1`) |
| `dockerRegistry` | No | Registry and path prefix the images are pushed to |
| `dockerUser`, `dockerPassword` | No | `docker login` before pushing (the password goes through stdin) |
| `insecure` | No | `true` to accept self-signed certificates |

Mark `targetToken`, `clientSecret`, `minioSecretKey` and `dockerPassword` as **sensitive keys** of the group.
Secrets are never printed.

## Extra images: `images-list.txt`

A release can carry images it does not declare as release images: add an `images-list.txt` artifact to the
release, as an **installation file** (the agent downloads only those). One image reference per line; blank
lines and `#` comments are ignored.

```text
# images the target needs that no release declares
registry.src.local:5000/tools/backup:2.1
busybox:1.36
```

The scripts read `<project>/<version>/images-list.txt` of every release in `resources.yaml` that the agent
downloaded, and merge the lists. A release without one is fine. get-out pulls each listed image (if the pull
fails, the copy already in docker is used) and saves it into `docker-images.tar`; get-in retags and pushes it
like the release images. An image listed several times, or also a release image, is handled once.
`--images-list NAME` / `-ImagesList NAME` looks for another file name.

The list is read only for releases in `resources.yaml`: in a partial snapshot, a server component that is not
one of the snapshot's resources is not searched.

## Requirements on the agent

- **Linux:** `bash`, `curl`, `openssl`, `awk`, plus `docker` for images.
- **Windows:** Windows PowerShell 5.1 or PowerShell 7, plus `docker` for images.
- get-out needs docker whenever the snapshot holds images, and the agent's REST API whenever it holds device
  config files.
- On Windows, keep the agent's data path free of spaces: the agent splits a script's arguments on whitespace.

## Running by hand

```bash
cd {data_dir}/data/comps/<snapshot project>/<version>
./get-out.sh                                     # config files + docker images -> docker-images.tar
./get-in.sh --config transfer.yaml --dry-run     # what would happen
./get-in.sh --config transfer.yaml               # files, images, import
```

```powershell
.\get-out.ps1
.\get-in.ps1 -Config C:\path\transfer.yaml -DryRun
.\get-in.ps1 -Config C:\path\transfer.yaml
```

| Exit code | get-out | get-in |
|---|---|---|
| `0` | Done | Imported |
| `1` | A config file or an image is missing (or docker is) | A file, an image or a resource failed |
| `2` | Usage or docker error | Usage, configuration or connection error |

The scripts can be replaced per server: see [Replace a snapshot script](./server-snapshot#replace-a-snapshot-script).

---

[← Previous: Server Snapshot](./server-snapshot)
