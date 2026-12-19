-- Local only: two test tenants and a few records, for manual queries and the RLS smoke test.
-- Tenant IDs are fixed so tokens and tests can refer to them.
USE [$(NOVA_DB)];
GO
SET NOCOUNT ON;
GO
MERGE nova.tenants AS t
USING (VALUES
    (CAST('11111111-1111-4111-8111-111111111111' AS uniqueidentifier)),
    (CAST('22222222-2222-4222-8222-222222222222' AS uniqueidentifier))
) AS s (tenant_id)
ON t.tenant_id = s.tenant_id
WHEN NOT MATCHED THEN INSERT (tenant_id) VALUES (s.tenant_id);
GO

-- Insert as each tenant, so the RLS block predicate is exercised by the seed itself.
EXEC sp_set_session_context @key = N'tenant_id', @value = '11111111-1111-4111-8111-111111111111';
INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, rating, app_version, session_hour, received_hour)
SELECT '11111111-1111-4111-8111-111111111111', v.event_id, 2, 'b', 1, 170, 4, '0.1.0', '2026-11-24T13:00:00', '2026-11-24T13:00:00'
FROM (VALUES
    (CAST('a0000000-0000-4000-8000-000000000001' AS uniqueidentifier)),
    (CAST('a0000000-0000-4000-8000-000000000002' AS uniqueidentifier))
) AS v (event_id)
WHERE NOT EXISTS (SELECT 1 FROM nova.session_records r WHERE r.tenant_id = '11111111-1111-4111-8111-111111111111' AND r.event_id = v.event_id);
GO
EXEC sp_set_session_context @key = N'tenant_id', @value = '22222222-2222-4222-8222-222222222222';
INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, rating, app_version, session_hour, received_hour)
SELECT '22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001', 1, 't', 0, 45, NULL, '0.1.0', '2026-11-25T09:00:00', '2026-11-25T10:00:00'
WHERE NOT EXISTS (SELECT 1 FROM nova.session_records r WHERE r.tenant_id = '22222222-2222-4222-8222-222222222222' AND r.event_id = 'b0000000-0000-4000-8000-000000000001');
GO
