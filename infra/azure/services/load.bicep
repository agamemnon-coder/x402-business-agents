// Azure Load Testing, for one load that the owner starts by hand (infra/azure/owner.sh load): made-up invoices by the hundred at this sandbox while
// its server is started again. load.md beside this says what it shows, what it costs and what it cannot do. TEST MONEY ONLY.
// Here is only the place it runs from, and an identity that may read one secret: the key of a made-up company. What is sent is load/invoices.py, and it is
// handed over by the owner's command each time. Nothing here sends anything by itself.
//
// API version, what a secret needs: learn.microsoft.com, read 31 Dec 2026.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('The vault that holds the key of the made-up company load-test, put there by owner.sh (load.md).')
param vaultName string
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

var role = {
  readSecrets: '4633458b-17de-408a-b874-0445c86b69e6' // Key Vault Secrets User
}

resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = {
  name: vaultName
  resource key 'secrets' existing = { name: 'load-test-key' }
}

resource sender 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-load'
  location: location
  tags: tags
}

// This one secret: not the vault, where the server's own keys lie.
resource senderReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault::key.id, sender.id, role.readSecrets)
  scope: vault::key
  properties: {
    principalId: sender.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readSecrets)
  }
}

resource place 'Microsoft.LoadTestService/loadTests@2022-12-01' = {
  name: 'purser-load'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${sender.id}': {} } }
  properties: {
    description: 'Made-up invoices at Purser\'s own sandbox while its server is started again. Started by hand only: bash owner.sh load'
  }
}
