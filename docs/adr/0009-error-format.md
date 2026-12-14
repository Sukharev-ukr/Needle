# ADR-0009: API error format

- Status: accepted
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

The first contract used a custom error body `{ error, detail }`. The tablet outbox must decide per response whether to retry, drop the record into its rejected store, or ask for enrolment. Future consumers (Phase 2 dashboard, API Management if ADR-0006 triggers) should not need NOVA-specific parsing.

## Options

1. Keep the custom `{ error, detail }` body.
2. RFC 9457 problem details (`application/problem+json`) with a NOVA extension member `code`.
3. RFC 9457 with only `type` URIs as the machine-readable key.

## Decision

Option 2. Every 4xx and 5xx response is `application/problem+json` with `type`, `title`, `status` and a stable `code` from a closed enum (`invalid_body`, `invalid_token`, ...). 400 responses may add `errors[]` with a JSON Pointer per problem, and never echo submitted values. Each response pins its `status` and allowed `code` values in the schema, so a 503 body cannot carry `invalid_token`. A Spectral rule (`nova-error-problem-json`) fails CI if a 4xx/5xx response uses another media type or lacks `code`. A bad setup code on `/devices/enroll` is a 400 `invalid_setup_code` (like OAuth 2.0 `invalid_grant`), because a 401 must carry an HTTP authentication challenge and none applies there.

## Consequences

- Standard format that gateways and generic clients understand; still one short string to branch on in the outbox.
- Option 3 was rejected because a dereferenceable `type` URI needs a hosted page per error, which the POC does not have; `type` stays `about:blank`.
- Breaking change for anyone coding against the 0.1.0 mock: `error` is now `code`.

## Evidence

`npm run lint:api` passes; `npm run lint:api:selftest` proves the rule fails a non-problem error response. Prism mock returns `application/problem+json` for 400/401/503 (README examples).
