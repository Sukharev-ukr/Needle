-- Azure only. Run by hand as SQL admin (Entra) AFTER 0001_shared_schema.sql,
-- and again after every rebuild of the database. Not picked up by migrate.sh
-- (that only runs files named NNNN_*.sql).
-- Gives the Function App's managed identity the least-privilege role from 0001.

IF USER_ID(N'func-nova-staging-aed2ho') IS NULL
    CREATE USER [func-nova-staging-aed2ho] FROM EXTERNAL PROVIDER;

-- Undo the broad roles given on 2026-12-18
IF IS_ROLEMEMBER(N'db_datareader', N'func-nova-staging-aed2ho') = 1
    ALTER ROLE db_datareader DROP MEMBER [func-nova-staging-aed2ho];
IF IS_ROLEMEMBER(N'db_datawriter', N'func-nova-staging-aed2ho') = 1
    ALTER ROLE db_datawriter DROP MEMBER [func-nova-staging-aed2ho];

-- Processor: insert records only
ALTER ROLE nova_writer ADD MEMBER [func-nova-staging-aed2ho];