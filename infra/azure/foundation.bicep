// What stays when a new version is deployed: the network, the ledgers' share, the lease, the keys' vault, the registry, the
// logs, the identities and the environment the server runs in. A second, separate sandbox of Purser Cloud: TEST MONEY ONLY.
// Applied by .github/workflows/azure-deploy.yml in the resource group purser-azure; what it costs and what it does not
// protect: docs/azure.md. Applied again it changes nothing.
//
// The parts beside it (parts.bicep, services/) use what is here: the network, the workspace, the vault and the server's identity.
import { namesOf, tags } from 'shared.bicep'

param location string = resourceGroup().location
@description('The keys in the HSM that wrap the server\'s own keys, oldest first (services/vault.bicep). Empty: none, and the six lie in plain in the vault. deploy.sh fills it in when the part "vault" is on (parts.json).')
param wrappingKeys array = []
@description('Whether the backups are copied once more into a Backup vault of Azure (services/defence-outside.bicep). deploy.sh says so when the parts "defence" and "backup" are both on.')
param outsideCopy bool = false

var names = namesOf(uniqueString(resourceGroup().id))
// Built-in roles, the same in every Azure (learn.microsoft.com/azure/role-based-access-control/built-in-roles).
var role = {
  pullImages: '7f951dda-4ed3-4680-a7ca-43fe172d538d' // AcrPull
  readSecrets: '4633458b-17de-408a-b874-0445c86b69e6' // Key Vault Secrets User
  writeSecrets: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7' // Key Vault Secrets Officer
  writeBlobs: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe' // Storage Blob Data Contributor
}

// ---- The network. The storage and the vault answer this one subnet and nobody else.

resource network 'Microsoft.Network/virtualNetworks@2025-01-01' = {
  name: names.network
  location: location
  tags: tags
  // No list of subnets here: with one, every deployment would remove the subnets that are not on it. Without one, Azure leaves
  // what is there (learn.microsoft.com/azure/azure-resource-manager/bicep/scenarios-virtual-networks, 29 Dec 2026). A later
  // service makes its own as a child of this network, in its own file, from 10.80.1.0/24 up.
  properties: { addressSpace: { addressPrefixes: ['10.80.0.0/20'] } }

  resource apps 'subnets' = {
    name: 'apps'
    properties: {
      // Container Apps takes 14 addresses of it, and it cannot be given another size later.
      addressPrefix: '10.80.0.0/26'
      delegations: [{ name: 'apps', properties: { serviceName: 'Microsoft.App/environments' } }]
      serviceEndpoints: [
        { service: 'Microsoft.Storage', locations: [location] }
        { service: 'Microsoft.KeyVault', locations: [location] }
        // For services/readers.bicep. It costs nothing, and it is here because a subnet has one list of these.
        { service: 'Microsoft.CognitiveServices', locations: [location] }
      ]
    }
  }
}

var onlyApps = {
  bypass: 'None'
  defaultAction: 'Deny'
  ipRules: []
  virtualNetworkRules: [{ id: network::apps.id }]
}
// A vault lets in Azure's own management as well (30 Dec 2026, the first start on real Azure): to make a key and to say what lies
// in a vault, that comes in through the vault's own fence as "KeyVault/ManagementPlane", and with 'None' it is refused
// (ForbiddenByFirewall), whatever Microsoft's page says of templates. Whoever comes in this way still needs a role.
var onlyAppsAndAzure = union(onlyApps, { bypass: 'AzureServices' })

// ---- The ledgers' share: NFS 4.1 on SSD, in one data centre. Never SMB: SQLite's locks do not hold there.

resource files 'Microsoft.Storage/storageAccounts@2025-06-01' = {
  name: names.files
  location: location
  tags: tags
  kind: 'FileStorage'
  sku: { name: 'PremiumV2_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowSharedKeyAccess: false
    allowBlobPublicAccess: false
    publicNetworkAccess: 'Enabled' // to the subnet above only
    networkAcls: onlyApps
  }
  resource service 'fileServices' = {
    name: 'default'
    properties: {
      shareDeleteRetentionPolicy: { enabled: true, days: 14 }
      protocolSettings: {
        // Container Apps cannot mount NFS over TLS (learn.microsoft.com/azure/container-apps/storage-mounts, 29 Dec 2026), and
        // the mount fails while this is on. So the ledgers' bytes cross Azure's own network, inside one region, without TLS.
        nfs: { encryptionInTransit: { required: false } }
      }
    }
    resource ledgers 'shares' = {
      name: 'ledgers'
      properties: {
        enabledProtocols: 'NFS'
        // The smallest there is; its operations and speed up to these two are not charged.
        shareQuota: 32
        provisionedIops: 3000
        provisionedBandwidthMibps: 100
        // Root in the job that checks the share gives the server its folder (setup/shareCheck.ts). The server is not root.
        rootSquash: 'NoRootSquash'
      }
    }
  }
}

// ---- A vault of Azure Backup for a copy of the backups, outside the reach of whoever manages this sandbox (services/defence.md). It is here and not with its part,
// because the fence of the account below names it, and lets in what it names. Empty it costs nothing.

resource outside 'Microsoft.DataProtection/backupVaults@2025-07-01' = if (outsideCopy) {
  name: names.outside
  location: location
  tags: union(tags, { part: 'defence' })
  identity: { type: 'SystemAssigned' } // the only kind that works for blobs
  properties: {
    // Two regions, both in Sweden.
    storageSettings: [{ datastoreType: 'VaultStore', type: 'GeoRedundant' }]
    securitySettings: {
      // What is deleted stays 14 days, and this cannot be switched off again by anybody: that is what it is for.
      softDeleteSettings: { state: 'AlwaysOn', retentionDurationInDays: 14 }
      // A copy cannot be deleted before its day. Not locked: the owner can still take this one back (services/defence.md).
      immutabilitySettings: { state: 'Unlocked' }
    }
    featureSettings: { crossRegionRestoreSettings: { state: 'Disabled' }, crossSubscriptionRestoreSettings: { state: 'Disabled' } }
  }
}

// ---- The lease, and the place for backups (what writes them is services/backup.bicep).

resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' = {
  name: names.blobs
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
    // Azure Backup copies into storage of Microsoft's own directory, and refuses without this (UserErrorCrossTenantOrsPolicyDisabled; its page of 19 Aug 2026). Whoever may
    // change this account could set it himself, so it gives nobody a right that he had not.
    allowCrossTenantReplication: outsideCopy
    publicNetworkAccess: 'Enabled' // to the subnet above, and to that one vault
    networkAcls: union(
      onlyApps,
      outsideCopy ? { resourceAccessRules: [{ tenantId: tenant().tenantId, resourceId: outside.id }] } : {}
    )
  }
  resource service 'blobServices' = {
    name: 'default'
    properties: {
      isVersioningEnabled: true
      // Azure Backup follows the changes with it and switches it on itself; named, so that applying this again does not take it away.
      ...(outsideCopy ? { changeFeed: { enabled: true } } : {})
      deleteRetentionPolicy: { enabled: true, days: 14 }
      containerDeleteRetentionPolicy: { enabled: true, days: 14 }
    }
    resource lease 'containers' = { name: 'lease', properties: { publicAccess: 'None' } }
    resource backups 'containers' = { name: 'backups', properties: { publicAccess: 'None' } }
  }
}

// ---- The keys. Deleted ones can be brought back for a month, and nobody can shorten that.

resource vault 'Microsoft.KeyVault/vaults@2024-11-01' = {
  name: names.vault
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled' // to the subnet above, and Azure's own management
    networkAcls: onlyAppsAndAzure
  }
}

// ---- The images. The smallest registry has no firewall: it is on the internet, and takes only Azure's sign-in.

resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' = {
  name: names.registry
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: {
    adminUserEnabled: false
    publicNetworkAccess: 'Enabled'
  }
}

// ---- The logs. At most 0.16 GB a day, which stays within the 5 GB a month that are free.

resource logs 'Microsoft.OperationalInsights/workspaces@2025-02-01' = {
  name: names.logs
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json('0.16') }
    features: { disableLocalAuth: true, enableLogAccessUsingOnlyResourcePermissions: true }
  }
}

resource vaultLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'who-read-which-key'
  scope: vault
  properties: { workspaceId: logs.id, logs: [{ category: 'AuditEvent', enabled: true }] }
}

// ---- Who may what. The server reads its keys and holds the lease; only the job that makes the keys may write one.

resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: names.server
  location: location
  tags: tags
}

resource setup 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: names.setup
  location: location
  tags: tags
}

resource serverPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, server.id, role.pullImages)
  scope: registry
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}

resource setupPulls 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, setup.id, role.pullImages)
  scope: registry
  properties: {
    principalId: setup.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.pullImages)
  }
}

resource serverReadsKeys 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, server.id, role.readSecrets)
  scope: vault
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readSecrets)
  }
}

resource setupMakesKeys 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, setup.id, role.writeSecrets)
  scope: vault
  properties: {
    principalId: setup.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeSecrets)
  }
}

resource serverHoldsLease 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(blobs::service::lease.id, server.id, role.writeBlobs)
  scope: blobs::service::lease
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.writeBlobs)
  }
}

// ---- The key that wraps the server's keys, in an HSM, in a vault of its own (services/vault.md).

module wrapping 'services/vault.bicep' = if (!empty(wrappingKeys)) {
  name: 'wrapping-key'
  params: {
    location: location
    tags: union(tags, { part: 'vault' })
    keyNames: wrappingKeys
    subnetId: network::apps.id
    workspaceId: logs.id
    serverPrincipalId: server.properties.principalId
    setupPrincipalId: setup.properties.principalId
  }
}

// ---- The environment. It pays for what runs, not for machines: no dedicated profile, no private endpoint and no planned
// maintenance window, each of which costs a fixed sum a month.

resource environment 'Microsoft.App/managedEnvironments@2025-07-01' = {
  name: names.environment
  location: location
  tags: tags
  // One after the other: each of these takes hold of the same subnet.
  dependsOn: [files, blobs, vault, wrapping]
  properties: {
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    vnetConfiguration: { infrastructureSubnetId: network::apps.id, internal: false }
    publicNetworkAccess: 'Enabled'
    zoneRedundant: false
    // Between the environment's own proxy and the server too.
    peerTrafficConfiguration: { encryption: { enabled: true } }
    // Through a diagnostic setting, which needs no key of the workspace.
    appLogsConfiguration: { destination: 'azure-monitor' }
  }
  resource ledgers 'storages' = {
    name: 'ledgers'
    properties: {
      nfsAzureFile: {
        #disable-next-line no-hardcoded-env-urls // the function has no name for the file service's own host
        server: '${files.name}.file.${az.environment().suffixes.storage}'
        shareName: '/${files.name}/${files::service::ledgers.name}'
        accessMode: 'ReadWrite'
      }
    }
  }
}

resource environmentLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'what-the-server-says'
  scope: environment
  properties: {
    workspaceId: logs.id
    // Not the proxy's own log of each request: that one holds the visitors' addresses.
    logs: [
      { category: 'ContainerAppConsoleLogs', enabled: true }
      { category: 'ContainerAppSystemLogs', enabled: true }
    ]
  }
}

output registry string = registry.name
output vaultKey string = wrapping.?outputs.keyId ?? ''
output previousVaultKey string = wrapping.?outputs.previousKeyId ?? ''
