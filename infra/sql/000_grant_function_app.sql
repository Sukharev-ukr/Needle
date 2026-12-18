-- Run by hand as SQL admin (Entra) after every (re)deploy of the database.
-- Bicep cannot create database users, so this step is done in the portal Query editor.
-- Gives the Function App's managed identity read/write access to data, no schema changes.

CREATE USER [func-nova-staging-aed2ho] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [func-nova-staging-aed2ho];
ALTER ROLE db_datawriter ADD MEMBER [func-nova-staging-aed2ho];