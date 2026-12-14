# App settings (interface between Bicep, Functions and local dev)

Proposed names. The Functions code (team) reads these; Bicep (phase 4) sets them in Azure; `api/local.settings.json.example` sets them locally. Change a name here first, then in all three places.

| Setting                     | Local value                        | Azure value (phase 4)                                                                          | Used by                                                                 |
| --------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `AzureWebJobsStorage`       | `UseDevelopmentStorage=true`       | identity-based: `AzureWebJobsStorage__accountName`                                             | Functions host                                                          |
| `RecordsStorage`            | `UseDevelopmentStorage=true`       | identity-based: `RecordsStorage__queueServiceUri` = `https://<account>.queue.core.windows.net` | Ingest (send), Processor (queue trigger `connection: "RecordsStorage"`) |
| `RECORDS_QUEUE_NAME`        | `records`                          | `records` (poison queue: `records-poison`)                                                     | Ingest, Processor                                                       |
| `SQL_SERVER`                | `localhost,1433`                   | `<server>.database.windows.net`                                                                | Processor, Retention                                                    |
| `SQL_DATABASE`              | `nova`                             | `sqldb-nova`                                                                                   | Processor, Retention                                                    |
| `SQL_AUTH`                  | `sql-password`                     | `managed-identity`                                                                             | Processor, Retention                                                    |
| `SQL_USER` / `SQL_PASSWORD` | `nova_app` / from `.env`           | not set                                                                                        | local only                                                              |
| `TENANCY`                   | `shared`                           | `shared` (ADR-0001)                                                                            | Processor                                                               |
| `JWT_ISSUER`                | `https://nova.local`               | `https://<function-app>.azurewebsites.net`                                                     | Ingest, Enroll                                                          |
| `JWT_AUDIENCE`              | `nova-ingest`                      | `nova-ingest`                                                                                  | Ingest                                                                  |
| `KEY_VAULT_URI`             | empty (local signing key, phase 3) | `https://<vault>.vault.azure.net/`                                                             | Enroll (sign), Ingest (public key)                                      |
| `JWT_KEY_NAME`              | `token-signing`                    | `token-signing`                                                                                | Enroll, Ingest                                                          |
| CORS (host setting)         | `http://localhost:5173`            | Static Web Apps origin (ADR-0008)                                                              | Functions host                                                          |

Database roles (from `infra/sql/0001_shared_schema.sql`): `nova_writer` (Processor), `nova_retention` (Retention, sees all tenants), `nova_admin` (tenant onboarding). In Azure each Function App identity becomes a database user in one of these roles.

The Processor must call `sp_set_session_context N'tenant_id', <tid from the token>` on every connection before inserting; without it, row-level security hides and blocks all rows.

Retention must connect as a different principal from the Processor. `nova_retention` bypasses row-level security, so if one identity held both roles, the Processor could see every tenant. All Functions share one Function App, so in Azure the plan (phase 4) is a second user-assigned managed identity that only the Retention function uses (`ManagedIdentityCredential` with `RETENTION_SQL_CLIENT_ID`). Locally the same split uses two SQL logins.

If you change values in `.env` (port, database, passwords), change the same values in your `api/local.settings.json`.
