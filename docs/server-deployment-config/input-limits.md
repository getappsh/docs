---
id: input-limits
title: Request Input Limits
sidebar_label: Request Input Limits
sidebar_position: 3
---

# Request Input Limits

The API server validates every request field it accepts from devices against a set of **input limits**:
maximum string lengths, maximum array sizes, numeric ranges, regular expressions, sizes of free-form
objects, and rules for request headers. The limits have safe built-in defaults and can be changed per
deployment **without a code change**, through a JSON file and/or environment variables.

The same values are used everywhere, so they can never disagree:

| Where | What it does with the limits |
|---|---|
| DTO validation (`ValidationPipe`) | Rejects an invalid path parameter, query parameter or body field with `400 Bad Request`. |
| Header validation middleware | Checks the configured headers on **every** request and strips or rejects invalid values. |
| Swagger / OpenAPI (`/docs/*-json`) | Publishes the limits as `maxLength`, `maxItems`, `minimum`, `maximum`, `pattern`, `maxProperties`. |
| Request contract export (`npm run contract:export`) | Writes per-route HTTP header rules and draft-04 JSON schemas built from the same values. |
| Optional contract validation middleware | Validates device v2 requests against that exported contract when no external request filter is in front of the server. |

:::note Scope
The limits are applied to the **device v2 API** — the routes exposed by the Device V2 Swagger document
(`/docs/v2/device`). Header rules in the `headers` section are checked on every request.
:::

## How the effective limits are resolved

```mermaid
flowchart LR
  A[Built-in defaults] --> B["JSON file at INPUT_LIMITS_FILE"]
  B --> C["INPUT_LIMIT_* environment variables"]
  C --> D[Effective limits]
```

1. **Built-in defaults** (listed in the [reference](#reference) below).
2. **The JSON file** whose path is in `INPUT_LIMITS_FILE`, if set. Only the keys present in the file change;
   everything else keeps its default.
3. **Environment variables** `INPUT_LIMIT_<KEY>`, which win over the file for single numeric values.

Rules that always apply:

- **Read once at startup.** The values are loaded when the server starts. A change to the file or to an
  environment variable takes effect **after a restart** of the `api` pod.
- **Fail-safe.** A missing or unreadable file, invalid JSON, an unknown section or key, a value of the
  wrong type, an invalid regular expression, a range whose `min` would exceed its `max`, a header rule
  whose `minLength` is greater than its `maxLength`, or a new header without `maxLength` and `pattern` is
  **ignored with a warning**, and the previous value is kept. A mistake can never disable a limit.
- **Bounded values.** Lengths, counts and sizes must be integers from `1` to `100000000`. Range bounds must
  be safe integers (negative values are allowed). Regular expressions must be non-empty, compile, and be at
  most 1000 characters long. `contract.recursionDepth` must be an integer from `0` to `10`.
- **Logged.** At startup the server logs the full effective configuration once, under the `InputLimits`
  context:

  ```text
  LOG [InputLimits] Effective input limits: {"strings":{"MAX_ID":128,...},"arrays":{...},"ranges":{...},...}
  ```

  Every ignored value produces one warning in the same context, for example:

  ```text
  WARN [InputLimits] strings.MAX_ID: 0 is not an integer in 1..100000000; keeping the default
  WARN [InputLimits] ranges.PAGE_SIZE.min: min would exceed max; keeping the default
  WARN [InputLimits] patterns.URL: "([" is not a valid regular expression; keeping the default
  WARN [InputLimits] INPUT_LIMIT_NOPE: unknown limit ignored
  ```

## Overriding the limits

### Option 1 — JSON file

Create a JSON file containing **only the values you want to change**, and point `INPUT_LIMITS_FILE` at it.

```json title="input-limits.json"
{
  "strings": { "MAX_ID": 256 },
  "arrays": { "MAX_ITEMS_SMALL": 50 },
  "ranges": {
    "PAGE_SIZE": { "max": 500 },
    "ESTIMATE_TIME": { "min": 0, "max": 86400 }
  },
  "patterns": { "URL": "^https://[^\\s\\x00-\\x1F\\x7F/?#]+([/?#][^\\s\\x00-\\x1F\\x7F]*)?$" },
  "headers": {
    "x-request-id": { "mode": "reject" }
  }
}
```

```bash
INPUT_LIMITS_FILE=/config/input-limits.json
```

With this file, every other value (for example `MAX_NAME`, `PERCENT`, or the `device-auth` header rule)
stays at its default.

:::tip Escaping in JSON
Regular expressions are JSON strings, so every backslash is written twice: the regex `^\d+$` is
`"^\\d+$"` in the file.
:::

### Option 2 — Environment variables

Single numeric values can be set without a file:

| Variable | Changes | Example |
|---|---|---|
| `INPUT_LIMIT_<KEY>` | A `strings` or `arrays` limit | `INPUT_LIMIT_MAX_ID=256` |
| `INPUT_LIMIT_<KEY>_MIN` | The lower bound of a range | `INPUT_LIMIT_ESTIMATE_TIME_MIN=0` |
| `INPUT_LIMIT_<KEY>_MAX` | The upper bound of a range | `INPUT_LIMIT_PAGE_SIZE_MAX=500` |

```bash
INPUT_LIMIT_MAX_ID=256
INPUT_LIMIT_MAX_ITEMS_SMALL=50
INPUT_LIMIT_PAGE_SIZE_MAX=500
INPUT_LIMIT_ESTIMATE_TIME_MIN=0
INPUT_LIMIT_ESTIMATE_TIME_MAX=86400
```

`patterns`, `objects`, `headers`, `transportHeaders` and `contract` can only be changed in the file.

### Combining both

The environment wins over the file. With this file:

```json
{ "strings": { "MAX_ID": 200, "MAX_NAME": 300 } }
```

and `INPUT_LIMIT_MAX_ID=256`, the effective values are `MAX_ID = 256` (env), `MAX_NAME = 300` (file),
and every other string limit keeps its default.

### Kubernetes example

The file is typically delivered as a ConfigMap mounted into the `api` pod. This is an example of how to
wire it; adapt names and the namespace to your chart.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: getapp-input-limits
data:
  input-limits.json: |
    {
      "strings": { "MAX_ID": 256 },
      "ranges": { "PAGE_SIZE": { "max": 500 } }
    }
---
# In the api Deployment
spec:
  template:
    spec:
      containers:
        - name: api
          env:
            - name: INPUT_LIMITS_FILE
              value: /config/input-limits.json
          volumeMounts:
            - name: input-limits
              mountPath: /config
              readOnly: true
      volumes:
        - name: input-limits
          configMap:
            name: getapp-input-limits
```

After changing the ConfigMap, restart the `api` pods (for example `kubectl rollout restart deployment/api`)
and check the `Effective input limits` log line.

### Docker Compose example

```yaml
services:
  api:
    environment:
      INPUT_LIMITS_FILE: /config/input-limits.json
      INPUT_LIMIT_PAGE_SIZE_MAX: "500"
    volumes:
      - ./input-limits.json:/config/input-limits.json:ro
```

## Reference

### `strings` — maximum string length

| Key | Default | Typical fields |
|---|---|---|
| `MAX_ID` | 128 | Device, catalog, platform and rule identifiers, IP/MAC addresses, coordinates |
| `MAX_NAME` | 256 | Names, OS/version strings, topics, metric names, search text |
| `MAX_TEXT` | 4096 | Short free text |
| `MAX_LONG_TEXT` | 16384 | Long free text, inline rule JSON |
| `MAX_LOG` | 65536 | `messageLog` of delivery/deploy status, log messages |
| `MAX_URL` | 2048 | URLs (`urlGetAppServerActive`, `urlGetAppServerAvailable`), the URL query part |
| `MAX_PATH` | 512 | File paths |
| `MAX_TOKEN` | 8192 | Tokens |

For string arrays, the limit applies to **each item**.

### `arrays` — maximum number of items

| Key | Default | Typical fields |
|---|---|---|
| `MAX_ITEMS_SMALL` | 100 | Filters (`groups`, `topics`, `names`, `levels`), device types, server URLs |
| `MAX_ITEMS` | 1000 | Bulk lists (log and metric batches, platform devices) |

### `ranges` — numeric bounds

Each range is an object with an optional `min` and an optional `max` (both inclusive). A side that is not
set is not enforced.

| Key | Default | Fields |
|---|---|---|
| `PERCENT` | `min: 0`, `max: 100` | Battery `level` / `health`, deploy `progress`, discovery `power` |
| `PAGE` | `min: 1`, `max: 2147483647` | `page` |
| `PAGE_SIZE` | `min: 1`, `max: 1000` | `perPage` |
| `OFFSET` | `min: 0`, `max: 2147483647` | Telemetry logs `offset` |
| `LOGS_QUERY_LIMIT` | `min: 1`, `max: 1000` | Telemetry logs `limit` |
| `METRICS_QUERY_LIMIT` | `min: 1`, `max: 10000` | Telemetry metrics `limit` |
| `DURATION_MINUTES` | `min: 0` | Battery `timeRemainingMinutes` |
| `BYTES` | `min: 0` | `storageAvailable`, `downloadData` |
| `BANDWIDTH` | `min: 0` | Discovery `bandwidth`, `downloadSpeed` |
| `BIT_NUMBER` | `min: 0` | `bitNumber` |
| `ESTIMATE_TIME` | not bounded | `downloadEstimateTime`, `deployEstimateTime` |
| `WEATHER` | not bounded | Discovery `weather` |
| `METRIC_VALUE` | not bounded | Metric `value` |

Changing one side keeps the other:

```json
{ "ranges": { "PAGE_SIZE": { "max": 500 } } }
```

results in `PAGE_SIZE = { min: 1, max: 500 }`.

Each bound is checked against the **current** value of the other side when it is applied. To move a range
past its old bounds (for example `PAGE_SIZE` to `{ min: 2000, max: 5000 }`), set `max` before `min` in the
file. The order of environment variables is not guaranteed, so use the file for such a change.

### `patterns` — regular expressions

| Key | Default | Meaning | Fields |
|---|---|---|---|
| `ID` | `^[^\s\x00-\x1F\x7F]+$` | No whitespace or control characters | `deviceId`, `catalogId`, `platformId` path parameters |
| `URL` | `^https?://[^\s\x00-\x1F\x7F/?#]+([/?#][^\s\x00-\x1F\x7F]*)?$` | Absolute `http://` or `https://` URL with a host | `urlGetAppServerActive`, each `urlGetAppServerAvailable` item |

Examples of the default `URL` pattern:

| Value | Result |
|---|---|
| `http://getapp.local` | accepted |
| `https://10.0.0.5:3000/api?x=1` | accepted |
| `https://[::1]:8080/` | accepted |
| `getapp.local` | rejected (no scheme) |
| `ftp://host` | rejected (scheme not allowed) |
| `http://a b` | rejected (whitespace) |
| `""` | rejected (empty) |

To allow HTTPS only:

```json
{ "patterns": { "URL": "^https://[^\\s\\x00-\\x1F\\x7F/?#]+([/?#][^\\s\\x00-\\x1F\\x7F]*)?$" } }
```

### `objects` — free-form objects

Some fields accept a free-form object (custom metadata reported by the agent, log metadata, metric
labels). Each profile limits it as a whole:

| Field | Meaning |
|---|---|
| `maxKeys` | Maximum keys (or array items) on each level |
| `maxDepth` | Maximum nesting depth (`1` = flat object) |
| `maxBytes` | Maximum size of the object serialized as JSON |
| `maxKeyLength` | Maximum length of each key |

| Profile | maxKeys | maxDepth | maxBytes | maxKeyLength |
|---|---|---|---|---|
| `default` | 100 | 4 | 16384 | 128 |
| `deviceMetadata` | 100 | 4 | 16384 | 128 |
| `discoveryMetadata` | 100 | 4 | 16384 | 128 |
| `logMetadata` | 50 | 2 | 4096 | 128 |
| `metricLabels` | 20 | 1 | 2048 | 128 |

Keys named `__proto__`, `constructor`, `prototype`, or starting with `$` are always rejected. Metric
`labels` additionally accept only string values. Custom device metadata (`deviceMetadata`) also validates
its declared fields (for example `battery`) while keeping unknown keys.

Fields are merged one by one:

```json
{ "objects": { "metricLabels": { "maxKeys": 40 } } }
```

results in `metricLabels = { maxKeys: 40, maxDepth: 1, maxBytes: 2048, maxKeyLength: 128 }`.

### `headers` — headers checked on every request

The header validation middleware runs before anything else on every request, and checks each header
listed here **when it is present** (a missing header is not an error).

| Field | Meaning |
|---|---|
| `minLength`, `maxLength` | Allowed value length |
| `pattern` | Regular expression the whole value must match |
| `mode` | `strip` (default): remove the invalid header and continue as if it was not sent. `reject`: answer `400` with `"message": "Invalid request header"`. |

Defaults:

| Header | minLength | maxLength | pattern | mode |
|---|---|---|---|---|
| `x-request-id` | 1 | 64 | `^[A-Za-z0-9_-]+$` | `strip` |
| `device-auth` | 1 | 256 | `^[\x21-\x7E]+$` (visible ASCII, no spaces) | `strip` |

Every stripped or rejected header is logged with the header name, the reason and the route — **never the
value**:

```text
WARN [HeaderValidation] Stripped header "x-request-id" (longer than 64) on GET /api/v2/device/d1/deviceData
```

Header names are case-insensitive. To change an existing rule, give only the fields to change. To add a
new header, give at least `maxLength` and `pattern` (`minLength` defaults to `1`, `mode` to `strip`):

```json
{
  "headers": {
    "Device-Auth": { "maxLength": 512 },
    "x-tenant": { "maxLength": 32, "pattern": "^[a-z0-9-]+$", "mode": "reject" }
  }
}
```

### `transportHeaders` — headers of the request contract

Rules for standard HTTP headers that are written into the exported request contract and checked by the
optional contract validation middleware. They are **not** checked by the header middleware. The format is
the same as `headers` (`mode` is ignored).

| Header | maxLength | Default pattern |
|---|---|---|
| `authorization` | 8192 | `Bearer` followed by a JWT (only on routes that require authentication) |
| `host` | 255 | Host name or IP address with an optional port |
| `connection` | 32 | One of `keep-alive`, `close`, `Keep-Alive`, `Close` |
| `accept` | 256 | Printable ASCII |
| `accept-encoding` | 128 | Letters, digits, spaces and `, ; = . * -` |
| `user-agent` | 256 | Printable ASCII |

:::caution Placeholders
Except `connection`, these defaults are generic placeholders. Replace them with the exact values the
agent sends, taken from a recording of real agent traffic, for example:

```json
{ "transportHeaders": { "accept-encoding": { "pattern": "^gzip, deflate$" } } }
```
:::

### `contract` — request contract settings

| Key | Default | Meaning |
|---|---|---|
| `recursionDepth` | `0` | Self-referencing schemas (for example nested `devices`) are listed as an exception when `0`, or unrolled this many levels deep (`1`–`10`). |
| `maxBodyBytes` | `1048576` (1 MiB) | Largest request body accepted on contract routes; written as the `content-length` range. |

## Common scenarios

| Goal | File | Environment |
|---|---|---|
| Allow longer device identifiers | `{ "strings": { "MAX_ID": 256 } }` | `INPUT_LIMIT_MAX_ID=256` |
| Smaller pages for the device list | `{ "ranges": { "PAGE_SIZE": { "max": 200 } } }` | `INPUT_LIMIT_PAGE_SIZE_MAX=200` |
| Bound the estimate times to one day | `{ "ranges": { "ESTIMATE_TIME": { "min": 0, "max": 86400 } } }` | `INPUT_LIMIT_ESTIMATE_TIME_MIN=0` and `INPUT_LIMIT_ESTIMATE_TIME_MAX=86400` |
| Bound `weather` (negative allowed) | `{ "ranges": { "WEATHER": { "min": -100, "max": 100 } } }` | `INPUT_LIMIT_WEATHER_MIN=-100` and `INPUT_LIMIT_WEATHER_MAX=100` |
| Fewer items in filters | `{ "arrays": { "MAX_ITEMS_SMALL": 20 } }` | `INPUT_LIMIT_MAX_ITEMS_SMALL=20` |
| Reject (instead of strip) a bad correlation id | `{ "headers": { "x-request-id": { "mode": "reject" } } }` | — |
| Accept larger request bodies | `{ "contract": { "maxBodyBytes": 4194304 } }` | — |

## What a client sees

An invalid field is answered by the standard validation error:

```http
POST /api/v2/device/d1/deviceData
Content-Type: application/json

{ "urlGetAppServerAvailable": ["getapp.local"] }
```

```json
{
  "statusCode": 400,
  "message": ["each value in urlGetAppServerAvailable must match /^https?:\\/\\/.../ regular expression"],
  "error": "Bad Request"
}
```

Undeclared body fields are removed before validation (free-form objects such as custom device metadata
keep their keys and are limited by their [`objects`](#objects--free-form-objects) profile).

## Request contract export and optional contract validation

`npm run contract:export` (in the `api` repository) builds the device v2 request contract from the same
limits and writes it to `dist/request-contract/`:

| Output | Content |
|---|---|
| `http/<METHOD>_<path>.conf` | One HTTP header configuration per route (`method`, `url`, `content-type`, `content-length`, and one line per header) |
| `schemas/` | One closed draft-04 JSON schema per route with a JSON body |
| `exceptions.json` | Routes or fields that cannot be fully expressed (for example free-form objects) |
| `request-contract.json`, `manifest.json` | The full contract and an index |

Example of a generated route configuration (excerpt):

```text
method enum "POST"
mjr-version numeric "1" "1"
min-version numeric "1" "1"
url regex "^/api/v2/device/[^\s\x00-\x1F\x7F]{1,128}/deviceData(?:\?[^#\s]{0,2048})?$"
content-type enum "application/json" "application/json; charset=utf-8"
content-length numeric "0" "1048576"
device-auth regex "^[\x21-\x7E]{1,256}$"
x-request-id regex "^[A-Za-z0-9_-]{1,64}$"
connection regex "^(keep-alive|close|Keep-Alive|Close)$"
```

The export reads the limits from **its own** environment, not from a running server. Run it with the same
`INPUT_LIMITS_FILE` and `INPUT_LIMIT_*` values as the deployment, otherwise the contract is built from the
defaults:

```bash
INPUT_LIMITS_FILE=./input-limits.json npm run contract:export
```

Run the export again and redeliver the files after changing a limit or a request DTO.

When no external request filter is in front of the server, the same contract can be enforced by the
server itself (off by default):

| Variable | Default | Meaning |
|---|---|---|
| `CONTRACT_VALIDATION_ENABLED` | `false` | Validate device v2 requests: URL, HTTP/1.1, headers, missing mandatory headers, no chunked bodies, and the JSON body against the schema. A body larger than `maxBodyBytes` is answered with `413`. |
| `CONTRACT_VALIDATION_MODE` | `report` | `report`: log violations and let the request continue. `enforce`: answer `400` (`403` for unregistered routes). |
| `CONTRACT_ALLOWLIST_ENABLED` | `false` | Treat `/api/` routes that are not in the contract as violations (`UNREGISTERED_ROUTE`): logged in `report` mode, blocked with `403` in `enforce` mode. |
| `CONTRACT_ALLOWLIST_EXEMPT` | `checkHealth` | Unanchored regular expression of paths never blocked by the allowlist (use `^` for a prefix). Setting it replaces the default, so keep `checkHealth` in it if probes need it. |
| `CONTRACT_STRIP_UNKNOWN_HEADERS` | `false` | Remove headers that are not in the route configuration (otherwise they are only logged). Keep it off where the server relies on headers such as `auth_type`, `x-forwarded-*` or `cookie`. |

Start with `CONTRACT_VALIDATION_ENABLED=true` and `CONTRACT_VALIDATION_MODE=report`, watch the
`ContractValidation` warnings, and switch to `enforce` once real traffic produces none:

```text
WARN [ContractValidation] {"event":"CONTRACT_VIOLATION","mode":"report","route":"POST /api/v2/device/{deviceId}/deviceData","method":"POST","path":"/api/v2/device/d1/deviceData","problems":["body:/urlGetAppServerAvailable/0:pattern"]}
```

Logs list the failing header names and body paths, never the submitted values.

## For developers

The limits are applied in DTOs with decorators from `libs/common/src/validators/input-limits.decorators.ts`.
Each decorator applies the class-validator rule **and** the matching OpenAPI keyword from the same
configured value:

| Decorator | Validation | OpenAPI |
|---|---|---|
| `@MaxLengthLimit('MAX_ID')` | `MaxLength` | `maxLength` |
| `@MaxLengthLimit('MAX_NAME', { each: true })` | `MaxLength` on each item | `items.maxLength` |
| `@ArrayMaxSizeLimit('MAX_ITEMS_SMALL')` | `ArrayMaxSize` | `maxItems` |
| `@RangeLimit('PERCENT')` | `Min` / `Max` for each configured side | `minimum` / `maximum` |
| `@MatchesLimit('URL')` | `Matches` | `pattern` |
| `@IsBoundedObject('metricLabels')` | Keys, depth, size and key length of a free-form object | `maxProperties` (not set when the `known` option is used) |

```ts
export class BatteryStatusDto {
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @RangeLimit('PERCENT')
  level: number;
}
```

Do not use literal numbers (`@Max(100)`) or `@Matches(new RegExp(...))` directly in device v2 DTOs; use
the decorators so the value stays configurable and documented.

To add a new limit:

1. Add the key to the matching type in `libs/common/src/validators/input-limits.ts`
   (`StringLimit`, `ArrayLimit`, `RangeKey`, `PatternLimit` or `ObjectProfile`).
2. Add its default to `DEFAULT_INPUT_LIMITS`.
3. Use it in the DTO with the matching decorator.
4. Document it on this page and in `libs/common/src/env/env.json`.
