// What the three templates agree on: the names, the tags and the server's settings. docs/azure.md.

@export()
@description('Names of the sandbox. The tail is the resource group\'s own (uniqueString), for the names that are the whole of Azure\'s.')
func namesOf(tail string) object => {
  network: 'purser-network'
  files: 'purserfiles${tail}'
  blobs: 'purserblobs${tail}'
  registry: 'purser${tail}'
  vault: 'purser-${tail}'
  outside: 'purser-outside'
  logs: 'purser-logs'
  server: 'purser-server'
  setup: 'purser-setup'
  environment: 'purser'
  app: 'purser'
}

@export()
@description('The share with the ledgers, as everything mounts it. Container Apps mounts one "soft" by itself (seen on 30 Dec 2026): a write that is not answered in time is then given up. "hard" waits. setup/shareCheck.ts refuses a soft one.')
var ledgerVolumes = [{ name: 'ledgers', storageType: 'NfsAzureFile', storageName: 'ledgers', mountOptions: 'vers=4.1,hard,noresvport' }]

@export()
var tags = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

@export()
@description('The keys the server does not start without, by their names in Key Vault (cloud/node-host/settings.ts SECRETS).')
var keyNames = [
  'session-secret'
  'oauth-token-key'
  'purser-dek-pq-key'
  'purser-cloud-checkpoint-key'
  'purser-cloud-checkpoint-pq-key'
  'purser-enrolment-seal-key'
]

@export()
@description('The server\'s settings that are no secret (cloud/node-host/settings.ts).')
func settingsOf(host string, leaseBlob string, clientId string, vaultKey string) array =>
  concat(
    [
      { name: 'ORIGIN', value: 'https://${host}' }
      { name: 'RP_ID', value: host }
      { name: 'PURSER_HOST_IN_EU', value: 'yes' }
      { name: 'PURSER_LEASE_BLOB', value: leaseBlob }
      { name: 'PURSER_LEASE_IDENTITY', value: clientId }
    ],
    wrappedBy(vaultKey, clientId)
  )

@export()
@description('Which key in the HSM wrapped the keys, and who may open them (cloud/node-host/azure/vault.ts). Nothing while they lie in plain.')
func wrappedBy(vaultKey string, clientId string) array =>
  empty(vaultKey)
    ? []
    : [
        { name: 'PURSER_AZURE_VAULT_KEY', value: vaultKey }
        { name: 'PURSER_AZURE_VAULT_IDENTITY', value: clientId }
      ]
