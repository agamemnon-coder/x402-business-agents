// The fraud lab's records and who may do what with them (cloud/node-host/azure/fraudLab.ts; infra/azure/services/fraudLab.md):
// one container in the storage account that is there already, an identity for the nightly job, four rights, and the job itself
// (fraudLab-job.bicep). It makes no service that costs a fixed sum.
//
// The server may read the records and nothing else, so it cannot improve its own figures. The job may write them, and the
// container's rule lets nobody change or delete a file for as long as `keepDays` says, the job included.
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}
@description('The storage account of the lease and the backups (foundation.bicep). It answers the apps\' own subnet and nobody else.')
param blobsAccount string
@description('The registry the setup image is in.')
param registryName string
@description('The vault that holds the lab\'s API key, put there by hand (fraudLab.md).')
param vaultName string
@description('The name of that secret.')
param secretName string = 'fraud-lab-key'
@description('The server\'s managed identity: its name.')
param serverIdentity string
@description('How long a night\'s record cannot be changed or deleted, in days. The rule is not locked: the owner of the subscription can shorten it or take it away, and Azure keeps no list of that here.')
@minValue(31)
@maxValue(3650)
param keepDays int = 365
@description('The setup image, by its digest: the lab\'s program is in it.')
param image string
@description('The environment of the server and the jobs.')
param environmentName string
@description('The address Azure gave the server\'s app, without https: what the lab attacks.')
param host string
@description('The short name of the company made for the lab alone.')
@minLength(2)
param company string
@description('How many invoices a night, an even number.')
@minValue(18)
@maxValue(60)
param invoices int = 20
@description('The most that a night may cost in AI, in US cents. 0: it sends nothing while an AI reads in the sandbox.')
@minValue(0)
@maxValue(500)
param costCents int = 0
@description('Whether the second check of an invoice\'s text (shield.bicep) is on in the sandbox.')
param shield bool = false

// Built-in roles (learn.microsoft.com/azure/role-based-access-control/built-in-roles, read 30 Dec 2026).
var role = {
  readBlobs: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1' // Storage Blob Data Reader
  writeBlobs: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe' // Storage Blob Data Contributor: the least that writes
  readSecrets: '4633458b-17de-408a-b874-0445c86b69e6' // Key Vault Secrets User
  pullImages: '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull
}

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = {
  name: blobsAccount
  resource service 'blobServices' existing = { name: 'default' }
}
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: registryName }
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = {
  name: vaultName
  resource key 'secrets' existing = { name: secretName }
}
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }

resource nights 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-06-01' = {
  parent: blobs::service
  name: 'fraud-lab'
  properties: { publicAccess: 'None' }

  // Written once, and then only read.
  resource once 'immutabilityPolicies' = {
    name: 'default'
    properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: false }
  }
}

// The job's own: it is a customer of the sandbox and no part of the server.
resource attacker 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-fraud-lab'
  location: location
  tags: tags
}

resource serverReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(nights.id, server.id, role.readBlobs)
  scope: nights
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}
resource jobWrites 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(nights.id, attacker.id, role.writeBlobs)
  scope: nights
  properties: {
    principalId: attacker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
  }
}
// This one secret: not the vault, where the server's own keys lie.
resource jobReadsItsKey 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault::key.id, attacker.id, role.readSecrets)
  scope: vault::key
  properties: {
    principalId: attacker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readSecrets)
  }
}
resource jobPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, attacker.id, role.pullImages)
  scope: registry
  properties: {
    principalId: attacker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}

var records = '${blobs.properties.primaryEndpoints.blob}${nights.name}'

// Every night. Nothing starts it in between but a person.
resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: environmentName }
module job 'fraudLab-job.bicep' = {
  name: 'part-fraudlab-job'
  // It takes its image and its key with the two rights before it can be made.
  dependsOn: [jobPulls, jobReadsItsKey]
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    host: host
    company: company
    invoices: invoices
    costCents: costCents
    shield: shield
    records: records
    attackerId: attacker.id
    attackerClientId: attacker.properties.clientId
    keyUrl: vault::key.properties.secretUriWithVersion
  }
}

@description('The server\'s two settings: it shows the page, and only reads.')
output settings array = [
  { name: 'AZURE_FRAUDLAB_RECORDS', value: records }
  { name: 'AZURE_FRAUDLAB_IDENTITY', value: server.properties.clientId }
]
