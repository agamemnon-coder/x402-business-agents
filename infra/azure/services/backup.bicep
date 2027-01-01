// The nightly backup and its weekly drill (cloud/node-host/azure/backup.ts, backupDrill.ts; infra/azure/services/backup.md): a rule
// on the container for the backups that is there already (foundation.bicep), one more container for the drills' records, an identity
// for the drill, five rights, and its job (backup-job.bicep). It makes no service that costs a fixed sum.
//
// The server writes the backups and reads what the drills wrote. The drill reads the backups and writes its records. Neither can
// change or delete a file for as long as `keepDays` says, nor can anybody else.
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
@description('The server\'s managed identity: its name.')
param serverIdentity string
@description('How long a backup and a drill\'s record cannot be changed or deleted, in days. The rule is not locked: the owner of the subscription can shorten it or take it away.')
@minValue(14)
@maxValue(28)
param keepDays int = 14
// After how many days Azure itself deletes a backup; it can be brought back for 14 more (foundation.bicep). Longer than keepDays: before
// that it could not. No setting: the page Your data tells every company "up to 50 days", and 65 with the copy of `defence` (src/azure/elsewhere.ts).
var goneAfterDays = 35
@description('The setup image, by its digest: the drill\'s program is in it.')
param image string
@description('The environment of the server and the jobs.')
param environmentName string

// Built-in roles (learn.microsoft.com/azure/role-based-access-control/built-in-roles, read 30 Dec 2026).
var role = {
  readBlobs: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1' // Storage Blob Data Reader
  writeBlobs: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe' // Storage Blob Data Contributor: the least that writes
  pullImages: '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull
}

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = {
  name: blobsAccount
  resource service 'blobServices' existing = {
    name: 'default'
    resource backups 'containers' existing = { name: 'backups' }
  }
}
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: registryName }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }

// Written once, and then only read.
resource backupsOnce 'Microsoft.Storage/storageAccounts/blobServices/containers/immutabilityPolicies@2025-06-01' = {
  parent: blobs::service::backups
  name: 'default'
  properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: false }
}

resource drills 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-06-01' = {
  parent: blobs::service
  name: 'backup-drills'
  properties: { publicAccess: 'None' }

  resource once 'immutabilityPolicies' = {
    name: 'default'
    properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: false }
  }
}

// An account has one list of such rules, and this is it. The account keeps older versions, so what is deleted is one first.
resource ends 'Microsoft.Storage/storageAccounts/managementPolicies@2025-06-01' = {
  parent: blobs
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'old-backups'
          type: 'Lifecycle'
          definition: {
            filters: { blobTypes: ['blockBlob'], prefixMatch: ['${blobs::service::backups.name}/'] }
            actions: {
              baseBlob: { delete: { daysAfterCreationGreaterThan: goneAfterDays } }
              version: { delete: { daysAfterCreationGreaterThan: goneAfterDays } }
            }
          }
        }
      ]
    }
  }
}

// The drill's own: it is no part of the server, and has no share, no key of the vault and no bank.
resource driller 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-backup-drill'
  location: location
  tags: tags
}

resource serverWrites 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(blobs::service::backups.id, server.id, role.writeBlobs)
  scope: blobs::service::backups
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
  }
}
resource serverReadsDrills 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(drills.id, server.id, role.readBlobs)
  scope: drills
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}
resource drillReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(blobs::service::backups.id, driller.id, role.readBlobs)
  scope: blobs::service::backups
  properties: {
    principalId: driller.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}
resource drillWrites 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(drills.id, driller.id, role.writeBlobs)
  scope: drills
  properties: {
    principalId: driller.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
  }
}
resource drillPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, driller.id, role.pullImages)
  scope: registry
  properties: {
    principalId: driller.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}

var sets = '${blobs.properties.primaryEndpoints.blob}${blobs::service::backups.name}'
var records = '${blobs.properties.primaryEndpoints.blob}${drills.name}'

resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: environmentName }
module job 'backup-job.bicep' = {
  name: 'part-backup-job'
  // It takes its image with that right before it can be made.
  dependsOn: [drillPulls]
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    sets: sets
    records: records
    drillerId: driller.id
    drillerClientId: driller.properties.clientId
  }
}

@description('The server\'s three settings: where it writes the backups, and where it reads what the drills came to.')
output settings array = [
  { name: 'AZURE_BACKUP_SETS', value: sets }
  { name: 'AZURE_BACKUP_DRILLS', value: records }
  { name: 'AZURE_BACKUP_IDENTITY', value: server.properties.clientId }
]
