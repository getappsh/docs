---
id: import
title: Import
sidebar_label: Import
sidebar_position: 3
---

# Import

`POST /api/v2/import` applies resource documents — an [export](./export) file, a snapshot's
`resources.yaml`, or documents you wrote yourself — to this server.

```bash
curl -X POST "$GETAPP/api/v2/import?failOnError=true" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/yaml' \
  --data-binary @export.yaml
```

## Body

The body is the YAML as exported: one document, or a whole file with `---` between documents
(`Content-Type: text/plain` or `application/yaml`). JSON works too (`application/json`). These forms are
also accepted:

| Form | Example |
|---|---|
| Multi-document YAML (the export format) | `--- key: Project/a ... --- key: Release/a@1 ...` |
| One document holding a list | `{ "options": { "dryRun": true }, "documents": [ {...}, {...} ] }` |
| A wrapped document with its own options | `{ "document": {...}, "arguments": { "dryRun": true } }` |
| Base64 (generated install.yaml tasks) | `{ "documentBase64": "<base64 of the YAML>", "failOnError": true }` |

Each document is identified by its `key`. Older documents with `kind` + `id` are accepted; a `kind` that
contradicts the key is a `400`.

## Options

| Option | Meaning |
|---|---|
| `dryRun` | Report what would happen for each document; write nothing. |
| `failOnError` | Answer `422` (with the results) when a document failed, so a script or an install task fails too. |
| `onConflict` | `newest-wins`, the only policy (the default). |

Options are query parameters (`?dryRun=true`). They may also be written in the body: a document with only
`options:` sets them for the whole file, and a document may carry its own as top-level fields.
Query parameters win over the body; a document's own options win over the file's.

Options are only about the request. Everything about the resources comes from the documents: files are found by
their `sha256` and `path`, and a release image that is not in this server's registry is marked `missing: true` in
the document (see [Releases with missing files](#releases-with-missing-files)).

## What happens

```mermaid
sequenceDiagram
  participant C as Caller
  participant GW as api gateway
  participant IdP as Identity provider
  participant O as owner microservice
  C->>GW: POST /api/v2/import (file)
  Note over GW: parse · remove duplicates · order by dependsOn<br/>check kinds, semVers and every role
  loop every document, in order
    alt Role / UserGroup / User
      GW->>IdP: create if missing
      IdP-->>GW: result
    else every other kind
      GW->>O: import one (Kafka)
      Note over O: lock · newest wins · missing refs → pending<br/>apply · record · re-apply what waited
      O-->>GW: result
    end
  end
  GW-->>C: result, or summary of all results
```

### 1. Checks before anything is written

- **Duplicates.** A resource listed more than once (also `Project/a` and `Project/46.a`) is imported once
  when the copies are identical. Copies that differ make the request a `400`
  (`Listed more than once with different content: ...`).
  A project listed both with its id and without it (`Project/69.my-proj` and `Project/my-proj`) is the same
  project: only the document with the id is imported, and the other is ignored, even when their content differs.
- **Kinds.** An unknown kind is a `400`.
- **Config revisions.** A `ConfigRevision` key ends with its semVer; a different `data.semVer` is a `400`.
- **Roles.** The caller needs the import roles of **every** kind in the file (and `manage-config-map` to
  import the device types of a config map). A missing role is a `403` and nothing is imported.
- **Projects.** A file with more than one document first checks every `Project` (a dry run). A project that
  cannot be created as exported makes the request a `409` and **nothing is imported**. The usual cause: its id
  (`Project/69.my-proj`) is taken here by another project, or the project exists here with another id. Its
  releases and config revisions carry that id, so the rest could not be imported anyway:

  ```json
  { "statusCode": 409, "message": "Nothing imported: Project/69.my-proj: project id 69 is already taken by 'other'", "results": [ ... ] }
  ```

  A new project is created **with the id in its key** (`69`), also when that id belonged to a project deleted
  here before. With `dryRun=true`, the same problem is reported as a `failed` result instead.

### 2. Order

The documents are imported in dependency order, **whatever order the file has**: first the documents
that depend on no other document of the file, then those whose dependencies were
imported, and so on — the same layered topological sort as the export, using each document's `dependsOn`.
Within a level the order is by kind (`Role`, `UserGroup`, `User`, `ProjectType`, `DeviceType`, `Platform`,
`Project`, `Release`, `ConfigRevision`, `Group`, `Rule`), then file order.

A hand-written document without `dependsOn` is ordered by kind only. Every reference between different
kinds points to an earlier kind, so that is enough across kinds. Within one kind (a release that depends on
another release, a group and its parent) the dependent may come first: it is then `pending` and is applied
automatically when its dependency is imported later in the same request.

### 3. Each document

The owner microservice imports one document at a time per resource (a Postgres advisory lock, so also
across scaled instances):

1. **Newest wins.** When the resource exists on this server, the document is applied only if its
   `timestamp` is newer than the resource's. A resource that was imported earlier and not changed since keeps
   the source timestamp it was imported with; once someone edits it here, its own last-change time counts.
   Older or equal → `skipped` (`target is newer (...)` or `already up to date`).
2. **References.** Anything the document references that does not exist here makes it `pending`
   (`waits for Project/a, ...`). See [Pending resources](#pending-resources).
3. **Apply.** The resource is created or updated (`created` / `updated`). Releases and config revisions
   bind their files: a file already in this server's bucket at its `path` (the object key on the source), or
   uploaded with the same sha256. A release whose files are not all here is still written, and its
   result is `files-not-here` (see [Releases with missing files](#releases-with-missing-files)); importing it
   again after the files arrive completes it.
4. **Record.** The result is stored in `transfer_record` (with the document when it must be retried).

### Pending resources

A `pending` resource is stored with the keys it waits for. When one of them is imported (in this request
or a later one, in any microservice), every resource waiting for it is re-applied automatically; it
becomes `created`/`updated` once the last missing reference exists.

- Only an **import** wakes a pending resource. A dependency created by hand (UI or API) does not: import the
  pending resource's document again.
- Chains are followed up to 8 levels (A frees B frees C ...); deeper ones stay pending until imported again.
- Resources that reference each other in a cycle stay pending until one side exists.

## Response

One document answers with its result:

```json
{ "kind": "Release", "id": "46.dockers@1.0.0", "result": "created" }
```

Several answer with a summary:

```json
{
  "result": "ok",
  "total": 3,
  "counts": { "created": 2, "pending": 1 },
  "results": [
    { "kind": "Project", "id": "46.dockers", "result": "created" },
    { "kind": "Release", "id": "46.dockers@1.0.0", "result": "created" },
    { "kind": "Rule", "id": "In Netanya", "result": "pending", "reason": "waits for DeviceType/laptop", "waitingFor": ["DeviceType/laptop"] }
  ]
}
```

| Result | Meaning |
|---|---|
| `created` / `updated` | Written. |
| `skipped` | This server's copy is newer or the same (`reason` says which). |
| `pending` | A referenced resource is missing (`waitingFor`); applied automatically when it is imported. |
| `files-not-here` | A release or config revision whose files are not on this server yet. A release is written anyway, with those files in error state. |
| `failed` | An error (`reason`). With `failOnError=true` the whole answer is `422`. |

`"result": "failed"` in the summary means at least one document failed; the others were still imported.

### Releases with missing files

Missing files never fail a release import. A file that is not on this server, or whose content differs (size or
sha256), is attached to the release as an upload in `error` state, with the reason in its error. The
release's status:

| Source status | Status here while files are missing |
|---|---|
| `released` | `in_review`: it is not offered to agents until its files arrive |
| any other | the same as on the source |

The result is `files-not-here`, and its `reason` lists the files and the status change. Importing the release
again once the files are on this server (at their `path`, or uploaded with the same sha256) replaces the error uploads
with the real files and gives the release its source status.

Docker images work the same way. An image entry marked `missing: true` (get-in marks the images it could not
push to this server's registry) gets the release imported with the same status rule, and its `reason` lists the
images. Importing it again without the mark gives it its source status.

```yaml
key: Release/46.dockers@1.0.0
data:
  # ...
  images:
    - name: api
      imageUrl: registry.local/team/api:1.0.0
      missing: true
```

The release `metadata` is stored as sent. When get-in pushes a release's images under new names, it writes their
source and target names into that release's `metadata.imagesDict` (see
[get-in](./snapshot-scripts#get-in)):

```yaml
key: Release/46.dockers@1.0.0
data:
  metadata:
    imagesDict:
      "harbor.src:5000/team/api:1.0.0": "registry.local/team/api:1.0.0"
```

## Import history: what was imported, what is missing

Every import is recorded per resource (its **latest** result). Two endpoints read it; each lists only the kinds the
caller may export or import. Role / UserGroup / User go to the identity provider and have no history.

**`GET /api/v2/import/history`** — every imported resource, latest import first:

```bash
curl -H "Authorization: Bearer $TOKEN" "$GETAPP/api/v2/import/history?results=pending,failed&search=getapp-agent"
```

```json
{
  "total": 2, "page": 1, "pageSize": 50,
  "counts": { "created": 118, "updated": 4, "pending": 1, "failed": 1 },
  "items": [
    {
      "key": "Rule/In Netanya", "kind": "Rule", "id": "In Netanya",
      "result": "pending", "reason": "waits for DeviceType/laptop", "waitingFor": ["DeviceType/laptop"],
      "source": "global-staging", "importedBy": "dana@getapp.local",
      "firstImportedAt": "2026-12-06T09:12:00.000Z", "lastImportedAt": "2026-12-06T09:40:00.000Z"
    }
  ]
}
```

| Query | Meaning |
|---|---|
| `kinds` | Comma-separated kinds (default: every kind the caller may read) |
| `results` | Comma-separated results, e.g. `pending,files-not-here,failed` |
| `importedBy` | Part of the importer's email or user name |
| `search` | Part of the key, e.g. `getapp-agent` |
| `from`, `until` | Last import within this range (ISO-8601) |
| `page`, `pageSize` | Default `1` and `50` (at most `500`) |

`counts` counts the resources per result with the same filters (except `results`).

**`GET /api/v2/import/pending`** — every resource whose import did not finish (`pending`, `files-not-here`,
`failed`), with what is missing:

```json
{
  "total": 2,
  "counts": { "pending": 1, "files-not-here": 1 },
  "items": [
    {
      "key": "Rule/In Netanya", "result": "pending", "importedBy": "dana@getapp.local", "lastImportedAt": "...",
      "missing": [
        { "key": "Release/getapp-agent@1.5.0", "state": "pending", "reason": "waits for Project/getapp-agent" },
        { "key": "DeviceType/laptop", "state": "not-imported" }
      ],
      "blocks": []
    },
    {
      "key": "Release/getapp-agent@1.5.0", "result": "files-not-here",
      "reason": "1 file(s) in error state (not here: agent.rpm); release set to in_review",
      "missing": [], "blocks": ["Rule/In Netanya"]
    }
  ],
  "notImported": [{ "key": "DeviceType/laptop", "neededBy": ["Rule/In Netanya"] }]
}
```

- **`missing`** — each key a pending resource waits for, and why it is not there: `pending`, `failed` or
  `files-not-here` (its own import, with its reason), `not-imported` (no import brought it: import it), or
  `imported` (it arrived since; the next import of the waiting resource applies it).
- **`blocks`** — the unfinished resources waiting for this one.
- **`notImported`** — the keys no import brought here, with the resources that need them: importing those
  finishes the pending ones.
- A `files-not-here` or `failed` resource says why in `reason` (the missing files or images, the error).

Filters: `kinds`, `results` (some of the three), `importedBy`, `search`.

## Roles, user groups and users

`Role`, `UserGroup` and `User` documents are imported by the gateway into the identity provider. Their `dependsOn` puts
roles before the groups that map them, parent groups before their subgroups, and groups before their users.
Something that already exists on this server is `skipped` and is **not** updated (newest-wins does not apply
to roles, user groups and users):

- **Role.** A custom composite role is created with the child roles this server has; children it does not
  have are left out and listed in the `reason`. A non-composite role this server does not know is `skipped`
  (the app's own roles come with the server version): a missing role never fails the import.
- **UserGroup.** Created under its parent group, with its attributes and the role mappings of roles this
  server has; the others are left out and listed in the `reason`. If the parent group does not exist here,
  the result is `failed`.
- **User.** Existing users (same username) are skipped. A new user is created in the groups that exist here.
  Groups that are missing are left out and listed in the result's `reason`.

**Passwords.** Passwords are never exported. To give a new user a password, add it to the user's document
before importing:

```yaml
key: User/dana
version: v2
timestamp: '2026-11-16T12:00:00.000Z'
dependsOn: [UserGroup/lab/night-shift]
data:
  username: dana
  email: dana@getapp.local
  groups: [/lab/night-shift]
  password: Change-Me-1
  temporaryPassword: true   # default: the user must replace it at first login; false keeps it
```

Without `password`, the user must set a password at first login (`UPDATE_PASSWORD`). The password is used only
when the user is created; an existing user is skipped and keeps its password.

With `dryRun=true`, a group the same request would create counts as existing for its subgroups and users.

## Examples

A single release whose files you already copied to this server's bucket, at the `path` each file has in the
document:

```bash
curl -X POST "$GETAPP/api/v2/import?failOnError=true" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/yaml' --data-binary @release.yaml
```

Check a file first without writing anything:

```bash
curl -X POST "$GETAPP/api/v2/import?dryRun=true" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/yaml' --data-binary @export.yaml
```

---

[← Previous: Export](./export) | [Next: Server Snapshot →](./server-snapshot)
