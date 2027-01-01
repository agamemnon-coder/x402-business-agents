// What the deployment itself may make of `defence`: what Microsoft's security services find, brought back into Purser's own watch. The
// services are switched on by the owner of the subscription and by nobody else (../defence/owner.bicep, `bash owner.sh defence`): so
// whoever gets hold of the deployment cannot switch them off. infra/azure/services/defence.md says what each does, costs and does not see.
//
//   the look       a job each morning that asks Defender for Cloud, Azure Policy and Microsoft Sentinel what is open, and writes it down
//   three rules    of Microsoft Sentinel, beside the seven of `sentinel`: Defender raised an alert; somebody did in Azure's management what
//                  is seldom done; somebody put an image in the registry who never did. Each is an incident with a mail (sentinel.bicep)
//   the registry   who signed in there and what was put there goes into the workspace: it is on the internet
//   a copy apart   of the backups, where `backup` is on (defence-outside.bicep)
//
// It tells and stops nothing. TEST MONEY ONLY.
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}
@description('The storage account of the lease and the backups (foundation.bicep).')
param blobsAccount string
param registryName string
@description('The Log Analytics workspace (foundation.bicep: purser-logs), with Microsoft Sentinel on it (sentinel.bicep).')
param workspaceName string = 'purser-logs'
@description('The server\'s managed identity: its name. It reads what the looks wrote down, and nothing of Azure\'s management.')
param serverIdentity string
@description('The setup image, by its digest: the look\'s program is in it.')
param image string
param environmentName string
@description('Whether the backups are copied once more into that vault, where there are backups. deploy.sh tells the foundation the same.')
param outside bool = true
param backups bool
@description('The Backup vault of the foundation (foundation.bicep outsideCopy).')
param outsideVault string
@description('The server\'s own address, https and without a path: an incident links to the page in Purser.')
param site string

var role = {
  readBlobs: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1' // Storage Blob Data Reader
  writeBlobs: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe' // Storage Blob Data Contributor: the least that writes
  pullImages: '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull
  readFindings: '6e0c1b52-3f0e-4b57-9a86-5d1c7f2b9a04' // Purser reads findings: made by the owner (../defence/owner.bicep), and deploy.sh looks for it first
}

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = {
  name: blobsAccount
  resource service 'blobServices' existing = { name: 'default' }
}
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: registryName }
resource workspace 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = { name: workspaceName }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }
resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: environmentName }
// Who copies the backups: the one that may tell a store to copy itself.
resource vault 'Microsoft.DataProtection/backupVaults@2025-07-01' existing = if (outside && backups) { name: outsideVault }

// ---- The look.

resource looks 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-06-01' = {
  parent: blobs::service
  name: 'defence'
  properties: { publicAccess: 'None' }
}

resource looker 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-defence'
  location: location
  tags: tags
}

// On this one group: what Microsoft finds in the rest of the subscription it does not see.
resource lookerReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, looker.id, role.readFindings)
  properties: {
    principalId: looker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readFindings)
  }
}
resource lookerWrites 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(looks.id, looker.id, role.writeBlobs)
  scope: looks
  properties: {
    principalId: looker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
  }
}
resource lookerPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, looker.id, role.pullImages)
  scope: registry
  properties: {
    principalId: looker.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}
resource serverReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(looks.id, server.id, role.readBlobs)
  scope: looks
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readBlobs)
  }
}

var records = '${blobs.properties.primaryEndpoints.blob}${looks.name}'

module job 'defence-job.bicep' = {
  name: 'part-defence-job'
  // It takes its image with that right before it can be made.
  dependsOn: [lookerPulls]
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    records: records
    workspaceName: workspaceName
    lookerId: looker.id
    lookerClientId: looker.properties.clientId
  }
}

// ---- The registry says who came in and what was put there.

resource registryLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'who-put-which-image'
  scope: registry
  properties: {
    workspaceId: workspace.id
    logs: [
      { category: 'ContainerRegistryLoginEvents', enabled: true }
      { category: 'ContainerRegistryRepositoryEvents', enabled: true }
    ]
  }
}

// ---- Three more rules for Microsoft Sentinel. The mail for a new incident is that part's: it takes every one whose name begins with "Purser: ".

var asked = {
  alert: loadTextContent('defence/alert.kql')
  management: replace(
    replace(loadTextContent('defence/management.kql'), '@@deployment@@', deployer().objectId),
    '@@copies@@',
    outside && backups ? vault!.identity.principalId : 'nobody'
  )
  image: loadTextContent('defence/image.kql')
}

resource rule 'Microsoft.SecurityInsights/alertRules@2025-09-01' = [
  for r in items(loadJsonContent('defence/rules.json')): {
    scope: workspace
    name: guid(workspace.id, 'purser-defence', r.key)
    kind: 'Scheduled'
    properties: {
      displayName: 'Purser: ${r.value.title}'
      description: 'It tells and stops nothing. What it looks for, and what it does not see: infra/azure/services/defence.md in Purser\'s repository.'
      enabled: true
      severity: r.value.severity
      tactics: r.value.tactics
      techniques: r.value.techniques
      query: '${trim(asked[r.key])}\n| extend Page = \'${site}/#/platform\''
      queryFrequency: r.value.every
      queryPeriod: r.value.back
      triggerOperator: 'GreaterThan'
      triggerThreshold: 0
      suppressionEnabled: false
      suppressionDuration: 'PT5H'
      // Each row of the answer is one thing that happened.
      eventGroupingSettings: { aggregationKind: 'AlertPerResult' }
      entityMappings: [
        { entityType: 'Account', fieldMappings: [{ identifier: 'Name', columnName: 'Who' }] }
        { entityType: 'IP', fieldMappings: [{ identifier: 'Address', columnName: 'Address' }] }
        { entityType: 'URL', fieldMappings: [{ identifier: 'Url', columnName: 'Page' }] }
      ]
      customDetails: { What: 'What' }
      alertDetailsOverride: { alertDescriptionFormat: '{{nl}}\n\n{{en}}' }
      // What goes on is one incident for a day, not one each time it is looked at.
      incidentConfiguration: {
        createIncident: true
        groupingConfiguration: {
          enabled: true
          reopenClosedIncident: false
          lookbackDuration: 'P1D'
          matchingMethod: 'Selected'
          groupByEntities: ['Account', 'IP']
          groupByAlertDetails: []
          groupByCustomDetails: ['What']
        }
      }
    }
  }
]

// ---- The copy apart.

module apart 'defence-outside.bicep' = if (outside && backups) {
  name: 'part-defence-outside'
  params: { location: location, blobsAccount: blobsAccount, vaultName: outsideVault }
}

@description('The server\'s two settings: where it reads what the looks wrote down.')
output settings array = [
  { name: 'AZURE_DEFENCE_RECORDS', value: records }
  { name: 'AZURE_DEFENCE_IDENTITY', value: server.properties.clientId }
]
