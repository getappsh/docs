---
id: export
title: Export
sidebar_label: Export
sidebar_position: 2
---

# Export

An export downloads resource documents as one YAML file (`resources.yaml` format), ready to
[import](./import) on another server.

## Endpoints

| Endpoint | What it returns |
|---|---|
| `POST /api/v2/export` | The documents of the given keys, of every resource of the given kinds, or of everything, **with everything they depend on**, in import order |
| `GET /api/v2/export/{kind}/{id}` | Exports exactly one resource document, by its key, with its `dependsOn` (e.g. `GET /api/v2/export/User/dana`) |
| `GET /api/v2/resources` | Lists the resources available on the server, without their content. Each entry has its `key` (`<kind>/<id>`, what the export endpoints take), `kind`, `id`, the time it last changed, and `dependsOn`, the keys of the resources it depends on. Filter by kind with `?kinds=Release,Rule`, or by change time with `?from=` / `?until=` (ISO-8601) |
| `GET /api/v2/resources/{kind}` | The same list, for one kind (e.g. `GET /api/v2/resources/Release`) |

Responses are YAML by default; add `?format=json` (or `Accept: application/json`) for JSON. The two list
endpoints always answer JSON.

## Export many

```bash
curl -X POST "$GETAPP/api/v2/export" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "keys": ["User/dana", "Release/getapp-agent@1.5.0", "Rule/In Netanya"] }' \
  -o export.yaml
```

Resources can also be given as `{ "kind", "id" }` objects, in `resources`. Both arrays can be sent together:

```json
{ "keys": ["User/dana"], "resources": [{ "kind": "Role", "id": "manage-discovery" }] }
```

| Body field | Meaning |
|---|---|
| `keys` | Resources to export, as `<kind>/<id>`. The project id may be left out: `Release/getapp-agent@1.5.0` finds `Release/46.getapp-agent@1.5.0`. With `keys` or `resources`, `kinds` is ignored. |
| `resources` | Resources to export, as `{ "kind": ..., "id": ... }` objects. Exported together with `keys`. |
| `kinds` | Every resource of these kinds (`Role`, `UserGroup`, `User`, `Project`, `Release`, ...). |
| `source` | Name written into every document (default: `TRANSFER_SOURCE_NAME`, else this server's `BASE_PATH`). |

With no `keys`, no `resources` and no `kinds`, everything is exported.

**All or nothing for keys.** When a requested key does not exist, the answer is `404` with the missing keys,
and no file:

```json
{ "statusCode": 404, "message": "Not found on this server: Project/gone", "missing": ["Project/gone"] }
```

### Dependencies are always included

The export always includes everything the requested resources depend on, transitively, so the file imports
on its own. Asking for `Rule/r` brings the release it offers, that release's project and its project type,
the releases that release depends on, and the device types of the rule:

```mermaid
flowchart LR
  R["Rule/r"] --> RL["Release/a@1"] --> P["Project/a"] --> PT["ProjectType/application"]
  RL --> RT["Release/tools@1"] --> PTools["Project/tools"]
  R --> DT["DeviceType/laptop"]
```

How it is computed:

1. The gateway asks every owner microservice for its list of resources (key + `dependsOn`): three Kafka
   calls, one per owner.
2. Starting from the requested keys, it follows `dependsOn` through that list until nothing new is
   reached. A resource reached several ways is exported once. A dependency this server does not have is
   left out — its key stays in the document's `dependsOn` — and the target must already have it, or the
   import reports `pending`.
3. It orders the selection so every resource comes after what it depends on (a layered topological sort,
   [Kahn's algorithm](https://en.wikipedia.org/wiki/Topological_sorting#Kahn's_algorithm)): resources with
   no dependency first, then level by level; within a level by kind, then id. Resources that depend on each
   other in a cycle come last.
4. It fetches the documents from their owners (`exportMany`, 25 ids per call) and writes them in that
   order, each with its `dependsOn`.

### Config projects

Config projects (device config projects and config maps) export their **active** `ConfigRevision`: groups,
YAML and references to the revision's files. Older revisions (`ConfigRevision/<project>@<semVer>`) and the
draft (`ConfigRevision/<project>@draft`) are exported only when asked for by key.

### Roles, user groups and users

Roles, user groups and users are exported as three kinds, one document per role, group and user, like every other
resource:

| Key | `data` | `dependsOn` |
|---|---|---|
| `Role/<name>` | `name`, `description`, `composite`, `childRoles`. Both the app's own roles and custom composite roles are exported. | The child roles of a composite role |
| `UserGroup/<group path>` (the path without its leading `/`, e.g. `UserGroup/lab/night-shift`) | `name`, `path`, `attributes`, `roles` (the roles mapped to the group) | The parent group and the mapped roles |
| `User/<username>` | `username`, `email`, `firstName`, `lastName`, `enabled`, `emailVerified`, `attributes`, `requiredActions`, `groups` (group paths) | The user's groups |

So exporting `User/dana` also exports her groups, their parent groups and the roles mapped to them. Service
accounts are not exported. A user's `timestamp` is when the user was created; a role's or group's is the
export time (no change time is kept for them). Credentials never leave the server: passwords are never
exported. On import, a new user gets the `password` you add to its document, or must set one at first login
(see [Import](./import#roles-user-groups-and-users)).

```yaml
---
key: Role/viewer
version: v2
timestamp: '2026-12-01T07:45:51.524Z'
source: http://localhost:3000
dependsOn:
  - Role/view-metrics
  - Role/view-logs
data:
  name: viewer
  description: Read-only access to platforms dashboard, activities, logs and metrics
  composite: true
  childRoles:
    - view-metrics
    - view-logs
---
key: UserGroup/super-user
version: v2
timestamp: '2026-12-01T07:45:51.524Z'
source: http://localhost:3000
dependsOn:
  - Role/edit-released-release
data:
  name: super-user
  path: /super-user
  attributes: {}
  roles:
    - edit-released-release
---
key: User/test
version: v2
timestamp: '2026-07-28T06:23:06.869Z'
source: http://localhost:3000
dependsOn:
  - UserGroup/Contributors
  - UserGroup/super-user
data:
  username: test
  email: test@example.com
  enabled: true
  emailVerified: true
  attributes: {}
  requiredActions: []
  groups:
    - /Contributors
    - /super-user
```

## The file

```yaml
# exported on 2026-12-01T07:45:53.170Z
---
key: Role/view-release
version: v2
timestamp: '2026-12-01T07:45:51.524Z'
source: http://localhost:3000
data:
  name: view-release
  description: Permission to view release details
  composite: false
  childRoles: []
---
key: DeviceType/agent
version: v2
timestamp: '2026-07-30T10:29:31.503Z'
source: http://localhost:3000
data:
  name: agent
  description: ''
  os: null
  ...
---
key: Project/1.test
version: v2
timestamp: '2026-11-22T09:20:43.109Z'
source: http://localhost:3000
dependsOn:
  - ProjectType/application
  - DeviceType/agent
data:
  name: test
  projectName: ''
  description: ''
  tagline: null
  tags: []
  projectType: application
  applicationCategory: user
  platforms: []
  deviceTypes:
    - agent
  archivedAt: null
---
key: Release/1.test@5.0.0
version: v2
timestamp: '2026-11-24T10:00:00.000Z'
source: http://localhost:3000
dependsOn:
  - Project/1.test
data:
  project: test
  version: 5.0.0
  status: released
  dependencies: []
  artifacts:
    - name: setup.msi
      sha256: 3b4f0c1e9a7d2c58e6f1a0b9d4c7e2f18a5b6c3d9e0f1a2b3c4d5e6f7a8b9c0d
      size: 41231234
      path: upload/test/setup.msi
      isInstallationFile: true
  images: []
  packages: []
```

The order follows the levels described above: in an export of everything, the first level mixes kinds —
project types, device types, platforms and projects with no dependency in the file, groups and rules — and
the resources that depend on them come after.

When exporting kinds or everything, a resource deleted between the list and the export is listed in a
header comment (`# missing on source: "Release/x@1"`) instead of failing the export. With `?format=json`
the answer is `{ exportedAt, documents, missing }`.

The export never embeds file contents or docker images: releases reference their files by object key and
sha256, and images by `imageUrl`. Copy the files yourself, or use a [server snapshot](./server-snapshot),
which carries them.

---

[← Previous: Overview](./overview) | [Next: Import →](./import)
