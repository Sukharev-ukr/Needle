-- Local only: SQL logins for the Functions host, because local SQL Server has no Entra ID.
-- Azure uses managed identity users instead (CREATE USER ... FROM EXTERNAL PROVIDER),
-- one identity per role (see docs/app-settings.md).
-- Variables come from sqlcmd -v (see scripts/local/migrate.sh, which validates them).
-- Re-running updates the passwords, so a changed .env takes effect.
IF SUSER_ID(N'nova_app') IS NULL
    CREATE LOGIN nova_app WITH PASSWORD = N'$(NOVA_APP_PASSWORD)', CHECK_POLICY = OFF;
ELSE
    ALTER LOGIN nova_app WITH PASSWORD = N'$(NOVA_APP_PASSWORD)';
GO
IF SUSER_ID(N'nova_retention_app') IS NULL
    CREATE LOGIN nova_retention_app WITH PASSWORD = N'$(NOVA_RETENTION_PASSWORD)', CHECK_POLICY = OFF;
ELSE
    ALTER LOGIN nova_retention_app WITH PASSWORD = N'$(NOVA_RETENTION_PASSWORD)';
GO
USE [$(NOVA_DB)];
GO
IF USER_ID(N'nova_app') IS NULL
    CREATE USER nova_app FOR LOGIN nova_app;
IF USER_ID(N'nova_retention_app') IS NULL
    CREATE USER nova_retention_app FOR LOGIN nova_retention_app;
-- Smoke-test reader: a user without a login, used via EXECUTE AS to check what RLS shows.
IF USER_ID(N'nova_smoke_reader') IS NULL
    CREATE USER nova_smoke_reader WITHOUT LOGIN;
GO
ALTER ROLE nova_writer ADD MEMBER nova_app;
ALTER ROLE nova_retention ADD MEMBER nova_retention_app;
GRANT SELECT ON nova.session_records TO nova_smoke_reader;
GO
