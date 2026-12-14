# ADR-0011: Types and runtime validation from the OpenAPI contract

- Status: accepted
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

`api/openapi.yaml` is the single source of truth (contract first). The PWA, the Functions and the mock must agree on the shape of a record without hand-copied types. OAS 3.1 schemas are JSON Schema 2020-12.

## Options

1. `openapi-typescript` for types, Ajv2020 + `ajv-formats` for runtime validation, both from the YAML.
2. Write schemas in code (Zod or TypeBox) and generate the OpenAPI document from them.
3. A full client/server generator (`openapi-generator`).
4. Hand-written types plus hand-written validation.

## Decision

Option 1. `packages/contracts` holds the types (`openapi-typescript`) and the request schemas exported as standalone 2020-12 documents (`scripts/export-schemas.mjs`). Generated files are committed; CI runs `npm run check:drift` and fails when they differ from the YAML.

## Consequences

- The YAML stays readable and reviewable, Spectral and Prism work on the same file, and the runtime validator uses the exact schema the contract publishes (`additionalProperties: false` rejects a `tenant_id` in the body).
- Option 2 would make TypeScript the source and the YAML an artefact, which breaks the contract-first rule in the README. Option 3 generates far more code than one endpoint needs and tends to lag on OAS 3.1. Option 4 drifts.
- Two generators to keep in sync (types and schemas); both run from one `npm run gen`.

## Evidence

`packages/contracts/test/schemas.test.ts` (Vitest) compiles the schemas with `Ajv2020` in strict mode, accepts the contract example and rejects 12 invalid variants. `npm run check:drift` passes on a clean checkout.
