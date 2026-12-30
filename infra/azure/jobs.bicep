// Three jobs that are started by hand, by .github/workflows/azure-deploy.yml, for the first start of the sandbox. They run from
// the image of setup/Dockerfile and do nothing until they are started. Each runs once per start and is not tried again.
import { namesOf, settingsOf, tags, wrappedBy } from 'shared.bicep'

@description('The setup image, by its digest.')
param image string
@description('The key in the HSM that wrapped the six, with its version. Empty: they are in plain.')
param vaultKey string = ''
@description('In a rotation, the version before it.')
param previousVaultKey string = ''
param location string = resourceGroup().location

var names = namesOf(uniqueString(resourceGroup().id))

resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: names.environment }
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: names.registry }
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = { name: names.vault }
resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = { name: names.blobs }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: names.server }
resource setup 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: names.setup }

var volumes = [{ name: 'ledgers', storageType: 'NfsAzureFile', storageName: 'ledgers' }]
var wholeShare = [{ volumeName: 'ledgers', mountPath: '/share' }]

// Makes the keys that are not there, and never replaces one (setup/makeSecrets.ts). The only one with the setup identity.
resource keys 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-keys'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${setup.id}': {} } }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaRetryLimit: 0
      replicaTimeout: 600
      registries: [{ server: registry.properties.loginServer, identity: setup.id }]
    }
    template: {
      volumes: volumes
      containers: [
        {
          name: 'keys'
          image: image
          args: ['make-secrets.mjs', '/share/purser']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          volumeMounts: wholeShare
          env: concat(
            [
              { name: 'PURSER_VAULT', value: 'https://${vault.name}${az.environment().suffixes.keyvaultDns}' }
              { name: 'PURSER_IDENTITY', value: setup.properties.clientId }
            ],
            wrappedBy(vaultKey, setup.properties.clientId)
          )
        }
      ]
    }
  }
}

// Kills and freezes processes on the share, from two containers at once (setup/shareCheck.ts). With a lease of its own.
resource check 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-share-check'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${server.id}': {} } }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 2, replicaCompletionCount: 2 }
      replicaRetryLimit: 0
      replicaTimeout: 2700
      registries: [{ server: registry.properties.loginServer, identity: server.id }]
    }
    template: {
      volumes: volumes
      containers: [
        {
          name: 'share-check'
          image: image
          args: ['share-check.mjs', '/share']
          resources: { cpu: json('1.0'), memory: '2Gi' }
          volumeMounts: wholeShare
          env: [
            { name: 'CHECK_EXPECTS_NFS', value: 'yes' }
            { name: 'PURSER_LEASE_BLOB', value: '${blobs.properties.primaryEndpoints.blob}lease/share-check' }
            { name: 'PURSER_LEASE_IDENTITY', value: server.properties.clientId }
          ]
        }
      ]
    }
  }
}

// node main.mjs init, once: refused on a folder that holds anything of a host (setup/firstStart.ts).
resource firstStart 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-first-start'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${server.id}': {} } }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaRetryLimit: 0
      replicaTimeout: 900
      registries: [{ server: registry.properties.loginServer, identity: server.id }]
    }
    template: {
      volumes: volumes
      containers: [
        {
          name: 'first-start'
          image: image
          args: ['first-start.mjs']
          resources: { cpu: json('1.0'), memory: '2Gi' }
          volumeMounts: [{ volumeName: 'ledgers', mountPath: '/data', subPath: 'purser' }]
          env: concat(
            settingsOf(
              '${names.app}.${environment.properties.defaultDomain}',
              '${blobs.properties.primaryEndpoints.blob}lease/host',
              server.properties.clientId,
              vaultKey
            ),
            [
              { name: 'PURSER_VAULT', value: 'https://${vault.name}${az.environment().suffixes.keyvaultDns}' }
              { name: 'PURSER_IDENTITY', value: server.properties.clientId }
            ]
          )
        }
      ]
    }
  }
}

// Wraps the keys again, closes the earlier versions, or takes the wrapping off: by hand only (services/vault.md).
module wrapping 'services/vault-jobs.bicep' = if (!empty(vaultKey)) {
  name: 'wrapping-jobs'
  params: {
    location: location
    tags: tags
    image: image
    registryServer: registry.properties.loginServer
    environmentId: environment.id
    setupId: setup.id
    setupClientId: setup.properties.clientId
    vaultUri: 'https://${vault.name}${az.environment().suffixes.keyvaultDns}'
    vaultKey: vaultKey
    previousVaultKey: previousVaultKey
  }
}
