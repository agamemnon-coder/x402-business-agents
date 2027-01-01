// The backups of the part `backup`, once more in a Backup vault of Azure: in storage that is Microsoft's, in two regions of Sweden, and for 14 days beyond the
// reach of anybody who can manage this sandbox. The vault itself is the foundation's (../foundation.bicep outsideCopy): the fence of the storage account names
// it, so it is there first. Here are its plan and what it copies. infra/azure/services/defence.md says what it protects, costs and how a person gets it back.
//
// Microsoft's pages on vaulted backup of blobs, read 1 Jan 2027: support matrix (27 Oct 2026), configure (23 Oct 2026), troubleshoot (19 Aug 2026).
@description('The storage account of the backups, and the vault (foundation.bicep).')
param blobsAccount string
param vaultName string
param location string = resourceGroup().location

// How long a copy stays. No setting: the page Your data tells every company "up to 65 days" (src/azure/elsewhere.ts COPIED_APART_DAYS).
var keepDays = 14
var backsUp = 'e5e2a7ff-d759-4cd2-bb51-3152d37e2eb1' // Storage Account Backup Contributor

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = { name: blobsAccount }
resource vault 'Microsoft.DataProtection/backupVaults@2025-07-01' existing = { name: vaultName }

resource vaultReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(blobs.id, vault.id, backsUp)
  scope: blobs
  properties: {
    principalId: vault.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', backsUp)
  }
}

resource plan 'Microsoft.DataProtection/backupVaults/backupPolicies@2025-07-01' = {
  parent: vault
  name: 'every-night'
  properties: {
    objectType: 'BackupPolicy'
    datasourceTypes: ['Microsoft.Storage/storageAccounts/blobServices']
    policyRules: [
      {
        objectType: 'AzureBackupRule'
        name: 'every-night'
        backupParameters: { objectType: 'AzureBackupParams', backupType: 'Discrete' }
        dataStore: { objectType: 'DataStoreInfoBase', dataStoreType: 'VaultStore' }
        trigger: {
          objectType: 'ScheduleBasedTriggerContext'
          // After the server's own backup of 02:37 UTC (cloud/node-host/azure/backup.ts).
          schedule: { repeatingTimeIntervals: ['R/2027-01-01T04:37:00+00:00/P1D'], timeZone: 'UTC' }
          taggingCriteria: [{ isDefault: true, taggingPriority: 99, tagInfo: { tagName: 'Default' } }]
        }
      }
      {
        objectType: 'AzureRetentionRule'
        name: 'Default'
        isDefault: true
        lifecycles: [
          {
            sourceDataStore: { objectType: 'DataStoreInfoBase', dataStoreType: 'VaultStore' }
            deleteAfter: { objectType: 'AbsoluteDeleteOption', duration: 'P${keepDays}D' }
            targetDataStoreCopySettings: []
          }
        ]
      }
    ]
  }
}

resource copied 'Microsoft.DataProtection/backupVaults/backupInstances@2025-07-01' = {
  parent: vault
  name: 'the-backups'
  dependsOn: [vaultReads]
  properties: {
    objectType: 'BackupInstance'
    friendlyName: 'The nightly backups of the ledgers'
    dataSourceInfo: {
      objectType: 'Datasource'
      datasourceType: 'Microsoft.Storage/storageAccounts/blobServices'
      resourceID: blobs.id
      resourceName: blobs.name
      resourceType: 'Microsoft.Storage/storageAccounts'
      resourceUri: blobs.id
      resourceLocation: location
    }
    policyInfo: {
      policyId: plan.id
      policyParameters: {
        // The backups alone: not the lease, which changes all day, and not the log's copy.
        // Bicep's own list of names here leaves out the one that Microsoft's page for blobs gives.
        #disable-next-line BCP036
        backupDatasourceParametersList: [{ objectType: 'BlobBackupDatasourceParameters', containersList: ['backups'] }]
      }
    }
  }
}
