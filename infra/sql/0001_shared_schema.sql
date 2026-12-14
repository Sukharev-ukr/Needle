-- 0001: shared database, tenancy model A (ADR-0001), schema from ADR-0007.
-- Runs in every environment, inside one transaction (see scripts/local/migrate.sh). Users and logins are environment-specific and live elsewhere
-- (local: scripts/local/sql/local-users.sql; Azure: Entra users for managed identities).
CREATE SCHEMA nova;
GO
CREATE SCHEMA security;
GO

CREATE TABLE nova.tenants (
    tenant_id   uniqueidentifier NOT NULL CONSTRAINT pk_tenants PRIMARY KEY,
    created_at  datetime2(0)     NOT NULL CONSTRAINT df_tenants_created DEFAULT SYSUTCDATETIME()
);
GO

-- age_bracket codes: 1 = 5-8, 2 = 9-12, 3 = 13-18. mode: b = blow, t = tap.
CREATE TABLE nova.session_records (
    tenant_id     uniqueidentifier NOT NULL
        CONSTRAINT fk_records_tenant REFERENCES nova.tenants (tenant_id),
    event_id      uniqueidentifier NOT NULL,
    age_bracket   tinyint          NOT NULL CONSTRAINT ck_records_age CHECK (age_bracket IN (1, 2, 3)),
    mode          char(1)          NOT NULL CONSTRAINT ck_records_mode CHECK (mode IN ('b', 't')),
    completed     bit              NOT NULL,
    duration_s    smallint         NOT NULL CONSTRAINT ck_records_duration CHECK (duration_s BETWEEN 0 AND 1800),
    rating        tinyint          NULL     CONSTRAINT ck_records_rating CHECK (rating BETWEEN 1 AND 5),
    app_version   varchar(16)      NOT NULL,
    session_hour  datetime2(0)     NOT NULL
        CONSTRAINT ck_records_session_hour CHECK (DATEPART(MINUTE, session_hour) = 0 AND DATEPART(SECOND, session_hour) = 0),
    received_hour datetime2(0)     NOT NULL
        CONSTRAINT ck_records_received_hour CHECK (DATEPART(MINUTE, received_hour) = 0 AND DATEPART(SECOND, received_hour) = 0),
    -- ADR-0003: a duplicate event_id raises 2627, which the Processor counts as success.
    CONSTRAINT pk_session_records PRIMARY KEY (tenant_id, event_id)
);
GO

-- Retention job (ADR-0007) deletes by session_hour in batches.
CREATE INDEX ix_records_session_hour ON nova.session_records (session_hour);
GO

-- Roles. Environment scripts add users to them.
CREATE ROLE nova_writer;    -- Processor: insert records
CREATE ROLE nova_retention; -- Retention timer: delete old records across tenants
CREATE ROLE nova_admin;     -- onboarding script: add tenants
GO
-- Insert only: the Processor never reads records (a duplicate shows up as error 2627).
GRANT INSERT ON nova.session_records TO nova_writer;
GRANT SELECT, DELETE ON nova.session_records TO nova_retention;
GRANT SELECT, INSERT ON nova.tenants TO nova_admin;
GO

-- Row-level security (ADR-0001, model A). The caller sets the tenant on each connection:
--   EXEC sp_set_session_context @key = N'tenant_id', @value = @tenantId;
-- The tenant value comes only from the verified token (never from the record body).
CREATE FUNCTION security.fn_tenant_predicate (@tenant_id uniqueidentifier)
RETURNS TABLE
WITH SCHEMABINDING
AS
RETURN
    SELECT 1 AS allowed
    WHERE @tenant_id = CAST(SESSION_CONTEXT(N'tenant_id') AS uniqueidentifier)
       OR IS_MEMBER(N'nova_retention') = 1;
GO

CREATE SECURITY POLICY security.tenant_isolation
    ADD FILTER PREDICATE security.fn_tenant_predicate(tenant_id) ON nova.session_records,
    ADD BLOCK PREDICATE security.fn_tenant_predicate(tenant_id) ON nova.session_records AFTER INSERT,
    ADD BLOCK PREDICATE security.fn_tenant_predicate(tenant_id) ON nova.session_records AFTER UPDATE
WITH (STATE = ON, SCHEMABINDING = ON);
GO
