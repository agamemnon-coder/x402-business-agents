// Invoices by mail: the drop, the scan of what lies in it, and the queues. cloud/node-host/azure/mail.ts uses them; mail.md
// beside this says what it does, costs and does not protect. TEST MONEY ONLY, made-up invoices. Nothing here receives mail.
//
// API versions, roles and limits: learn.microsoft.com, read 29 Dec 2026.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('The name of the server\'s managed identity (foundation.bicep: purser-server).')
param serverIdentity string = 'purser-server'
@description('The subnet the server runs in (foundation.bicep: the network\'s "apps"), with the service endpoint for Microsoft.Storage. The drop answers it and nobody else.')
param appsSubnetId string
@description('Identities that may put mail in the drop, by object id. They cannot read or delete it. Empty: nobody can.')
param droppers array = []
@description('Public addresses the drop also answers, for a person who puts a made-up mail there by hand. Empty: none.')
param dropFrom array = []
@description('Object id of the service principal Defender for Storage publishes its results with. Empty: no result arrives, and so no mail is ever taken. mail.md says how to find it.')
param scannerPrincipal string = ''
@description('GB a month that are scanned; beyond it nothing is scanned, and so nothing is taken. Microsoft may go 20 GB over.')
@minValue(1)
param scanGBPerMonth int = 10
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

var tail = uniqueString(resourceGroup().id)
var role = {
  scanAndTake: '1e7ca9b1-60d1-4db8-a914-f2ca1ff27c40' // Defender for Storage Data Scanner: reads, tags and deletes blobs, writes none
  writeBlobs: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe' // Storage Blob Data Contributor
  receive: '4f6d3b9b-027b-4f4c-9142-0e5a2a2247e0' // Azure Service Bus Data Receiver
  send: '69a216fc-b8fb-44d8-bc22-1f3c2cd27a39' // Azure Service Bus Data Sender
  publish: 'd5a91429-5739-47e2-a06b-3470a27159e7' // EventGrid Data Sender
}

resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }

// ---- The drop: an account of its own, so its identities reach no other file and what is scanned is paid for here alone.

resource drop 'Microsoft.Storage/storageAccounts@2025-06-01' = {
  name: 'pursermail${tail}'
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
    publicNetworkAccess: 'Enabled' // to what is named below only
    networkAcls: {
      bypass: 'None'
      defaultAction: 'Deny'
      ipRules: [for address in dropFrom: { value: address, action: 'Allow' }]
      virtualNetworkRules: [{ id: appsSubnetId }]
      // Defender adds its scanner here itself. It is named so that applying this again does not take it away.
      resourceAccessRules: [
        {
          tenantId: tenant().tenantId
          resourceId: subscriptionResourceId('Microsoft.Security/datascanners', 'StorageDataScanner')
        }
      ]
    }
  }
  resource service 'blobServices' = {
    name: 'default'
    properties: {
      // No older versions and no bin: a mail that was taken is gone from here, and Purser has the one encrypted copy.
      isVersioningEnabled: false
      deleteRetentionPolicy: { enabled: false }
      containerDeleteRetentionPolicy: { enabled: true, days: 7 }
    }
    resource mail 'containers' = { name: 'mail-drop', properties: { publicAccess: 'None' } }
  }
  resource ends 'managementPolicies' = {
    name: 'default'
    properties: {
      policy: {
        rules: [
          {
            name: 'what-nobody-took'
            type: 'Lifecycle'
            definition: {
              filters: { blobTypes: ['blockBlob'], prefixMatch: ['mail-drop/'] }
              actions: { baseBlob: { delete: { daysAfterModificationGreaterThan: 14 } } }
            }
          }
        ]
      }
    }
    dependsOn: [service]
  }
}

// ---- The queues. The Standard tier has duplicate detection and no private address: only Premium has one, at many times the price.

resource bus 'Microsoft.ServiceBus/namespaces@2026-01-01' = {
  name: 'purser-mail-${tail}'
  location: location
  tags: tags
  sku: { name: 'Standard', tier: 'Standard' }
  properties: {
    disableLocalAuth: true
    minimumTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
  }
}

resource dead 'Microsoft.ServiceBus/namespaces/queues@2026-01-01' = {
  parent: bus
  name: 'mail-dead'
  properties: {
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'
    defaultMessageTimeToLive: 'P14D'
  }
}

var work = {
  // A process that died gives its message back within a minute; a longer job renews (mailConsumer.ts LOCK_MS).
  lockDuration: 'PT1M'
  // One more than the server lets a message be tried, so its own words are on the dead queue where it could still say them.
  maxDeliveryCount: 10
  requiresDuplicateDetection: true
  // Below an hour: the daily job puts mail that waited an hour on the queue again, under the same id.
  duplicateDetectionHistoryTimeWindow: 'PT10M'
  forwardDeadLetteredMessagesTo: dead.name
}

resource scans 'Microsoft.ServiceBus/namespaces/queues@2026-01-01' = {
  parent: bus
  name: 'mail-scans'
  properties: work
}

resource inbox 'Microsoft.ServiceBus/namespaces/queues@2026-01-01' = {
  parent: bus
  name: 'mail-inbox'
  properties: work
}

// ---- Defender's results, from Defender to the queue. A topic without a public address gets none (Microsoft's own limit).

resource results 'Microsoft.EventGrid/topics@2025-02-15' = {
  name: 'purser-mail-scans-${tail}'
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: {
    inputSchema: 'EventGridSchema'
    disableLocalAuth: true
    minimumTlsVersionAllowed: '1.2'
    publicNetworkAccess: 'Enabled'
  }
}

resource toQueue 'Microsoft.EventGrid/topics/eventSubscriptions@2025-02-15' = {
  parent: results
  name: 'to-the-queue'
  dependsOn: [resultsSend]
  properties: {
    eventDeliverySchema: 'EventGridSchema'
    filter: { includedEventTypes: ['Microsoft.Security.MalwareScanningResult'] }
    retryPolicy: { eventTimeToLiveInMinutes: 1440, maxDeliveryAttempts: 30 }
    deliveryWithResourceIdentity: {
      identity: { type: 'SystemAssigned' }
      destination: { endpointType: 'ServiceBusQueue', properties: { resourceId: scans.id } }
    }
  }
}

resource scanner 'Microsoft.Security/defenderForStorageSettings@2026-09-01' = {
  name: 'current'
  scope: drop
  // After everything else on that storage account: Azure refuses two changes to one at once. And its results need somewhere to go.
  dependsOn: [drop::service, drop::ends, toQueue]
  properties: {
    isEnabled: true
    overrideSubscriptionLevelSettings: true
    malwareScanning: {
      onUpload: { isEnabled: true, capGBPerMonth: scanGBPerMonth }
      scanResultsEventGridTopicResourceId: results.id
    }
    sensitiveDataDiscovery: { isEnabled: false }
  }
}

// ---- Who may what.

// The server lists the drop, reads tags, deletes, and reads a mail only where Defender's tag says that no threat was found:
// Azure refuses it the rest. It may write no tag. (Microsoft's own pages spell the tag in two ways; either counts.)
var data = 'Microsoft.Storage/storageAccounts/blobServices/containers/blobs'
var nobody = '@Resource[Microsoft.Storage/storageAccounts/blobServices/containers:name] StringEquals \'no-container-has-this-name\''
var clean = join(
  map(
    ['Malware scanning scan result', 'Malware Scanning scan result'],
    key => '@Resource[${data}/tags:${key}<$key_case_sensitive$>] StringEqualsIgnoreCase \'No threats found\''
  ),
  ' OR '
)

resource serverTakesMail 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(drop::service::mail.id, server.id, role.scanAndTake)
  scope: drop::service::mail
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.scanAndTake)
    conditionVersion: '2.0'
    condition: '((!(ActionMatches{\'${data}/read\'} AND NOT SubOperationMatches{\'Blob.List\'})) OR (${clean})) AND ((!(ActionMatches{\'${data}/tags/write\'})) OR (${nobody}))'
  }
}

resource dropperWrites 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for who in droppers: {
    name: guid(drop::service::mail.id, who, role.writeBlobs)
    scope: drop::service::mail
    properties: {
      principalId: who
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
      conditionVersion: '2.0'
      condition: '((!(ActionMatches{\'${data}/read\'}) AND !(ActionMatches{\'${data}/delete\'})) OR (${nobody}))'
    }
  }
]

resource serverReceivesScans 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(scans.id, server.id, role.receive)
  scope: scans
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.receive)
  }
}

resource serverReceivesInbox 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(inbox.id, server.id, role.receive)
  scope: inbox
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.receive)
  }
}

// It sends to each of the three: a mail to file, a message to try again later (REST has no other way), one that is given up.
resource serverSendsScans 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(scans.id, server.id, role.send)
  scope: scans
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

resource serverSendsInbox 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(inbox.id, server.id, role.send)
  scope: inbox
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

resource serverSendsDead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(dead.id, server.id, role.send)
  scope: dead
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

resource resultsSend 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(scans.id, results.id, role.send)
  scope: scans
  properties: {
    principalId: results.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.send)
  }
}

resource scannerPublishes 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(scannerPrincipal)) {
  name: guid(results.id, scannerPrincipal, role.publish)
  scope: results
  properties: {
    principalId: scannerPrincipal
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.publish)
  }
}

@description('The server\'s settings for this part, without AZURE_MAIL_DOMAIN: which domain it takes mail for is the owner\'s to say.')
output settings array = [
  { name: 'AZURE_MAIL_CONTAINER', value: '${drop.properties.primaryEndpoints.blob}${drop::service::mail.name}' }
  { name: 'AZURE_MAIL_BUS', value: '${bus.name}.servicebus.windows.net' }
  { name: 'AZURE_MAIL_IDENTITY', value: server.properties.clientId }
]
@description('The drop\'s account, for whoever puts mail there.')
output account string = drop.name
