# NOVA cloud POC

NOVA is an Augmented Reality web app for children aged 9-12 with needle fear, used on a tablet by a JGZ nurse during vaccination. The AR session runs entirely on the tablet. Camera and microphone data never leave the device.

This repository holds the cloud backend and delivery for the proof of concept: a write-only serverless API on Azure (EU), a queue, a database, and an offline-first PWA outbox. The AR page itself is out of scope.

Research question: how can NOVA be built as a scalable and secure cloud solution that all hospitals and Youth Healthcare organisations in the Netherlands can use?

## Rules

- No camera, microphone or media data is sent to the API. There is no endpoint that reads records and none that accepts media.
- No record may be lost or duplicated. The tablet keeps a record until it gets a 202.
- The data has no direct identifiers (we do not call it anonymous).
- Everything is reproducible from code: infrastructure, pipeline and scripts.

## Structure

| Folder                 | Purpose                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `app/`                 | PWA: outbox module, service worker, manifest (Vite)                                    |
| `api/`                 | Azure Functions (Ingest, Processor, enrol, retention) and `openapi.yaml`               |
| `packages/contracts/`  | Types and JSON Schemas generated from `api/openapi.yaml` (do not edit generated files) |
| `packages/auth/`       | ES256 token issue and verify, Key Vault or local keys (ADR-0012)                       |
| `packages/http-guard/` | Request guard: token, content type, 4 KB limit, schema, RFC 9457 errors                |
| `infra/`               | Bicep templates; `infra/sql/` holds numbered SQL migrations                            |
| `scripts/`             | onboard-tenant, revoke-device, replay-poison, teardown                                 |
| `tests/k6/`            | Load tests (ramp, reconnect burst)                                                     |
| `tests/e2e/`           | Playwright tests (offline, update, outbox flush)                                       |
| `docs/adr/`            | One architecture decision per file (copy `template.md`)                                |
| `docs/architecture/`   | C4 model (Structurizr) and diagram changelog                                           |
| `.github/workflows/`   | CI and deploy pipelines                                                                |

## Getting started

Requires Node 22.12 or newer (Vitest 5). `npm install` also builds `packages/contracts`.

```bash
npm install
npm run lint:api        # Spectral, fails on warnings
npm run gen             # regenerate packages/contracts from api/openapi.yaml
npm test                # contract tests (Ajv2020 against the exported schemas)
npm run mock            # Prism mock on http://localhost:4010
```

Try the mock:

```bash
curl -i -X POST http://localhost:4010/api/v1/records \
  -H 'Authorization: Bearer test' \
  -H 'Content-Type: application/json' \
  -d '{"event_id":"3f2b8c1e-5d4a-4b7e-9a10-1c2d3e4f5a6b","age_bracket":"9-12","mode":"blow","completed":true,"duration_s":170,"app_version":"0.1.0","session_hour":"2026-11-24T13:00:00Z"}'

curl -s http://localhost:4010/api/v1/health
curl -s -X POST http://localhost:4010/api/v1/devices/enroll \
  -H 'Content-Type: application/json' -d '{"setup_code":"K7QX-M2PA-9VND"}'
```

Ask the mock for an error response with the `Prefer` header, for example `-H 'Prefer: code=400'` or `-H 'Prefer: code=503'`. Errors are RFC 9457 `application/problem+json`; branch on the `code` member (ADR-0009). Prism returns the contract's static example for each error, not a message about your actual input.

A duplicate `event_id` gets 202, never 409 (ADR-0010).

### Local environment (Docker Compose)

Requires Docker with Compose v2.

```bash
npm run local:up      # Azurite, SQL Server 2022, Prism; creates queues, applies infra/sql, seeds 2 tenants
npm run local:smoke   # 9 checks: mock, queues, migration, row-level security, roles
npm run local:down    # stop (data is kept)
npm run local:reset   # stop and delete all local data
```

| Service                    | Address                                                                   |
| -------------------------- | ------------------------------------------------------------------------- |
| Prism mock                 | http://localhost:4010                                                     |
| Azurite blob, queue, table | 127.0.0.1:10000, 10001, 10002 (`UseDevelopmentStorage=true`)              |
| SQL Server                 | `localhost,1433`, database `nova`, login `nova_app` (passwords in `.env`) |

`local:up` copies `.env.example` to `.env` if it is missing; the values are for local containers only. For the Functions host, copy `api/local.settings.json.example` to `api/local.settings.json`; if you change values in `.env` (port, database, passwords), change them there too. Setting names are listed in [docs/app-settings.md](docs/app-settings.md).

### Contract workflow

1. Change `api/openapi.yaml`.
2. `npm run gen` and commit the changes in `packages/contracts/src`. CI fails if they are missing (`npm run check:drift`).
3. Import types and schemas from `@nova/contracts`:

```ts
import { sessionRecordSchema, type SessionRecord } from "@nova/contracts";
```

### Protecting an endpoint (Ingest)

`@nova/http-guard` checks, in this order: bearer token (ES256, scope), `Content-Type: application/json`, body at most 4096 bytes, JSON parse, schema. It answers 401/403/415/413/400/503 as problem+json (RFC 9457) with the codes from the contract, and never echoes submitted values.

```ts
import { app } from "@azure/functions";
import { createVerifier, tokenSettingsFromEnv } from "@nova/auth";
import { createRecordsGuard } from "@nova/http-guard";
import { withGuard } from "@nova/http-guard/functions";

const guard = createRecordsGuard(createVerifier(tokenSettingsFromEnv()));

app.http("records", {
  methods: ["POST"],
  route: "v1/records",
  authLevel: "anonymous", // the guard does auth
  handler: withGuard(guard, async ({ body, auth }, context) => {
    // body: SessionRecord (schema-valid); auth.tenantId: from the verified token only
    // ...send { tenant_id: auth.tenantId, ...body } to the queue
    return { status: 202 };
  }),
});
```

For local testing, `npm run local:token` creates a key pair in `.local/` (git-ignored), prints the `TOKEN_LOCAL_*` values for `api/local.settings.json` and a token for seed tenant `11111111-…`:

```bash
TOKEN=$(npm run -s local:token -- --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).token))')
curl -i -X POST http://localhost:7071/api/v1/records -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d @record.json
```

## Working agreement

- Contract first: change `api/openapi.yaml` before changing code.
- No merge to `main` without one review.
- Every decision that changes the architecture gets an ADR in `docs/adr/`.

## Decisions

See `docs/adr/`. Start with `0000-region.md`: it must be filled in after the day-1 region check.
