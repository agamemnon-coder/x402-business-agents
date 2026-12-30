// The database that keeps the second copy of each company's audit log (cloud/node-host/azure/auditCopy.ts): Azure Database for
// PostgreSQL, flexible server, inside the sandbox's own network. auditCopy.md says what it does, costs and does not protect.
// TEST MONEY ONLY.
//
// The other of the two places of auditCopy.bicep, for whoever asks for it by name. It makes the server and who may sign in, and the job of auditCopy-job.bicep, which
// makes the tables and the server's rights on them. Azure's roles give nobody a row here: the database's own do.
//
// API versions, networks, sign-in: learn.microsoft.com/azure/postgresql, read 29 Dec 2026.

param location string = resourceGroup().location
@description('The database server\'s name, which is all of Azure\'s.')
@minLength(3)
@maxLength(63)
param serverName string = 'purser-copy-${uniqueString(resourceGroup().id)}'
@description('The sandbox\'s network. The server gets a subnet of its own in it, and no address on the internet.')
param networkName string = 'purser-network'
@description('That subnet: 16 addresses, the smallest Azure takes. It cannot be made larger later.')
param subnetPrefix string = '10.80.1.0/28'
@description('Where the sandbox\'s containers call from. Nobody else in the network reaches the database.')
param appsPrefix string = '10.80.0.0/26'
@description('The registry the job\'s image is in.')
param registryName string
@description('The server\'s managed identity: its name.')
param serverIdentity string
@description('The setup image, by its digest: the job\'s program is in it.')
param image string
@description('The environment of the server and the jobs.')
param environmentName string
@description('How many days the server can be put back to an earlier moment, as a new server beside it. More days are more backup to store: what does not fit in 32 GB is paid for.')
@minValue(7)
@maxValue(35)
param backupDays int = 7
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

var pullImages = '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull

resource network 'Microsoft.Network/virtualNetworks@2025-01-01' existing = { name: networkName }
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: registryName }
resource purser 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }
resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: environmentName }

// ---- The way there.

resource rules 'Microsoft.Network/networkSecurityGroups@2025-01-01' = {
  name: 'purser-copy'
  location: location
  tags: tags
  properties: {
    // What goes out stays as Azure has it: the server needs Entra, to check a sign-in, and Storage, for its backups.
    securityRules: [
      {
        name: 'the-containers'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: appsPrefix
          sourcePortRange: '*'
          destinationAddressPrefix: subnetPrefix
          destinationPortRange: '5432'
        }
      }
      {
        name: 'the-server-itself'
        properties: {
          priority: 110
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: subnetPrefix
          sourcePortRange: '*'
          destinationAddressPrefix: subnetPrefix
          destinationPortRange: '5432'
        }
      }
      {
        name: 'nobody-else'
        properties: {
          priority: 4000
          direction: 'Inbound'
          access: 'Deny'
          protocol: '*'
          sourceAddressPrefix: 'VirtualNetwork'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '*'
        }
      }
    ]
  }
}

resource subnet 'Microsoft.Network/virtualNetworks/subnets@2025-01-01' = {
  parent: network
  name: 'copy'
  properties: {
    addressPrefix: subnetPrefix
    networkSecurityGroup: { id: rules.id }
    delegations: [{ name: 'postgres', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
    // Azure puts this one there itself with the first server, and warns against taking it away.
    serviceEndpoints: [{ service: 'Microsoft.Storage' }]
  }
}

resource zone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  // Not the server's own name: Azure refuses that.
  name: 'purser-audit.private.postgres.database.azure.com'
  location: 'global'
  tags: tags

  resource link 'virtualNetworkLinks' = {
    name: 'purser-network'
    location: 'global'
    tags: tags
    properties: { registrationEnabled: false, virtualNetwork: { id: network.id } }
  }
}

// ---- Who owns the tables: an identity of its own, which only the job has. The server's is made a role by that job.

resource owner 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-copy-owner'
  location: location
  tags: tags
}

resource ownerPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, owner.id, pullImages)
  scope: registry
  properties: {
    principalId: owner.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', pullImages)
  }
}

// ---- The server.

resource server 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' = {
  name: serverName
  location: location
  tags: tags
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  dependsOn: [zone::link]
  properties: {
    version: '16' // the one the statements were tested on
    createMode: 'Default'
    // No password exists: a sign-in is a token of Entra's, or nothing.
    authConfig: { activeDirectoryAuth: 'Enabled', passwordAuth: 'Disabled', tenantId: tenant().tenantId }
    network: { delegatedSubnetResourceId: subnet.id, privateDnsZoneArmResourceId: zone.id }
    storage: { storageSizeGB: 32, tier: 'P4', autoGrow: 'Disabled' }
    backup: { backupRetentionDays: backupDays, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
  }

  resource tls 'configurations' = {
    name: 'ssl_min_protocol_version'
    properties: { value: 'TLSv1.3', source: 'user-override' }
  }
}

// In a file of its own: Azure wants the identity's object id, which is the administrator's name, before it begins.
module administrator 'auditCopy-owner.bicep' = {
  name: 'purser-copy-owner'
  // The server takes one change at a time.
  dependsOn: [server::tls]
  params: { serverName: server.name, principalId: owner.properties.principalId, principalName: owner.name }
}

// The tables, and a company let go on after a restore. deploy.sh starts it with every new version, before the new server.
module job 'auditCopy-job.bicep' = {
  name: 'part-audit-copy-job'
  // It takes its image with that right, and signs in as that administrator.
  dependsOn: [ownerPulls, administrator]
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    ownerId: owner.id
    env: [
      { name: 'AZURE_AUDIT_COPY_HOST', value: server.properties.fullyQualifiedDomainName }
      { name: 'AZURE_AUDIT_COPY_OWNER', value: owner.name }
      { name: 'AZURE_AUDIT_COPY_OWNER_IDENTITY', value: owner.properties.clientId }
      // It gets the role that adds and reads, and nothing else.
      { name: 'AZURE_AUDIT_COPY_SERVER', value: purser.properties.principalId }
    ]
  }
}

@description('The server\'s two settings. None is a secret.')
output settings array = [
  { name: 'AZURE_AUDIT_COPY_HOST', value: server.properties.fullyQualifiedDomainName }
  { name: 'AZURE_AUDIT_COPY_IDENTITY', value: purser.properties.clientId }
]
