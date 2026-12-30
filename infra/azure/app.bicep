// The server: one container of cloud/node-host/Dockerfile, never two. .github/workflows/azure-deploy.yml stops the one that runs
// before it applies this, because the new one is ready only once the old one has let go of the lease. Before that it applies it once
// with `serve` false: then a job looks at the settings, and what is wrong with them is known while the old one still serves.
import { keyNames, namesOf, settingsOf, tags } from 'shared.bicep'

@description('The server\'s image, by its digest.')
param image string
@description('The commit it was built from, shown by /v1/health.')
param commit string
@description('Names this revision: letters, digits and dashes, new for each deployment.')
@maxLength(30)
param suffix string
@description('Each of the six keys as its address in Key Vault with its version. The workflow passes on the versions the server that runs was given.')
param keyUrls object
@description('The key in the HSM that wrapped the six, with its version. Empty: they are in plain.')
param vaultKey string = ''
@description('The settings of the parts that are on, and where their secrets lie: what parts.bicep gave out. Empty: none is on.')
param partSettings array = []
param partSecrets array = []
@secure()
@description('ADMIN_KEYS: the hashes of the platform admin\'s keys (npm run cloud:admin-key), never a key. Empty: nobody can make a company.')
param adminKeys string = ''
@description('Address ranges that may reach it, as 203.0.113.0/24. Empty: the whole internet, behind the server\'s own sign-in.')
param allowed array = []
@description('False: only the look at the settings is made, and no server. The workflow does that first, while the old one still runs.')
param serve bool = true
param location string = resourceGroup().location

var names = namesOf(uniqueString(resourceGroup().id))

resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: names.environment }
resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = { name: names.registry }
resource blobs 'Microsoft.Storage/storageAccounts@2025-06-01' existing = { name: names.blobs }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: names.server }
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = { name: names.vault }

// Hashes, changed by hand when a key is added or taken away. The six keys of the server are never written from here.
resource admins 'Microsoft.KeyVault/vaults/secrets@2024-11-01' = if (!empty(adminKeys)) {
  parent: vault
  name: 'admin-keys'
  tags: tags
  properties: { value: adminKeys, contentType: 'ADMIN_KEYS: hashes, no key' }
}

// Each at the version the server began with: a value put in its place later is never used (deploy.sh key_versions).
var secrets = concat(
  map(keyNames, key => { name: key, keyVaultUrl: keyUrls[key], identity: server.id }),
  empty(adminKeys)
    ? []
    : [{ name: 'admin-keys', keyVaultUrl: admins!.properties.secretUriWithVersion, identity: server.id }],
  partSecrets
)
var settings = concat(
  settingsOf(
    '${names.app}.${environment.properties.defaultDomain}',
    '${blobs.properties.primaryEndpoints.blob}lease/host',
    server.properties.clientId,
    vaultKey
  ),
  [
    { name: 'GIT_SHA', value: commit }
    // Where the environment's own proxy calls from: the ranges Container Apps keeps for itself, and its subnet. Nobody
    // else can reach the container. The proxy writes the caller at the end of x-forwarded-for, and that one is taken.
    {
      name: 'PURSER_TRUSTED_PROXIES'
      value: '100.100.0.0/17,100.100.128.0/19,100.100.160.0/19,100.100.192.0/19,10.80.0.0/26'
    }
  ],
  map(keyNames, key => { name: toUpper(replace(key, '-', '_')), secretRef: key }),
  empty(adminKeys) ? [] : [{ name: 'ADMIN_KEYS', secretRef: 'admin-keys' }],
  partSettings
)

// The new server's own look at its settings and its keys (node main.mjs check), exactly those it will be given. The workflow runs it
// before it stops the server that serves: it has no ledger, no lease and no address, so it may run beside that one.
resource check 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-settings-check'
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
      replicaTimeout: 300
      registries: [{ server: registry.properties.loginServer, identity: server.id }]
      secrets: secrets
    }
    template: {
      containers: [
        {
          name: 'settings-check'
          image: image
          args: ['main.mjs', 'check']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: settings
        }
      ]
    }
  }
}

resource app 'Microsoft.App/containerApps@2025-07-01' = if (serve) {
  name: names.app
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${server.id}': {} } }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      // Several can be there, and which one runs is said by the workflow, not by Azure: "Single" starts the new one while the old
      // one runs and waits for it to be ready, which it never is.
      activeRevisionsMode: 'Multiple'
      maxInactiveRevisions: 10
      registries: [{ server: registry.properties.loginServer, identity: server.id }]
      secrets: secrets
      ingress: {
        external: true
        targetPort: 8080
        transport: 'http'
        allowInsecure: false
        clientCertificateMode: 'ignore'
        traffic: [{ latestRevision: true, weight: 100 }]
        ipSecurityRestrictions: [
          for (range, i) in allowed: { name: 'allowed-${i}', action: 'Allow', ipAddressRange: range }
        ]
      }
    }
    template: {
      revisionSuffix: suffix
      // The server needs 22 seconds at most to finish a payment and let go; the share is slower than a disk.
      terminationGracePeriodSeconds: 60
      scale: { minReplicas: 1, maxReplicas: 1 }
      volumes: [{ name: 'ledgers', storageType: 'NfsAzureFile', storageName: 'ledgers' }]
      containers: [
        {
          name: 'server'
          image: image
          resources: { cpu: json('1.0'), memory: '2Gi' }
          volumeMounts: [{ volumeName: 'ledgers', mountPath: '/data', subPath: 'purser' }]
          env: settings
          probes: [
            // Five minutes to answer at all; three minutes of silence is a restart, since reading a large ledger answers nobody.
            {
              type: 'Startup'
              httpGet: { path: '/-/live', port: 8080, scheme: 'HTTP' }
              periodSeconds: 30
              timeoutSeconds: 10
              failureThreshold: 10
            }
            {
              type: 'Liveness'
              httpGet: { path: '/-/live', port: 8080, scheme: 'HTTP' }
              periodSeconds: 30
              timeoutSeconds: 10
              failureThreshold: 6
            }
            {
              type: 'Readiness'
              httpGet: { path: '/-/ready', port: 8080, scheme: 'HTTP' }
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 3
            }
          ]
        }
      ]
    }
  }
}
