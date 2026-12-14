-- Local only: a SQL login for the Functions host, because local SQL Server has no Entra ID.
-- Azure uses managed identity users instead (CREATE USER ... FROM EXTERNAL PROVIDER).
-- Variables come from sqlcmd -v (see scripts/local/migrate.sh).
IF SUSER_ID(N'nova_app') IS NULL
    CREATE LOGIN nova_app WITH PASSWORD = N'$(NOVA_APP_PASSWORD)', CHECK_POLICY = OFF;
GO
USE [$(NOVA_DB)];
GO
IF USER_ID(N'nova_app') IS NULL
    CREATE USER nova_app FOR LOGIN nova_app;
GO
ALTER ROLE nova_writer ADD MEMBER nova_app;
GO
