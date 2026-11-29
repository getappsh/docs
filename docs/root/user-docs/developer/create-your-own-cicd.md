---
id: create-your-own-cicd
title: Create Your Own CI/CD
sidebar_label: Create Your Own CI/CD
sidebar_position: 8
---

# Create Your Own CI/CD

Release your project to GetApp from your own pipeline — no ticket to the GetApp team, no manual upload.
Every git tag becomes a versioned, signed, published GetApp release, delivered to the right DeviceTypes.

## 1. Overview

```
git tag v1.4.2  →  build  →  install.yaml  →  upload  →  sign  →  publish  →  devices
```

| You write | GetApp does | You get |
|---|---|---|
| A manifest (`getapp-ci.yaml`) | Creates the project if it is missing | A versioned, signed release |
| Optionally your own `install.yaml` | Resolves dependencies (pinned or latest) | A changelog from your tag message |
| A git tag | Generates, uploads, signs and publishes | The release on the right DeviceTypes |

Three files describe a release:

| File | What it is | Who writes it |
|---|---|---|
| `getapp-ci.yaml` | **Manifest** — what your project is | You |
| `install.yaml` | **Deploy V2** — how it installs | Generated, or you |
| `getapp-pipeline.yaml` | **CI pipeline** — how it is released | Shared by all projects |

## 2. Before you start

| Need | Details |
|---|---|
| Access | A GetApp Dashboard user (Keycloak SSO) |
| Roles | `create-project` (first release), `upload-artifact`, `publish-release`; `update-project` to add members |
| Repository | A git repository connected to the Global CI |
| Build tools | Per release type — Docker, Helm, or RPM build tools on the build agent |
| Optional | VS Code + Copilot with the `getapp-release` skill |

## 3. Get your API token

A personal API token lets your pipeline call the GetApp API **as you**, without your password.
It never has more than your current roles — if you lose a role, the token loses it too.

### 3.1 Generate a token

1. In the Dashboard, open **Settings** (sidebar, under **Account**) and scroll to **API tokens**.
2. Click **Generate token**.

   ![Account settings — API tokens card, with the Generate token button, Tokens and Activity views, and the Show revoked option](/img/manual/api-tokens/api-tokens-card.png)

3. Fill in the form:

   ![Generate token form — Description, Expires in (30, 90, 180, 365 days or Custom) and Permissions (All my roles or Only selected roles)](/img/manual/api-tokens/generate-token.png)

   | Field | Required | What to enter |
   |---|---|---|
   | **Description** | Yes | What the token is for, for example `GitLab CI – release upload` |
   | **Expires in** | Yes | **30**, **90** (default), **180** or **365 days**, or **Custom** (1–365 days). The expiry date is shown under the field |
   | **Permissions** | Yes | **All my roles**, or **Only selected roles** to narrow the token to the roles the pipeline needs (at least one) |

4. Click **Generate**.
5. The token is shown **once**. Click **Copy**, store it as a **CI secret** (for example `GETAPP_TOKEN`), then confirm **I have stored this token securely**. Never commit it to the repository.

:::tip Least privilege
For a release pipeline, choose **Only selected roles** and pick just `upload-artifact` and `publish-release`
(plus `create-project` if the pipeline creates the project on the first tag).
:::

### 3.2 Use the token

Personal tokens start with `gat_`. Every API call sends it as:

```
Authorization: Bearer $GETAPP_TOKEN
```

### 3.3 Manage your tokens

The **API tokens** card has two views:

| View | Shows |
|---|---|
| **Tokens** | Description, status, expiry, last used (time and source IP) and roles of each token. Tick **Show revoked** to include revoked tokens |
| **Activity** | Every request made with your tokens — time, token, request and source IP |

Actions on an active token:

| Action | What it does |
|---|---|
| **Rotate** | Issues a new token with the same description and roles, and **revokes the old one immediately**. Optionally set how many days the new token is valid (default: the old token's remaining lifetime) |
| **Revoke** | Stops the token immediately — pipelines using it get `401`. This cannot be undone |

:::tip Zero-downtime rotation
Rotate breaks running pipelines until you update the secret. To avoid that, generate a second token,
update the CI secret, then revoke the old one.
:::

## 4. Create your project

**Option A — the Dashboard wizard:** **Develop → My Projects → New project**.

| Step | Required | What to enter |
|---|---|---|
| General | Yes | Project name (unique, no spaces), software type, category, summary, tags, description |
| Members | No | Email + role: Owner, Admin or Member |
| Docs | No | Markdown docs that ship with the project |
| GitOps | No | Git URL, branch, poll interval, path to the `.getapp` file |

**Option B — automatic:** if the project does not exist on the first tag, the pipeline creates it from your manifest.

:::warning Link your project to its DeviceTypes
This is what makes your releases visible to devices. The pipeline does it from `deviceTypes` in your manifest.
Manually: `PUT /api/v1/hierarchy/device-types/{deviceTypeId}/projects/{project}`.
:::

## 5. API, CLI or GitOps — how to do it

### 5.1 REST API

```bash
API=https://<getapp-server>; P=maps-web; V=1.4.2; AUTH="Authorization: Bearer $GETAPP_TOKEN"

# 1. Create the release (draft)
curl -X POST "$API/api/v1/catalog/releases/project/$P" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"version":"'$V'","releaseNotes":"Fix login","isDraft":true,"metadata":{"deployMethod":"v2"}}'

# 2. Add a file artifact → returns uploadUrl → upload the bytes
curl -X POST "$API/api/v1/catalog/releases/project/$P/version/$V/artifact" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"artifactName":"install.yaml","type":"file","fileSize":1184}'
curl -X PUT "<uploadUrl>" --upload-file install.yaml

# 3. Add a docker image (no upload — linked from the registry)
curl -X POST "$API/api/v1/catalog/releases/project/$P/version/$V/artifact" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"artifactName":"web","type":"docker_image","dockerImageUrl":"harbor.local/maps/web:'$V'"}'

# 4. Publish (returns 400 while files are still being processed — retry)
curl -X POST "$API/api/v1/catalog/releases/project/$P" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"version":"'$V'","status":"released"}'
```

Large files: when you send `fileSize` above the multipart threshold, the response returns `uploadId`, `objectKey` and one URL per part.
Upload each part, then call `POST /api/v1/upload/multipart/complete`.

### 5.2 CLI

```bash
getapp-token whoami                          # who you are, your roles, token expiry
getapp-token curl /api/v1/project            # any API call as you
getapp-token curl -X POST /api/v1/catalog/releases/project/maps-web -d @release.json -H 'Content-Type: application/json'
```

### 5.3 GitOps

Commit a `.getapp` file (JSON) to your repository. GetApp polls the repo, or syncs right away on the webhook
`{API}/api/v1/project/git-webhook/{token}` shown in the project settings.

```json
{
  "version": "1.4.2",
  "createdAt": "2026-11-28T12:00:00Z",
  "author": "dev@unit.local",
  "releaseNotes": "- Fix login",
  "artifacts": [
    { "name": "maps-web.tar.gz", "size": 15728640, "sha256": "9f86d0…", "downloadUrl": "https://…/maps-web.tar.gz" }
  ],
  "dockerImages": [ { "name": "web", "imageUrl": "harbor.local/maps/web:1.4.2" } ],
  "dependencies": [ { "catalogId": "8.nodejs@20.11.0", "name": "nodejs", "version": "20.11.0" } ]
}
```

`version`, `createdAt` and `author` are required; `sha256` is optional. A GitOps release is always created as **Draft** — publish it from the Dashboard or the API.

### 5.4 Which one?

| | REST API | CLI | GitOps |
|---|---|---|---|
| Best for | Any CI tool | Scripts, quick checks | Teams that prefer commits to calls |
| Uploads files | Yes | Yes | No — pulled from `downloadUrl` |
| Publishes | Yes | Yes | No — draft only |
| Effort | Medium | Low | Low |

---

## 6. Create the manifest

`getapp-ci.yaml` in the root of your repository — the only file you maintain.

### 6.1 Example: Docker

```yaml
project:
  name: maps-web
  type: docker-app
build:
  compose: compose.yaml            # use ${GETAPP_VERSION} for image tags
  registry: harbor.local/maps
  images:
    - { name: web, context: ., dockerfile: Dockerfile }
deviceTypes: [Server]
install:
  healthUrl: http://localhost:8080/health
  graceSec: 120
```

### 6.2 Example: RPM

```yaml
project:
  name: ci-tiger
  type: app-on-agent
build:
  command: make rpm
  packages: [dist/ci-tiger.rpm]
deviceTypes: [SmartX, ETC]
rule:
  field: $.device.os.name
  operator: equals
  value: almalinux
dependencies:
  - name: docker-compose            # latest released
  - name: nodejs
    version: 20.11.0                # pinned
```

### 6.3 Key reference

**`project`**

| Key | Required | Meaning | Example |
|---|---|---|---|
| `name` | Yes | GetApp project — created if missing | `ci-tiger` |
| `type` | Yes | Release type: decides delivery and deploy | `docker-app`, `helm-app`, `server-ansible`, `app-on-agent` |
| `description` | No | Used when the project is created | `Tiger CI` |
| `members` | No | Added when the project is created | `[{ email: dev@unit, role: project-admin }]` |

**`build`** — the delivery layer: what is uploaded

| Key | Required | Meaning | Example |
|---|---|---|---|
| `command` | No | Runs first | `make rpm` |
| `compose` | docker-app | Compose file | `compose.yaml` |
| `chart` | helm-app | Chart folder or `.tgz` | `deploy/chart` |
| `playbook` | server-ansible | Folder with `site.yml` | `ansible` |
| `packages` | app-on-agent | RPM / MSI / DEB files | `[dist/ci-tiger.rpm]` |
| `registry` | With images | Where images are pushed | `harbor.local/maps` |
| `images` | No | Images to build: `name`, `context`, `dockerfile` | `- { name: web }` |
| `imageMode` | No | `registry` (devices pull) or `tar` (images inside the release) | `registry` |

**`deviceTypes`** — the offering layer: who gets it

| Key | Required | Meaning | Example |
|---|---|---|---|
| `deviceTypes` | Yes | DeviceTypes that receive the release. Names must match GetApp exactly | `[SmartX, ETC]` |

**`rule`** — an extra condition on the device

| Key | Required | Meaning | Example |
|---|---|---|---|
| `rule` | No | Evaluated on the device before install, on top of the DeviceType. Same syntax as a Deploy V2 `Rule` | `field: $.device.os.name`, `operator: equals`, `value: almalinux` |

**`dependencies`** — installed first

| Key | Required | Meaning | Example |
|---|---|---|---|
| `name` | Yes | Another GetApp project | `nodejs` |
| `version` | No | Pinned version. Empty = latest released | `20.11.0` |

**`install`** — deploy options

| Key | Required | Meaning | Example |
|---|---|---|---|
| `healthUrl` | No | Checked after install; failure reverts | `http://localhost:8080/health` |
| `graceSec` | No | Retry window for the check | `120` |
| `timeoutMin` | No | Install timeout | `30` |
| `minAgentVersion` | No | Older agents fail before any task runs | `2.0.0` |
| `extraActions` | No | Your own V2 actions | see 7.5 |

**`releaseNotes`**

| Key | Required | Meaning | Example |
|---|---|---|---|
| `releaseNotes` | No | The changelog. Default: the git tag message. Or a file path, or text | `tag-message`, `CHANGELOG.md` |

### 6.4 Release

```bash
git tag -a v1.4.2 -m "Fix login crash"
git push origin v1.4.2
```

Every tag `vX.Y.Z` is a release. Versions are immutable — to fix a release, push a new tag.

---

## 7. Create your install.yaml

The deploy layer. It is generated from your manifest — you only write one if you need something the type doesn't do.
Full reference: [Deploy V2 overview](./deploy/v2/overview.md) · [Tasks](./deploy/v2/tasks.md) ·
[Lifecycle actions](./deploy/v2/lifecycle-actions.md) · [Orchestrator](./deploy/v2/orchestrator.md) · [Example](./deploy/v2/example.md)

### 7.1 Generated for you

**Docker**

```yaml
ReleaseId: 42.maps-web@1.4.2
Type: Deploy/V2
Actions:
  install:
    Tasks:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: getapp-docker.sh
        Arguments: install maps-web 1.4.2
        Tasks:
          - Type: Verification/v2
            DeployType: API
            Target: http://localhost:8080/health
            GraceTimeSec: 120
          - Type: Revert/v2
            DeployType: Script
            ExeFile: getapp-docker.sh
            Arguments: uninstall maps-web 1.4.2
  uninstall:
    Tasks:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: getapp-docker.sh
        Arguments: uninstall maps-web 1.4.2
```

**RPM**

```yaml
ReleaseId: 57.ci-tiger@2.3.0
Type: Deploy/V2
Actions:
  install:
    Tasks:
      - Type: Deploy/v2                # dependencies first
        ReleaseId: 8.nodejs@20.11.0
        Action: install
      - Type: Execute/v2
        DeployType: RPM
        ExeFile: ci-tiger.rpm
        Rule:
          conditions:
            and:
              - field: $.device.os.name
                operator: equals
                value: almalinux
  uninstall:
    Tasks:
      - Type: Execute/v2
        DeployType: RPM_Uninstall
        Target: ci-tiger
```

`ReleaseId` is the catalog id `<projectId>.<project>@<version>` and must match the release.

### 7.2 Actions

| Action | Runs | Mode |
|---|---|---|
| `install` | Normal deploy | Once — resumes after a failure |
| `uninstall` | Removes the release | Once |
| `status` | Health check | Repeatable |
| `restart` | Restarts the app | Repeatable |
| `revert` / `configuration` | Per type | Repeatable |

Start any action: `POST /api/v2/deploy/action/{catalog_id}/{action}` on the agent.

### 7.3 Dependencies run first

Each dependency is a `Deploy/v2` task at the top of `install`. The agent installs it, waits, then continues.

### 7.4 Verification and revert

A `Verification/v2` task under the install checks the result (API 2xx or script exit 0) within `GraceTimeSec`.
If it fails, the `Revert/v2` task undoes the install and the deploy stops.

### 7.5 Your own actions

```yaml
install:
  extraActions:
    reload-maps:
      - Type: Execute/v2
        DeployType: Script
        ExeFile: getapp-docker.sh
        Arguments: restart maps-web 1.4.2
```

---

## 8. What happens after this

### 8.1 The pipeline

One shared pipeline for every project:

```yaml
# getapp-pipeline.yaml — shared, any CI
on: tag v*
secrets: [GETAPP_TOKEN, COSIGN_KEY]
stages:
  - validate:      manifest + types + DeviceTypes
  - project:       create if missing, link DeviceTypes
  - dependencies:  latest or pinned → catalog ids
  - build:         delivery layer
  - install-yaml:  deploy layer (V2)
  - upload:        draft release + artifacts
  - sign:          SBOM + Cosign
  - publish:       released
```

### 8.2 SBOM and Cosign

- **SBOM** — every artifact is scanned on upload; the report is on the release.
- **Cosign** — after upload, images are signed by digest and files as blobs; the `.sig` files are attached to the release.

### 8.3 Publish

The release moves from **Draft** to **Released**. The server waits until every file is processed (hash, SBOM), then the
release is offered to its DeviceTypes.

### 8.4 See it in the Dashboard

**Develop → My Projects → your project → Releases**: version, status, changelog, artifacts, SBOM report, signatures.

### 8.5 Troubleshooting

| Error | Cause | Fix |
|---|---|---|
| `401 Unauthorized` | Token expired or revoked | **Settings → API tokens → Generate token**, then update the CI secret |
| `403` on an API call | The token lacks the role — you don't have it, or the token was narrowed with **Only selected roles** | Ask your admin for the role, or generate a token that includes it |
| `403` on project create | Missing `create-project` role | Ask your admin, or create it in the wizard |
| `DeviceType 'X' does not exist` | Name doesn't match GetApp | Use the exact name from the Dashboard |
| `unresolved dependencies` | Dependency not released in GetApp | Release it first as its own project |
| `400 … until all files are processed` | Still scanning | Wait — the pipeline retries |
| `already released` | Version reused | Push a new tag |
| Deploy fails on `ReleaseId` | `install.yaml` ReleaseId ≠ release | Let it be generated, or fix the catalog id |
