// The function that hears from Microsoft 365 that a mail came, and puts a request to look on Service Bus. events.md beside this
// says what it does, costs and does not protect; the code is in infra/azure/functions/events/. TEST MONEY ONLY, made-up invoices.
// Needs mail.bicep (the queues' namespace and its queue mail-dead) and foundation.bicep (the server's identity, the logs).
//
// API versions, roles, limits and Microsoft's addresses: learn.microsoft.com, read 29 Dec 2026.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('SHA-256, in hex, of the word Microsoft puts in each notice (the server\'s AZURE_EVENTS_STATE), or of the old one and the new one while it is replaced. A digest of 32 random bytes is no secret.')
@minLength(1)
@maxLength(2)
param stateDigests array
@description('The queues\' namespace (mail.bicep).')
param busName string = 'purser-mail-${uniqueString(resourceGroup().id)}'
@description('The server\'s managed identity (foundation.bicep).')
param serverIdentity string = 'purser-server'
@description('The workspace the function\'s warnings go to (foundation.bicep).')
param logsName string = 'purser-logs'
@description('Who may reach the function: the addresses Microsoft sends Graph\'s notices from (learn.microsoft.com/microsoft-365/enterprise/additional-office365-ip-addresses-and-urls, row 23). Everybody else is refused before the code runs. Microsoft may change them.')
param from array = ['20.20.32.0/19', '20.190.128.0/18', '20.231.128.0/19', '40.126.0.0/18']
@description('Node\'s version. 26 is the newest Functions has for Linux, supported to 30 April 2029; 22 to 30 April 2027.')
@allowed(['22', '24', '26'])
param nodeVersion string = '26'
@description('Instances that are always there: 0 or 1, at about 5 US dollars a month. 0: it starts when a notice comes, and the first one may have to be sent again. 1: this one does not count for maximumInstanceCount below, so there can be two, and what the function takes and can cost at most is then for two (events.md).')
@minValue(0)
@maxValue(1)
param alwaysReady int = 0
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

var tail = uniqueString(resourceGroup().id)
var role = {
  ownBlobs: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b' // Storage Blob Data Owner: what the Functions host asks for its own account
  receive: '4f6d3b9b-027b-4f4c-9142-0e5a2a2247e0' // Azure Service Bus Data Receiver
  send: '69a216fc-b8fb-44d8-bc22-1f3c2cd27a39' // Azure Service Bus Data Sender
}

resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }
resource bus 'Microsoft.ServiceBus/namespaces@2026-01-01' existing = { name: busName }
resource logs 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = { name: logsName }

// ---- The queue. The function can put a message on it and take none off.

resource looks 'Microsoft.ServiceBus/namespaces/queues@2026-01-01' = {
  parent: bus
  name: 'mailbox-looks'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    // One message for all notices about a mailbox in the same half minute (cloud/node-host/azure/eventsMessage.ts).
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'
    // A look that waited a day is one the server's own round did long ago.
    defaultMessageTimeToLive: 'P1D'
    forwardDeadLetteredMessagesTo: 'mail-dead'
  }
}

// ---- The function: an identity, an account for its package and what the Functions host keeps, a plan and the app.

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-events'
  location: location
  tags: tags
}

// It holds the function's code and no company's data. On the internet, for Azure's sign-in only: a private address needs a
// private endpoint, since a subnet of this plan cannot have a service endpoint.
resource store 'Microsoft.Storage/storageAccounts@2025-06-01' = {
  name: 'purserfunc${tail}'
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    accessTier: 'Hot'
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowSharedKeyAccess: false
    allowBlobPublicAccess: false
    allowCrossTenantReplication: false
    publicNetworkAccess: 'Enabled'
  }
  resource service 'blobServices' = {
    name: 'default'
    resource package 'containers' = { name: 'package', properties: { publicAccess: 'None' } }
  }
}

resource plan 'Microsoft.Web/serverfarms@2025-03-01' = {
  name: 'purser-events'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { name: 'FC1', tier: 'FlexConsumption' }
  properties: { reserved: true }
}

resource app 'Microsoft.Web/sites@2025-03-01' = {
  name: 'purser-events-${tail}'
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
  dependsOn: [hostStore, functionSends]
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled' // to the addresses below only
    functionAppConfig: {
      runtime: { name: 'node', version: nodeVersion }
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${store.properties.primaryEndpoints.blob}${store::service::package.name}'
          authentication: { type: 'UserAssignedIdentity', userAssignedIdentityResourceId: identity.id }
        }
      }
      scaleAndConcurrency: {
        // One of the smallest, besides the one that is always there (alwaysReady). More would only cost more: a flood is held to it, and the round finds the mail anyway.
        maximumInstanceCount: 1
        instanceMemoryMB: 512
        triggers: { http: { perInstanceConcurrency: 16 } }
        alwaysReady: alwaysReady == 0 ? [] : [{ name: 'http', instanceCount: alwaysReady }]
      }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      remoteDebuggingEnabled: false
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        for (range, i) in from: { name: 'graph-${i}', priority: 100 + i, action: 'Allow', ipAddress: range }
      ]
      // Where the package is put, by whoever may: Azure's sign-in and a role on this app, no password (below).
      scmIpSecurityRestrictionsUseMain: false
      appSettings: [
        { name: 'AzureWebJobsStorage__accountName', value: store.name }
        { name: 'AzureWebJobsStorage__credential', value: 'managedidentity' }
        { name: 'AzureWebJobsStorage__clientId', value: identity.properties.clientId }
        { name: 'AzureWebJobsDisableHomepage', value: 'true' }
        // Bytes. A longer request is refused by the host before the code runs (receive.ts MAX_BODY).
        { name: 'FUNCTIONS_REQUEST_BODY_SIZE_LIMIT', value: '262144' }
        { name: 'AZURE_EVENTS_BUS', value: '${bus.name}.servicebus.windows.net' }
        { name: 'AZURE_EVENTS_IDENTITY', value: identity.properties.clientId }
        { name: 'AZURE_EVENTS_STATE_SHA256', value: join(stateDigests, ',') }
      ]
    }
  }
  resource noScmPassword 'basicPublishingCredentialsPolicies' = { name: 'scm', properties: { allow: false } }
  // One after the other: Azure refuses two changes to one app at once.
  resource noFtpPassword 'basicPublishingCredentialsPolicies' = {
    name: 'ftp'
    properties: { allow: false }
    dependsOn: [noScmPassword]
  }
}

resource appLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'what-the-function-says'
  scope: app
  properties: { workspaceId: logs.id, logs: [{ category: 'FunctionAppLogs', enabled: true }] }
}

// ---- Who may what.

resource hostStore 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(store.id, identity.id, role.ownBlobs)
  scope: store
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.ownBlobs)
  }
}

resource functionSends 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(looks.id, identity.id, role.send)
  scope: looks
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

resource serverReceives 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(looks.id, server.id, role.receive)
  scope: looks
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.receive)
  }
}

// To try one again later (REST has no other way). On mail-dead it may already (mail.bicep).
resource serverSends 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(looks.id, server.id, role.send)
  scope: looks
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

@description('The server\'s settings for this part, without AZURE_EVENTS_STATE: that is a secret of the vault.')
output settings array = [
  { name: 'AZURE_EVENTS_URL', value: 'https://${app.properties.defaultHostName}' }
  { name: 'AZURE_EVENTS_BUS', value: '${bus.name}.servicebus.windows.net' }
  { name: 'AZURE_EVENTS_IDENTITY', value: server.properties.clientId }
]
@description('Where the package goes (infra/azure/functions/events/build.ts).')
output functionApp string = app.name
