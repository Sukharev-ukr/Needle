# ADR-0013: Local development environment

- Status: accepted
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

Developers need the queue, the database and the mock API on their laptop, without an Azure subscription and without real secrets. Azure SQL behaviour that matters to us (row-level security, `SESSION_CONTEXT`, unique-key error 2627) must be testable locally.

## Options

1. Docker Compose: Azurite, SQL Server 2022 Developer, Prism, with init containers for queues and migrations.
2. A shared "dev" resource group in Azure for everyone.
3. Testcontainers started from the test suites only.
4. Azure SQL Edge instead of SQL Server 2022 (smaller, ARM-native).

## Decision

Option 1. `npm run local:up` starts everything and applies `infra/sql` migrations; `npm run local:smoke` checks queues, schema and row-level security.

## Consequences

- No cloud cost, works offline, same migrations as Azure, and the RLS separation test from ADR-0001 runs locally.
- SQL Server 2022 is not Azure SQL: no Entra authentication and no serverless auto-pause, so locally the app uses a SQL login (`nova_app`). Pause/resume behaviour must still be tested in Azure.
- The SQL Server image is amd64 only; Apple silicon runs it through emulation (slower start).
- Option 2 costs money and makes developers share state. Option 3 fits tests but not manual work against the mock and the queue. Option 4 was rejected because Microsoft retired Azure SQL Edge (September 2025).

## Evidence

`npm run local:reset && npm run local:up && npm run local:smoke` on a clean machine: 7 checks pass, including "tenant A cannot insert a row for tenant B" (error 33504) and "duplicate event_id raises 2627". Run on 2026-12-14 in about 10 s with cached images.
