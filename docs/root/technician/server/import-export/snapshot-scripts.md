---
id: snapshot-scripts
title: Snapshot Scripts (get-out / get-in)
sidebar_label: get-out & get-in Scripts
sidebar_position: 5
---

# Snapshot Scripts: get-out and get-in

Every [server snapshot](./server-snapshot) carries four scripts, one pair per agent OS. Each action has a task per OS,
gated by a rule on the device OS with `OnRuleUnmet: Skip`; the agent runs the one for its own OS:

| Script | Run by | Does |
|---|---|---|
| `get-out.sh` / `get-out.ps1` | `install` → `GetOut`, on the agent that downloads the snapshot | Fetches the config files through the agent and copies the docker images into the agent's [local registry](#the-local-registry-registry2) |
| `get-in.sh` / `get-in.ps1` | `GetIn`, on the agent that installs the target server | Uploads files and images to the target, points the server at Nexus, then imports `resources.yaml` |

The typical flow: an agent on the source network downloads the snapshot and its dependencies, and its
`install` runs get-out. The agent's data directory is carried to the disconnected network, where `GetIn`
installs the server components and runs get-in. The [removable drive scripts](#removable-drive-scripts) do
both sides.

```mermaid
sequenceDiagram
  participant S as Source server
  participant A as Agent (source side)
  participant B as Agent (target side)
  participant T as Target server
  S->>A: snapshot release + dependency releases (files, images pulled)
  Note over A: install → get-out<br/>config files via the agent API<br/>docker images → local registry (registry:2)
  A-->>B: data directory carried over (removable drive), registry storage included
  Note over B: GetIn → install server components → get-in
  B->>T: files → MinIO (S3)
  B->>T: images: local registry → docker registry
  B->>T: resources.yaml → POST /api/v2/import
```

## Where everything is on the agent

Under `{data_dir}/data/comps/`:

| What | Folder |
|---|---|
| The snapshot: scripts, `resources.yaml`, `registry-compose.yaml`, and its own `images-list.txt` when it has one | `<snapshot project>/<version>/` |
| Files of a release the snapshot depends on (with its `images-list.txt`, if it has one) | `<project>/<version>/` |
| Files of a device config revision (with the config map files that apply to the device) | `config_<deviceId>/<version>/[<group>/]` |

The docker images are next to `comps`, in the [local registry](#the-local-registry-registry2)'s storage:
`{data_dir}/data/registry/data/`, with the registry's own image in `{data_dir}/data/registry/registry-image.tar`.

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
   carried to another network does not hold. get-out starts the [local registry](#the-local-registry-registry2)
   and copies into it every installation image of the downloaded releases, plus the images of every
   [`images-list.txt`](#extra-images-images-listtxt): those of the releases, and the snapshot's own list (the
   images of its releases that are not installation files). Each image is copied once. Before copying, it logs
   in to the origin registries of [`sourceRegistries`](#origin-registries-sourceregistries). It saves the
   registry's own image into `registry-image.tar` (once), then removes the registry container.

A config file that does not arrive, an image that cannot be copied, a registry that does not start, or a missing
docker makes it exit 1.

| Option (sh / ps1) | Default |
|---|---|
| `--agent-url` / `-AgentUrl` | `http://localhost:2220` (the agent's `GATEWAY_PORT`) |
| `--config-timeout` / `-ConfigTimeout` | `1800` seconds |
| `--images-list` / `-ImagesList` | `images-list.txt` |
| `--config` / `-Config` | the agent's GetConfig group `transfer` file (only `sourceRegistries` is read) |
| `--resources`, `--comps` / `-Resources`, `-Comps` | `resources.yaml`, two folders up |
| `--registry-dir`, `--registry-port`, `--registry-compose` / `-RegistryDir`, `-RegistryPort`, `-RegistryCompose` | see [The local registry](#the-local-registry-registry2) |

## get-in

1. **Files.** Uploads to the target MinIO, at the object key each file has on the source:
   - the installation files of every release in `resources.yaml` that this agent downloaded, after checking
     their sha256 (releases this agent did not download are reported and skipped). A file of a downloaded
     release that is missing or has another sha256 is reported and not uploaded; the import still runs and
     sets that file in error state (see [Import](./import#releases-with-missing-files));
   - the config files get-out fetched: a device config revision's files from its device folder, a config map's
     files from any device folder holding them with the same sha256.

   A file already on the target with the same size is skipped. Uploads are signed with AWS Signature V4.
2. **Docker images.** **Checks the `docker login`** to the target registry, starts the
   [local registry](#the-local-registry-registry2) on the storage get-out filled, and copies from it to
   `targetDockerRegistry` every image of the downloaded releases and of every `images-list.txt` (the releases'
   and the snapshot's own). The source registry host is replaced: `harbor.src:5000/team/app:1.0` becomes
   `<targetDockerRegistry>/team/app:1.0`, and `busybox:1.36` becomes `<targetDockerRegistry>/busybox:1.36`. Without
   `targetDockerRegistry` images are not pushed and keep their names. When the copies are done, it removes the
   registry container.

   Every Release in the `resources.yaml` it sends gets **`metadata.imagesDict`**: that release's own images that
   get-in pushed under a new name, source name → target name. An `imagesDict` that came from the source (about an
   earlier transfer) is replaced; a release with no renamed image gets none. The import stores the metadata as sent:

   ```yaml
   key: Release/46.app@1.0.0
   data:
     metadata:
       imagesDict:
         "harbor.src:5000/team/app:1.0": "registry.target.local:5000/getapp/team/app:1.0"
         "busybox:1.36": "registry.target.local:5000/getapp/busybox:1.36"
   ```

   An image that cannot be pushed — the login failed, the image is not in the local registry, the registry does
   not start, or the copy failed — does not stop get-in. It is reported and marked `missing: true` on its image entry in `resources.yaml`: the
   releases using it are imported **in review** (`in_review` when published on the source), like a release with a
   missing file. Run GetIn again once the registry works.
3. **Nexus.** When `nexusRegistry` is set, points the GetApp server that `GetIn` just installed at the Nexus
   registry: `helm upgrade <helmRelease> <chart> -n <helmNamespace> --reuse-values --set-string
   repository=<nexusRegistry>/`. The chart is `helmChart`, else the deployed chart (`<name>-<version>.tgz`)
   found among the downloaded releases.

   :::note
   **kubectl and helm must be installed** (and configured for the cluster) on the agent that installs the
   server. Without them, or without the namespace or the chart, the step is reported and skipped.
   :::
4. **Import.** Posts `resources.yaml` — with the new image names and each release's `imagesDict` — to
   `<targetUrl>/api/v2/import?failOnError=true`. The import binds the uploaded files by sha256, so releases
   and config revisions arrive with their files. It prints what did not import (`pending`, `files-not-here`,
   `failed`) and the counts.

When an upload of a file fails, nothing is imported.

`--dry-run` / `-DryRun` (the `GetIn-dry-run` action) checks the local files and images and asks the target
what the import would do (`?dryRun=true`). Nothing is uploaded, pushed or written. The images are checked in the
local registry's storage folder; the registry is not started.

| Option (sh / ps1) | Default |
|---|---|
| `--config` / `-Config` | required: the `transfer` group file (`{ConfigPath.transfer}`) |
| `--dry-run` / `-DryRun` | off |
| `--images-list` / `-ImagesList` | `images-list.txt` |
| `--resources`, `--comps` / `-Resources`, `-Comps` | `resources.yaml`, two folders up |
| `--registry-dir`, `--registry-port`, `--registry-compose` / `-RegistryDir`, `-RegistryPort`, `-RegistryCompose` | see [The local registry](#the-local-registry-registry2) |

## The local registry (registry:2)

The scripts keep the docker images in a local registry on the agent instead of a tar file: a `registry:2`
container named `getapp-local-registry`, listening on **`127.0.0.1:7000` only**, whose storage is a folder of the
agent's data directory, `{data_dir}/data/registry/data/`. The registry stores every layer once, so an image used
by several snapshots, or a layer shared by several images, takes the space once, and copying a snapshot again
moves only what changed. The storage folder travels with the data directory.

```mermaid
flowchart LR
  SRC[(source registries)] -->|get-out: skopeo copy<br/>or docker pull / push| LR[(local registry<br/>data/registry/data)]
  LR -->|data directory carried over| LR2[(local registry<br/>on the target-side agent)]
  LR2 -->|get-in: skopeo copy<br/>or docker pull / push| TGT[(targetDockerRegistry)]
```

- **Starting it.** The snapshot carries **`registry-compose.yaml`**. The scripts start the registry with
  `docker compose -p getapp-local-registry -f registry-compose.yaml up -d`, and without compose with `docker run`
  and the same settings. A registry that is already running is used on its own port, and a stopped one is started.
- **Removing it.** When the copies are done, the script removes the container, also when it exits early (bash). The
  images stay in the storage folder, and the next run starts a new container on it. The container has no restart
  policy.
- **Copying.** With **`skopeo`** installed, each image goes straight from registry to registry. Only the layers
  the destination lacks move, and nothing passes through docker. get-out asks for the **linux** image of a
  multi-platform image, for the agent's CPU; set `GETAPP_IMAGE_ARCH` (for example `amd64`) for a server with
  another CPU. When skopeo cannot reach the source registry, get-out copies the image the agent already pulled into
  docker. Without skopeo, or when the skopeo copy fails, the scripts use `docker pull` / `tag` / `push` and
  remove the temporary tags afterwards.
- **Names.** An image is stored without its registry host: `harbor.src:5000/team/app:1.0` is `team/app:1.0` in
  the local registry and `<targetDockerRegistry>/team/app:1.0` on the target.
- **The registry image.** `registry-compose.yaml` names `registry:<tag>` from the source server's registry (the
  first `DOCKER_REGISTRY_URL` of the upload service), else from Docker Hub. On an agent, `GETAPP_REGISTRY_IMAGE`
  replaces it. When that image cannot be pulled, the scripts try Docker Hub's `registry` with the same tag, then
  `registry-image.tar`: get-out saves the registry image there once, so a disconnected target-side agent can start
  the registry without pulling.

| Setting | Where | Default |
|---|---|---|
| `TRANSFER_LOCAL_REGISTRY_TAG` | upload service env | `2` (the tag of the registry image in `registry-compose.yaml`) |
| `DOCKER_REGISTRY_URL` | upload service env | empty: Docker Hub (`registry:<tag>`); else `<first URL host/path>/registry:<tag>` |
| `--registry-dir` / `-RegistryDir`, or `GETAPP_REGISTRY_DIR` | script | `registry` next to `comps` (`{data_dir}/data/registry`) |
| `--registry-port` / `-RegistryPort`, or `GETAPP_REGISTRY_PORT` | script | `7000` |
| `--registry-compose` / `-RegistryCompose` | script | `registry-compose.yaml` next to the script |
| `GETAPP_REGISTRY_IMAGE` | agent env | the image in `registry-compose.yaml` |
| `GETAPP_IMAGE_ARCH` | agent env | the agent's CPU |

`registry-compose.yaml` is the same in every snapshot made with the same image, so every snapshot release, of any
snapshot project, reuses one object in the bucket.

:::note
**docker is required on both agents** (on Windows, Docker Desktop with linux containers), and skopeo is
recommended. When the data directory is on a removable drive, docker must be allowed to mount it.
:::

## The `transfer` config group

get-in reads its settings from the agent's configuration, not from environment variables: the
[GetConfig](/docs/root/technician/agent/configurations/getconfig) group **`transfer`** of the agent that runs
`GetIn`. Creating a snapshot creates the config map **`server-transfer`** (when missing), linked to the device
type `server` of the server platform, with every key below, empty; it travels with the snapshot.

Fill it on the origin server. Values that may not be stored on the origin server (tokens, passwords) are set on
the target-side agent as **local overrides** of the group:
`PUT <agent>/api/v2/config/overrides/transfer/<key>` with `{"value": "..."}` — `2-install-get-in-agent --set` does
it. The manifest passes the group's file with `{ConfigPath.transfer}`, so no value appears in the manifest or
the deploy log.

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

# target docker registry: where get-in pushes the images (the former names dockerRegistry /
# dockerUser / dockerPassword are still read)
targetDockerRegistry: registry.target.local:5000/getapp   # optional: without it, images are not pushed
targetDockerUser: robot$getapp                            # optional: without it, no docker login
targetDockerPassword: "..."

# origin registries: get-out logs in to each before pulling the images of images-list.txt
sourceRegistries: '[{"registry":"harbor.src.local:5000","username":"robot$puller","password":"..."}]'

# Nexus: the registry the installed GetApp server pulls its images from (needs kubectl and helm)
nexusRegistry: nexus.target.local:8082/getapp       # optional: without it, the server is not changed
helmRelease: getapp                                 # default getapp
helmNamespace: getapp                               # default getapp
helmChart: ""                                       # default: the deployed chart, found among the downloaded releases

insecure: false                               # true: skip TLS certificate verification
```

| Key | Required | Used for |
|---|---|---|
| `targetUrl` | Yes | Base URL of the target GetApp server |
| `targetToken` | Yes, unless `tokenUrl` is set | Bearer token of a user or service account allowed to import every kind in the snapshot. A user's token expires within minutes: prefer client credentials |
| `tokenUrl`, `clientId`, `clientSecret` | Instead of `targetToken` | A client of the identity provider with a service account and the import roles; get-in gets a fresh token on each run |
| `minioUrl`, `minioAccessKey`, `minioSecretKey`, `minioBucket` | When the snapshot has files | The target's MinIO and the bucket its server uses |
| `minioRegion` | No | S3 signature region (default `us-east-1`) |
| `targetDockerRegistry` | No | Target registry and path prefix get-in pushes the images to |
| `targetDockerUser`, `targetDockerPassword` | No | `docker login` to the target registry before pushing (the password goes through stdin). A failed login is reported, not fatal: no image is pushed and their releases are imported in review |
| `sourceRegistries` | No | **get-out**, on the origin network: the registries to log in to before pulling the images of `images-list.txt`. See [Origin registries](#origin-registries-sourceregistries) |
| `nexusRegistry` | No | Registry the installed server pulls its images from (the chart's `repository`) |
| `helmRelease`, `helmNamespace`, `helmChart` | No | The server's helm release (`getapp`), namespace (`getapp`) and chart (default: found among the downloaded releases) |
| `insecure` | No | `true` to accept self-signed certificates |

Mark `targetToken`, `clientSecret`, `minioSecretKey`, `targetDockerPassword` and `sourceRegistries` as **sensitive keys** of the group.
Secrets are never printed.

### Origin registries (`sourceRegistries`)

`get-out` runs on the origin network. Before it pulls the images listed in the releases' `images-list.txt`,
it logs in to every registry in `sourceRegistries`. The value is a **JSON array** stored as a single string
(the group is flat `key: value`), one object per registry:

| Field | Meaning |
|---|---|
| `registry` | Registry host, with its port (`harbor.src.local:5000`). A path after the host is ignored: `docker login` takes the host |
| `username` | User to log in with. An entry without it is reported and skipped |
| `password` | Its password or token, passed to `docker login --password-stdin` |

```yaml
sourceRegistries: '[{"registry":"harbor.src.local:5000","username":"robot$puller","password":"..."},{"registry":"ghcr.io","username":"bot","password":"ghp_..."}]'
```

Write it as a single-quoted YAML string, as above. In the config map UI, paste the JSON as the value. Default: `[]`,
no login.

- `get-out` reads it from the agent's GetConfig group `transfer` (the agent gives the file's path,
  `GET /api/v2/config/group/transfer/path`), or from `--config FILE` / `-Config FILE`. An agent without the group
  logs in to nothing.
- A failed login is reported (`[--] docker login <registry> failed`) and never stops `get-out`. The copies from
  that registry fail instead, and a listed image that is not in docker either is reported as missing.
- Passwords are never printed. Mark the key **sensitive**: it is then masked in the UI and not carried to the
  target, which does not need it.
- The installation images of the releases are pulled by the agent, with its own registry settings; skopeo
  copies them with the same logins (it reads docker's credentials). `sourceRegistries` matters mostly for the
  images of `images-list.txt`, which the agent never pulls.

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
downloaded, and merge the lists. A release without one is fine. get-out copies each listed image into the local
registry (with docker, it pulls it first; if the pull fails, the copy already in docker is used); get-in copies it
to the target like the release images. An image listed several times, or also a release image, is handled once.
`--images-list NAME` / `-ImagesList NAME` looks for another file name.

### The snapshot's own `images-list.txt`: images that are not installation files

A release image marked **`isInstallationFile: false`** is exported like any other artifact: it is in the release's
`images` in `resources.yaml`, with `isInstallationFile: false`. The agent does not pull it with the release,
though, so without help it would not travel.

When the snapshot is created, the server therefore writes an **`images-list.txt` of the snapshot itself**, next to
`resources.yaml`. It lists every image of the snapshot's releases (as they are in `resources.yaml`) that has
`isInstallationFile: false`, each once, sorted. The file is only there when there is at least one.

```yaml
# resources.yaml
key: Release/46.app@1.0.0
data:
  images:
    - imageUrl: harbor.src:5000/team/app:1.0
      isInstallationFile: true        # pulled by the agent with the release
    - imageUrl: nginx:1.27
      isInstallationFile: false       # not pulled by the agent: listed in the snapshot's images-list.txt
```

```text
# images-list.txt of the snapshot
# docker images of the snapshot releases that are not installation files (get-out / get-in copy them too)
nginx:1.27
```

get-out and get-in read this list like a release's list, always under the name `images-list.txt` (even with
`--images-list`). Its images are copied whether or not the agent downloaded their release. get-out pulls them from
their registries, so the origin registries they come from may need [`sourceRegistries`](#origin-registries-sourceregistries).

The list is read only for releases in `resources.yaml`: in a partial snapshot, a server component that is not
one of the snapshot's resources is not searched.

## Requirements on the agent

- **Linux:** `bash`, `curl`, `openssl`, `awk`, plus `docker` (with compose, optional) for images, and `skopeo`
  (recommended).
- **Windows:** Windows PowerShell 5.1 or PowerShell 7, plus Docker Desktop with linux containers for images, and
  `skopeo` (recommended).
- get-out and get-in need docker whenever the snapshot holds images: it runs the [local registry](#the-local-registry-registry2).
  get-out needs the agent's REST API whenever the snapshot holds device config files.
- Port `7000` free on `127.0.0.1` (or `--registry-port`).
- The agent that installs the server (`GetIn`): **kubectl and helm**, for the Nexus step.
- An agent that supports `OnRuleUnmet: Skip`: the snapshot's tasks for the other OS are skipped through it.
- On Windows, keep the agent's data path free of spaces: the agent splits a script's arguments on whitespace.

## Running by hand

```bash
cd {data_dir}/data/comps/<snapshot project>/<version>
./get-out.sh                                     # config files + docker images -> the local registry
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
| `1` | A config file or an image is missing (or docker is, or the registry does not start) | A file upload or a resource failed |
| `2` | Usage error | Usage, configuration or connection error |

The scripts can be replaced per server: see [Replace a snapshot script](./server-snapshot#replace-a-snapshot-script).

## Removable drive scripts

Two more scripts (bash and PowerShell, in `scripts/snapshot/drive/` of the upload service) carry a snapshot on a
removable drive. The agent's data directory is on the drive (`<drive>/GetAppData`), so the target-side agent
finds everything the source-side agent downloaded.

### Origin network: 1-install-get-out-agent

```bash
sudo ./1-install-get-out-agent.sh --drive /media/usb --installer getapp_1.6.7_amd64.deb --server-url https://getapp.origin.local
```

```powershell
.\1-install-get-out-agent.ps1 -Drive E:\ -Installer .\GetAppAgent-Services-1.6.7-x86_64.msi -ServerUrl https://getapp.origin.local
```

1. Installs or upgrades the agent with its data directory on the drive, as device type `server` of platform
   `centralized` (`--device-type`, `--platform`), so the snapshot — a system update of that platform — is pushed
   to it. The installer receives them as `GETAPP_DEVICE_TYPE_TOKEN` / `GETAPP_DEVICE_PLATFORM_TYPE_TOKEN`
   (deb, rpm) or in `GETAPP_EXTRA_VARS` (MSI). Skipped when the same version already runs with that data directory.
2. Copies the installer to `<drive>/getapp-installers/` and the 2-install-get-in-agent scripts to the drive.
3. Waits for a snapshot release: follows one being downloaded, or starts the download of one pushed to the
   agent. Shows the download percentage, dependencies included.
4. Runs `GetOut` (`GetOut-<os>` for a snapshot created with `targetOs`): config files, and the images into the
   local registry on the drive (`<drive>/GetAppData/data/registry`).
5. Prints a **summary**: the snapshot's resources, the size of the local registry, every downloaded release, and the `transfer` settings get-in
   will run with (secrets masked; empty keys are named, to be set on the target).

### Target network: 2-install-get-in-agent

```bash
sudo /media/usb/2-install-get-in-agent.sh --set targetToken=... --set nexusRegistry=nexus.local:8082/getapp --ask
```

```powershell
E:\2-install-get-in-agent.ps1 -Set 'targetToken=...','nexusRegistry=nexus.local:8082/getapp' -Ask
```

1. Installs or upgrades the agent from `<drive>/getapp-installers` with its data directory on the drive, as
   device type `server` of platform `centralized` (`--device-type`, `--platform`). When the same version already
   runs with it, goes straight to the snapshot.
2. Sets `--set key=value` — and with `--ask` every empty key, secrets without echo — as local overrides of the
   group `transfer`. Secrets set this way are removed from the drive after the run (`--keep-secrets` keeps them).
3. Finds the latest snapshot release on the agent (`GET /api/v2/device/releases`) and runs `GetIn`
   (`--dry-run`: `GetIn-dry-run`), showing the percentage until it ends.
   For a snapshot created with `targetOs` it runs `GetIn-linux` (`.sh`) / `GetIn-windows` (`.ps1`) instead: the
   script reads the release's actions (`GET /api/v2/deploy/{catalogId}/actions`).

Linux needs `curl` and `python3`; both sides need root / an elevated PowerShell to install the agent.

---

[← Previous: Server Snapshot](./server-snapshot)
