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
| A wrapped document with its own options | `{ "document": {...}, "arguments": { "artifactBase": "s3://..." } }` |
| Base64 (generated install.yaml tasks) | `{ "documentBase64": "<base64 of the YAML>", "failOnError": true }` |

Each document is identified by its `key`. Older documents with `kind` + `id` are accepted; a `kind` that
contradicts the key is a `400`.

## Options

| Option | Meaning |
|---|---|
| `dryRun` | Report what would happen for each document; write nothing. |
| `failOnError` | Answer `422` (with the results) when a document failed, so a script or an install task fails too. |
| `onConflict` | `newest-wins`, the only policy (the default). |
| `artifactBase` | Releases and config revisions whose files were copied to this server's storage: where, as `<artifactBase>/<project>/<version>/<name>` (config files: `<artifactBase>/<project>/<semVer>/[<group>/]<name>`). For example `s3://getapp-artifacts/releases`. |
| `filesListed` | Used with `artifactBase`: which files you copied yourself into the `artifactBase` location (e.g. `s3://getapp-artifacts/releases`), one per line, as in a snapshot's `files.txt` (`<project> <version> <name> [<sha256>]`, e.g. `getapp-agent 1.5.0 getapp-agent-1.5.0.rpm`). The import looks for a listed file at `<artifactBase>/<project>/<version>/<name>` and checks its size and sha256 against the document (the sha256 on the line is ignored). A listed file that is missing or different makes the release `pending`; a file that is not listed and not found otherwise makes it `files-not-here`. |

Options are query parameters (`?dryRun=true`). They may also be written in the body: a document with only
`options:` sets them for the whole file, and a document may carry its own as top-level fields.
Query parameters win over the body; a document's own options win over the file's.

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
- **Kinds.** An unknown kind is a `400`.
- **Config revisions.** A `ConfigRevision` key ends with its semVer; a different `data.semVer` is a `400`.
- **Roles.** The caller needs the import roles of **every** kind in the file (and `manage-config-map` to
  import the device types of a config map). A missing role is a `403` and nothing is imported.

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
   bind their files: a file already in this server's bucket at the same object key, or uploaded with the same
   sha256, or placed under `artifactBase`. A release whose files are not here is `files-not-here`; importing it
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
| `files-not-here` | A release or config revision whose files are not on this server yet. |
| `failed` | An error (`reason`). With `failOnError=true` the whole answer is `422`. |

`"result": "failed"` in the summary means at least one document failed; the others were still imported.

## Roles, user groups and users

`Role`, `UserGroup` and `User` documents are imported by the gateway into the identity provider. Their `dependsOn` puts
roles before the groups that map them, parent groups before their subgroups, and groups before their users.
Something that already exists on this server is `skipped` and is **not** updated (newest-wins does not apply
to roles, user groups and users):

- **Role.** There are two kinds of roles:
  - *Basic roles* are single permissions (for example `create-project`). They are part of GetApp: each
    server version comes with its own set, and an import cannot add one. A basic role this server does not
    have (for example, one added in a newer GetApp version) is `failed`.
  - *Composite roles* group basic roles into one role that can be given to a group (for example
    `contributor` holds `create-project`, `create-release`, ...). GetApp comes with some; others are
    created by an administrator. A composite role this server does not have is created here with the same
    child roles.
- **UserGroup.** Created under its parent group, with its attributes and role mappings. If the parent group
  does not exist here, the result is `failed`.
- **User.** Existing users (same username) are skipped. A new user is created in the groups that exist here
  and must set a new password (`UPDATE_PASSWORD`). Groups that are missing are left out and listed in the
  result's `reason`.

With `dryRun=true`, a group the same request would create counts as existing for its subgroups and users.

## Examples

A single release whose files you already copied to this server's storage:

```bash
curl -X POST "$GETAPP/api/v2/import?artifactBase=s3://getapp-artifacts/releases&filesListed=getapp-agent%201.5.0%20getapp-agent-1.5.0.rpm%203b4f...&failOnError=true" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/yaml' --data-binary @release.yaml
```

Check a file first without writing anything:

```bash
curl -X POST "$GETAPP/api/v2/import?dryRun=true" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/yaml' --data-binary @export.yaml
```

---

[← Previous: Export](./export) | [Next: Server Snapshot →](./server-snapshot)
