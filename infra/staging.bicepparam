using './main.bicep'

param env = 'staging'
param location = 'swedencentral'

// az ad signed-in-user show --query "{login:userPrincipalName, id:id}" -o table
param sqlAdminLogin = '713385@student.inholland.nl'
param sqlAdminObjectId = '7892df12-4dd4-4ccb-82d4-acd136056ac0'
param sqlAdminPrincipalType = 'User'

param useSqlFreeLimit = true

param budgetAmount = 20
param budgetEmails = [
  '713385@student.inholland.nl'
]
param budgetStartDate = '2026-12-01'
param allowedOrigins = [
  'https://sukharev-ukr.github.io'
]