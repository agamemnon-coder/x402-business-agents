// The copy of the audit logs as files that only grow (cloud/node-host/azure/auditCopyBlobs.ts): two containers in the storage account
// that is there already, a rule on both against changes, who may do what, and the job of auditCopy-job.bicep. It makes no service
// that costs a fixed sum. One of the two places of auditCopy.bicep. TEST MONEY ONLY.
//
// Under the rule a file can be made and added to, and nothing in it can be changed or deleted, by nobody. Besides, the server's
// identity may read and add in the one container and only read in the other, and the job's the other way round.
//
// learn.microsoft.com/azure/storage/blobs/immutable-container-level-worm-policies, read 30 Dec 2026: with allowProtectedAppendWrites
// "only new blocks can be added; any existing blocks can't be modified or deleted", and the days count from the last addition.
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}
@description('The storage account of the lease and the backups (foundation.bicep). It answers the apps\' own subnet and nobody else.')
param blobsAccount string
@description('The registry the job\'s image is in.')
param registryName string
@description('The server\'s managed identity: its name.')
param serverIdentity string
@description('The setup image, by its digest: the job\'s program is in it.')
param image string
@description('The environment of the server and the jobs.')
param environmentName string
@description('For how many days after its last addition a file cannot be deleted. The rule is not locked: whoever manages the storage account can shorten it or take it away. Seven years, as long as a company in the Netherlands keeps its books.')
@minValue(365)
@maxValue(146000)
param keepDays int = 2557
@description('The role that reads and adds, and nothing else: no built-in one does. infra/azure/owner.sh makes it under this number ("ready"), since the deployment may give roles and not make one.')
param addsRole string = 'fd3e5824-fefb-4774-8724-fafb55163baf'

var role = {
  adds: addsRole
  readBlobs: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1' // Storage Blob Data Reader
  pullImages: '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull
}

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = {
  name: blobsAccount
  resource service 'blobServices' existing = { name: 'default' }
}
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: registryName }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }
resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: environmentName }

// ---- The rows, and what a person accepted after a restore. The program knows the second one's name by the first.

resource rows 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-06-01' = {
  parent: blobs::service
  name: 'audit-copy'
  properties: { publicAccess: 'None' }

  resource onlyGrows 'immutabilityPolicies' = {
    name: 'default'
    properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: true }
  }
}

resource accepted 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-06-01' = {
  parent: blobs::service
  name: 'audit-copy-accepted'
  properties: { publicAccess: 'None' }

  resource onlyGrows 'immutabilityPolicies' = {
    name: 'default'
    properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: true }
  }
}

// ---- Who may do what. The job's identity is its own, and nothing else has it.

resource owner 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-copy-owner'
  location: location
  tags: tags
}

// Each right is given once the rule is there: a file that was made before it would be under it too, but nothing has to be made then.
resource serverAdds 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(rows.id, server.id, role.adds)
  scope: rows
  dependsOn: [rows::onlyGrows]
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.adds)
  }
}
resource serverReadsAccepted 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(accepted.id, server.id, role.readBlobs)
  scope: accepted
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}
resource ownerAccepts 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(accepted.id, owner.id, role.adds)
  scope: accepted
  dependsOn: [accepted::onlyGrows]
  properties: {
    principalId: owner.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.adds)
  }
}
resource ownerReadsRows 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(rows.id, owner.id, role.readBlobs)
  scope: rows
  properties: {
    principalId: owner.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}
resource ownerPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, owner.id, role.pullImages)
  scope: registry
  properties: {
    principalId: owner.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}

var address = '${blobs.properties.primaryEndpoints.blob}${rows.name}'

// Sees that all of this holds, and lets a company go on after a restore. deploy.sh starts it with every new version, before the new server.
module job 'auditCopy-job.bicep' = {
  name: 'part-audit-copy-job'
  // It takes its image with that right, and looks at both containers.
  dependsOn: [ownerPulls, ownerAccepts, ownerReadsRows, serverAdds, serverReadsAccepted]
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    ownerId: owner.id
    env: [
      { name: 'AZURE_AUDIT_COPY_BLOBS', value: address }
      { name: 'AZURE_AUDIT_COPY_OWNER_IDENTITY', value: owner.properties.clientId }
    ]
  }
}

@description('The server\'s two settings. None is a secret.')
output settings array = [
  { name: 'AZURE_AUDIT_COPY_BLOBS', value: address }
  { name: 'AZURE_AUDIT_COPY_IDENTITY', value: server.properties.clientId }
]
