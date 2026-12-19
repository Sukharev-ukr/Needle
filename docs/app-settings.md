# App settings (interface between Bicep, Functions and local dev)

Agreed names. The Functions code (team) reads these; `infra/main.bicep` sets them in Azure; `api/local.settings.json.example` sets them locally. Change a name here first, then in all three places.

| Setting                     | Local value                  | Azure value (phase 4)                                                                          | Used by                                                                 |
| --------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `AzureWebJobsStorage`       | `UseDevelopmentStorage=true` | identity-based: `AzureWebJobsStorage__accountName`                                             | Functions host                                                          |
| `RecordsStorage`            | `UseDevelopmentStorage=true` | identity-based: `RecordsStorage__queueServiceUri` = `https://<account>.queue.core.windows.net` | Ingest (send), Processor (queue trigger `connection: "RecordsStorage"`) |
| `RECORDS_QUEUE_NAME`        | `records`                    | `records` (poison queue: `records-poison`)                                                     | Ingest, Processor                                                       |
| `SQL_SERVER`                | `localhost,1433`             | `<server>.database.windows.net`                                                                | Processor, Retention                                                    |
| `SQL_DATABASE`              | `nova`                       | `sqldb-nova`                                                                                   | Processor, Retention                                                    |
| `SQL_AUTH`                  | `sql-password`               | `managed-identity`                                                                             | Processor, Retention                                                    |
| `SQL_USER` / `SQL_PASSWORD` | `nova_app` / from `.env`     | not set                                                                                        | local only                                                              |
| `TENANCY`                   | `shared`                     | `shared` (ADR-0001)                                                                            | Processor                                                               |
| `JWT_ISSUER`                | `https://nova.local`         | `https://<function-app>.azurewebsites.net`                                                     | Ingest, Enroll                                                          |
| `JWT_AUDIENCE`              | `nova-ingest`                | `nova-ingest`                                                                                  | Ingest                                                                  |
| `TOKEN_KEY_ID`              | empty (uses `TOKEN_LOCAL_*`) | Key Vault key URI without version (`tokenKey.properties.keyUri`, set by `infra/main.bicep`)    | Ingest (verify), Enroll (sign) via `@nova/auth`                         |
| `TOKEN_KEY_VAULT_URI`       | empty                        | `https://<vault>.vault.azure.net/` (set by `infra/main.bicep`; `@nova/auth` does not need it)  | informational                                                           |
| `TOKEN_LOCAL_PUBLIC_JWK`    | from `npm run local:token`   | not set (refused in Azure)                                                                     | Ingest (verify), local only                                             |
| `TOKEN_LOCAL_PRIVATE_JWK`   | from `npm run local:token`   | not set (refused in Azure)                                                                     | Enroll (sign), local only                                               |
| CORS (host setting)         | `http://localhost:5173`      | Static Web Apps origin (ADR-0008)                                                              | Functions host                                                          |

Database roles (from `infra/sql/0001_shared_schema.sql`): `nova_writer` (Processor), `nova_retention` (Retention, sees all tenants), `nova_admin` (tenant onboarding). In Azure each Function App identity becomes a database user in one of these roles.

The Processor must call `sp_set_session_context N'tenant_id', <tid from the token>` on every connection before inserting; without it, row-level security hides and blocks all rows.

Retention must connect as a different principal from the Processor. `nova_retention` bypasses row-level security, so if one identity held both roles, the Processor could see every tenant. All Functions share one Function App, so in Azure the plan (phase 4) is a second user-assigned managed identity that only the Retention function uses (`ManagedIdentityCredential` with `RETENTION_SQL_CLIENT_ID`). Locally the same split uses two SQL logins.

If you change values in `.env` (port, database, passwords), change the same values in your `api/local.settings.json`.

## Token settings (`@nova/auth`)

`tokenSettingsFromEnv()` reads `JWT_ISSUER`, `JWT_AUDIENCE` and then:

- `TOKEN_KEY_ID` set: Key Vault (`DefaultAzureCredential`, needs the Key Vault Crypto User role). Verify uses the public key of the version named in the token's `kid`; sign uses the latest version.
- `TOKEN_KEY_ID` empty and `WEBSITE_INSTANCE_ID` set (running in Azure): start-up fails on purpose, so Azure never falls back to local keys.
- otherwise: `TOKEN_LOCAL_PUBLIC_JWK` / `TOKEN_LOCAL_PRIVATE_JWK` from `npm run local:token`.

Not yet set by `infra/main.bicep` (as of 2026-12-19): `JWT_ISSUER`, `JWT_AUDIENCE`, `RecordsStorage__queueServiceUri`, `SQL_AUTH`, `TENANCY`. Without `JWT_ISSUER` and `JWT_AUDIENCE` the guard cannot start.
