// NOVA cloud POC - shared infrastructure (iteration 1, part 1)
// Everything that does not depend on how the API is hosted: storage + queues,
// monitoring, Key Vault, Azure SQL serverless and a budget.
// The compute part (Function App or Container App) is added in part 2,
// after the lecturer answers the container question.

targetScope = 'resourceGroup'

// ---------- Parameters ----------

@description('Environment name, used in names and tags.')
@allowed(['staging', 'prod'])
param env string

@description('Azure region. Sweden Central: West Europe is blocked by our subscription policy (ADR-0000).')
param location string = resourceGroup().location

@description('Short project prefix for resource names.')
@maxLength(8)
param prefix string = 'nova'

@description('E-mail of the Entra user or group that administers the SQL server.')
param sqlAdminLogin string

@description('Object ID of that user or group.')
param sqlAdminObjectId string

@allowed(['User', 'Group'])
param sqlAdminPrincipalType string = 'User'

@description('Optional: your public IP, to run SQL migrations from your laptop. Empty = no rule.')
param clientIp string = ''

@description('Use the Azure SQL free offer.')
param useSqlFreeLimit bool = true

@description('Monthly budget in euro for this resource group.')
param budgetAmount int = 20

@description('Addresses that receive the budget alerts.')
param budgetEmails array

@description('First day of the month the budget starts (yyyy-MM-01).')
param budgetStartDate string

@description('Web addresses allowed to call the API from a browser (CORS), e.g. the GitHub Pages site.')
param allowedOrigins array = []

// ---------- Names ----------

var suffix = take(uniqueString(resourceGroup().id), 6) // stable, unique per group
var tags = {
  project: 'nova'
  env: env
}

var storageName = toLower('st${prefix}${env}${suffix}') // max 24 chars, letters and digits
var keyVaultName = 'kv-${prefix}-${env}-${suffix}'
var logName = 'log-${prefix}-${env}'
var appInsightsName = 'appi-${prefix}-${env}'
var sqlServerName = 'sql-${prefix}-${env}-${suffix}'
var sqlDbName = 'sqldb-${prefix}'

// ---------- Storage account + queues ----------

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false // no account keys; the Function App uses its managed identity
  }
}

resource queueService 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource recordsQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = {
  parent: queueService
  name: 'records'
}

// Messages that failed 5 times end up here; an alert fires when it is not empty.
resource poisonQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = {
  parent: queueService
  name: 'records-poison'
}

// Container for the Function App deployment package (Flex Consumption, part 2).
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource deployContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'deployments'
}

// ---------- Monitoring ----------

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logName
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: {
      dailyQuotaGb: 1 // protects the budget during load tests
    }
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: appInsightsName
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
  }
}

// ---------- Key Vault (holds the JWT signing key) ----------

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true // access via Azure roles
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    // No purge protection in the POC, so teardown can purge the vault and reuse the name.
  }
}

// Token signing key (ADR-0012): EC P-256, the private key never leaves Key Vault
resource tokenKey 'Microsoft.KeyVault/vaults/keys@2023-07-01' = {
  parent: keyVault
  name: 'token-signing'
  properties: {
    kty: 'EC'
    curveName: 'P-256'
    keyOps: [
      'sign'
      'verify'
    ]
  }
}

// ---------- Azure SQL (serverless, Entra-only login, no passwords) ----------

resource sqlServer 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: sqlServerName
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: sqlAdminLogin
      sid: sqlAdminObjectId
      tenantId: subscription().tenantId
      principalType: sqlAdminPrincipalType
    }
  }
}

// 0.0.0.0 is Azure's special rule for "allow Azure services" (needed by the Function App).
resource allowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = {
  parent: sqlServer
  name: 'AllowAzureServices'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource allowClient 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = if (!empty(clientIp)) {
  parent: sqlServer
  name: 'AllowClientIp'
  properties: {
    startIpAddress: clientIp
    endIpAddress: clientIp
  }
}

resource sqlDb 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServer
  name: sqlDbName
  location: location
  tags: tags
  sku: {
    name: 'GP_S_Gen5_2' // General Purpose, serverless, max 2 vCores
    tier: 'GeneralPurpose'
  }
  properties: {
    autoPauseDelay: 60 // minutes idle before pausing (paused = no compute cost)
    minCapacity: json('0.5')
    maxSizeBytes: 34359738368 // 32 GB
    useFreeLimit: useSqlFreeLimit
    freeLimitExhaustionBehavior: useSqlFreeLimit ? 'AutoPause' : null
  }
}

// ---------- Budget ----------

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: 'budget-${prefix}-${env}'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: budgetStartDate
    }
    notifications: {
      actual50: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        contactEmails: budgetEmails
      }
      actual80: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        contactEmails: budgetEmails
      }
      actual100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        contactEmails: budgetEmails
      }
    }
  }
}

// ---------- API: Function App on Flex Consumption ----------

var functionAppName = 'func-${prefix}-${env}-${suffix}'
var planName = 'asp-${prefix}-${env}'

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: planName
  location: location
  tags: tags
  kind: 'functionapp'
  sku: {
    tier: 'FlexConsumption'
    name: 'FC1'
  }
  properties: {
    reserved: true // Linux
  }
}

resource functionApp 'Microsoft.Web/sites@2024-04-01' = {
  name: functionAppName
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: {
    type: 'SystemAssigned' // the app's own identity, used instead of passwords
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deployContainer.name}'
          authentication: {
            type: 'SystemAssignedIdentity'
          }
        }
      }
      scaleAndConcurrency: {
        maximumInstanceCount: 100 // upper limit for scaling out
        instanceMemoryMB: 2048
      }
      runtime: {
        name: 'node'
        version: '22'
      }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      cors: {
        allowedOrigins: allowedOrigins
      }
      appSettings: [
        // Functions' own storage, reached with the managed identity (no keys)
        { name: 'AzureWebJobsStorage__accountName', value: storage.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
        // Values our code reads
        { name: 'RECORDS_QUEUE_NAME', value: recordsQueue.name }
        { name: 'SQL_SERVER', value: sqlServer.properties.fullyQualifiedDomainName }
        { name: 'SQL_DATABASE', value: sqlDb.name }
        // Read from Key Vault at start-up; the secret itself never sits in the settings
        { name: 'TOKEN_KEY_ID', value: tokenKey.properties.keyUri } // ADR-0012: sign/verify with Key Vault
        { name: 'TOKEN_KEY_VAULT_URI', value: keyVault.properties.vaultUri }
      ]
    }
  }
}

// ---------- Permissions for the Function App's identity ----------

var roles = {
  storageBlobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  storageQueueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  keyVaultSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  keyVaultCryptoUser: '12338af0-0e69-4776-bea7-57ae8d297424'
}

// Deployment package + Functions' internal storage
resource funcBlobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, functionApp.id, roles.storageBlobDataOwner)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataOwner)
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// Ingest sends to the queue, Processor reads from it
resource funcQueueRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, functionApp.id, roles.storageQueueDataContributor)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageQueueDataContributor)
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// Sign (enrolment) and read the public key (verification) - ADR-0012
resource funcKeyVaultRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, functionApp.id, roles.keyVaultCryptoUser)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultCryptoUser)
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// You (the admin) may create and change secrets in the vault
resource adminKeyVaultRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, sqlAdminObjectId, roles.keyVaultSecretsOfficer)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
    principalId: sqlAdminObjectId
    principalType: sqlAdminPrincipalType
  }
}

// ---------- Outputs (used by part 2 and by scripts) ----------

output storageAccountName string = storage.name
output keyVaultName string = keyVault.name
output keyVaultUri string = keyVault.properties.vaultUri
output appInsightsConnectionString string = appInsights.properties.ConnectionString
output sqlServerFqdn string = sqlServer.properties.fullyQualifiedDomainName
output sqlDatabaseName string = sqlDb.name
output functionAppName string = functionApp.name
output apiBaseUrl string = 'https://${functionApp.properties.defaultHostName}'