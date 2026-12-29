// The jobs that change how the server's own keys lie in their vault (cloud/node-host/azure/vaultSecrets.ts). Started by hand, in
// the portal, and only when infra/azure/services/vault.md says so. Each runs once per start, as the setup identity, and is not
// tried again. No value is in what they say.
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}
@description('The setup image, by its digest.')
param image string
@description('The registry it is in, as purser....azurecr.io.')
param registryServer string
param environmentId string
@description('The setup identity\'s resource id and client id.')
param setupId string
param setupClientId string
@description('The vault the six secrets lie in: https://<vault>.vault.azure.net.')
param vaultUri string
@description('The key that wraps, with its version (vault.bicep keyId).')
param vaultKey string
@description('In a rotation the version before it (vault.bicep previousKeyId), else empty.')
param previousVaultKey string = ''

var jobs = [
  { name: 'purser-wrap-keys', args: ['wrap-secrets.mjs'] }
  // Only once the server runs on the newest versions: it cannot see which ones that server was given.
  { name: 'purser-close-old-keys', args: ['wrap-secrets.mjs', 'close'] }
  { name: 'purser-unwrap-keys', args: ['wrap-secrets.mjs', 'undo'] }
]

resource each 'Microsoft.App/jobs@2025-07-01' = [
  for job in jobs: {
    name: job.name
    location: location
    tags: tags
    identity: { type: 'UserAssigned', userAssignedIdentities: { '${setupId}': {} } }
    properties: {
      environmentId: environmentId
      workloadProfileName: 'Consumption'
      configuration: {
        triggerType: 'Manual'
        manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
        replicaRetryLimit: 0
        replicaTimeout: 600
        registries: [{ server: registryServer, identity: setupId }]
      }
      template: {
        containers: [
          {
            name: 'keys'
            image: image
            args: job.args
            resources: { cpu: json('0.25'), memory: '0.5Gi' }
            env: concat(
              [
                { name: 'PURSER_VAULT', value: vaultUri }
                { name: 'PURSER_AZURE_VAULT_KEY', value: vaultKey }
                { name: 'PURSER_AZURE_VAULT_IDENTITY', value: setupClientId }
              ],
              empty(previousVaultKey) ? [] : [{ name: 'PURSER_AZURE_VAULT_KEY_PREVIOUS', value: previousVaultKey }]
            )
          }
        ]
      }
    }
  }
]
