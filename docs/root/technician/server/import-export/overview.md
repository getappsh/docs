---
id: overview
title: Import & Export Overview
sidebar_label: Overview
sidebar_position: 1
---

# Import & Export Overview

GetApp can copy its configuration — projects, releases, device types, rules, config revisions, users and
more — from one server to another. Everything travels as **resource documents** in a YAML file:

- **Export** (`POST /api/v2/export`) downloads the resources you ask for, with everything they depend on.
- **Import** (`POST /api/v2/import`) applies such a file on another server.
- **Server snapshot** (`POST /api/v2/server-snapshot`) packs a whole server (or part of it) into a release
  that an agent downloads and carries — with the release files and docker images — to a disconnected
  network, where the `get-in` script uploads everything and imports it.

```mermaid
flowchart LR
  subgraph Source server
    E[POST /api/v2/export] --> F[resources.yaml]
    S[POST /api/v2/server-snapshot] --> R[snapshot release<br/>install.yaml + resources.yaml + scripts]
  end
  F -->|any transport| I[POST /api/v2/import]
  R -->|agent downloads,<br/>get-out| D[(agent disk:<br/>files, local image registry)]
  D -->|carried to the target network,<br/>get-in| I
  subgraph Target server
    I
  end
```

## Resource kinds

| Kind | Id (key = `<kind>/<id>`) | Owned by | Depends on |
|---|---|---|---|
| `Role` | role name | api gateway (identity provider) | its child roles (composite roles) |
| `UserGroup` | group path without the leading `/` (`lab/night-shift`) | api gateway (identity provider) | its parent group, the roles mapped to it |
| `User` | username | api gateway (identity provider) | its groups |
| `ProjectType` | name | project-management | — |
| `DeviceType` | name | discovery | — |
| `Platform` | name | discovery | its device types |
| `Project` | `<projectId>.<name>` | project-management | project type, platforms, device types |
| `Release` | `<projectId>.<project>@<version>` | upload | its project, the releases in its `dependencies` |
| `ConfigRevision` | `<projectId>.<project>@<semVer>` (`@draft` for the draft) | upload | its project |
| `Group` | name | discovery | its parent group |
| `Rule` | name (`<name>#<uuid>` for the newer rules when several share a name) | upload | the releases and device types it targets |

Ids are written **with the project id** on export (`Project/46.dockers`, `Release/46.dockers@1.0.0`).
On import, `Project/46.dockers` creates the project with id 46 (it fails if that id is taken by another
project), while `Project/dockers` takes any free id. Both forms name the same resource:
`Release/dockers@1.0.0` and `Release/46.dockers@1.0.0` are one release.

Device config projects (`config:<deviceId>`) and config maps travel as `Project` + `ConfigRevision`.
Their generated releases are never transferred.

## The resource document

Every resource is one YAML document. A release, as exported (shortened):

```yaml
---
key: Release/48.test_icons@1.0.0     # <kind>/<id>: what the document is
version: v2                          # document format version
timestamp: '2026-11-24T14:29:29.980Z'   # last change of the resource on the SOURCE
source: http://localhost:3000        # which server exported it
dependsOn:                           # keys this resource needs (orders the import)
  - Project/48.test_icons
data:                                # the resource itself (format per kind)
  project: test_icons
  version: 1.0.0
  name: test_icons-v1.0.0
  status: released
  releaseNotes: null
  metadata: { iconHash: b753cdeb... }
  createdBy: icon
  dependencies:                      # releases this one depends on
    - project: same_file_name
      version: 2.0.0
  artifacts:
    - name: icon.webp
      sha256: b753cdebb166a431495c03014c2cb07658767cf751cf8ef173263bc3254234e5
      size: 1416
      path: icon/1/small/b753cdeb...webp   # object key in the source bucket
      contentType: null
      artifactName: icon.webp
      signature: MEQCIGA+kY9e...
      isInstallationFile: true
      isExecutable: false
      arguments: null
      metadata: {}
  images:
    - imageUrl: harbor.src:5000/team/app:1.0
      isInstallationFile: true
  packages: []
```

| Field | Meaning |
|---|---|
| `key` | `<kind>/<id>`. Older files with separate `kind` and `id` fields are still accepted. |
| `version` | Always `v2`. |
| `timestamp` | When the resource last changed on the source. Decides who wins on import. |
| `source` | Name of the exporting server: `TRANSFER_SOURCE_NAME`, else its `BASE_PATH`. |
| `dependsOn` | Keys of the resources it references. The import orders the file by it. A key may name a resource that is not in the file (the target must have it). |
| `data` | The resource. File contents are never embedded: files are referenced by object key and sha256. |

A file holds many documents separated by `---`, and starts with a comment line:

```yaml
# exported on 2026-11-16T15:32:11.682Z
---
key: Role/viewer
...
---
key: User/dana
...
---
key: Project/46.dockers
...
```

## Rules every import follows

- **Newest wins.** A resource is written only when the document's `timestamp` is newer than the target's
  copy. A target copy changed locally after the last import is newer, so the import skips it — it never
  merges.
- **Missing references wait.** A resource whose references do not exist yet on the target is stored as
  `pending`, and applied automatically as soon as the missing resource is imported (see
  [Import](./import#pending-resources)).
- **Files are bound by sha256.** Releases and config revisions reference their files; the import binds a
  file that is already on the target (same object key or same sha256). Otherwise the result is
  `files-not-here`: the release is still written, with the missing files in error state (and `in_review`
  when it is released on the source), and a later import completes it.
- **Results:** every document reports one of `created`, `updated`, `skipped`, `pending`, `files-not-here`,
  `failed`.

## Roles

A role is a system permission granted to a user or service account (e.g. `view-release`) that allows a
specific action. Import and export check the caller's roles per kind, as follows (see
[Roles and Permissions](../auth-permission/roles-and-permissions) for the full model):

| Operation | Needs |
|---|---|
| Export / list a kind | the kind's view role (e.g. `view-release`, `view-project`, `view-discovery`, `view-policy`); `Role`, `UserGroup`, `User`: `view-user` |
| Import a kind | the kind's write roles (e.g. `create-release` + `edit-released-release`, `create-project` + `update-project`, `manage-discovery`, `create-policy` + `update-policy`, `manage-config-revision`); `Role`, `UserGroup`, `User`: `manage-users` |
| Server snapshot, list every resource | every export role (plus `view-user` to include the roles, user groups and users) |

Every role of every kind in a request is checked **before** anything is written.

## Where it runs

The api gateway receives every request, parses and orders the documents, checks the roles and sends each
document to the microservice that owns its kind (table above) over Kafka. Each owner writes its own
tables. A resource is imported by one call at a time, even across scaled instances of a microservice (a
Postgres advisory lock per resource).

---

[Next: Export →](./export)
