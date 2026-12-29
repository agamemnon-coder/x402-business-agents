// What the three templates agree on: the names, the tags and the server's settings. docs/azure.md.

@export()
@description('Names of the sandbox. The tail is the resource group\'s own (uniqueString), for the names that are the whole of Azure\'s.')
func namesOf(tail string) object => {
  network: 'purser-network'
  files: 'purserfiles${tail}'
  blobs: 'purserblobs${tail}'
  registry: 'purser${tail}'
  vault: 'purser-${tail}'
  logs: 'purser-logs'
  server: 'purser-server'
  setup: 'purser-setup'
  environment: 'purser'
  app: 'purser'
}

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
func settingsOf(host string, leaseBlob string, clientId string) array => [
  { name: 'ORIGIN', value: 'https://${host}' }
  { name: 'RP_ID', value: host }
  { name: 'PURSER_HOST_IN_EU', value: 'yes' }
  { name: 'PURSER_LEASE_BLOB', value: leaseBlob }
  { name: 'PURSER_LEASE_IDENTITY', value: clientId }
]
