// The key that wraps the server's own keys (cloud/node-host/azure/vault.ts): RSA of 3072 bits, made and kept in an HSM of
// Azure Key Vault, in a vault of its own. infra/azure/services/vault.md says what it does, costs and does not protect.
//
// A module of the foundation, off until it is asked for. Applied again it changes no key: Resource Manager makes a key that is
// not there and leaves one that is as it was.

param location string = resourceGroup().location
@description('The vault of the wrapping key, not the one the secrets lie in.')
@minLength(3)
@maxLength(24)
param vaultName string = 'purser-kek-${uniqueString(resourceGroup().id)}'
@description('The keys, oldest first; the last one wraps. A rotation adds a name to the end, and takes the first away once nothing is wrapped by it: never the only one, nor the one purser-close-old-keys says to keep.')
@minLength(1)
param keyNames array = ['settings-1']
@description('The one subnet that reaches the vault. It needs the service endpoint Microsoft.KeyVault.')
param subnetId string
@description('Where each use of the key is written down.')
param workspaceId string
@description('The object id of the server\'s identity: it may read and use these keys, and nothing else in this vault.')
param serverPrincipalId string
@description('The object id of the setup identity, whose jobs wrap the keys.')
param setupPrincipalId string
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

// Key Vault Crypto Service Encryption User: read a key's public half, wrap and unwrap. There is no built-in role for unwrap
// alone, and it would keep nobody from wrapping: with RSA that takes only the public half.
var wrapAndUnwrap = 'e147488a-f6f5-4113-8e2d-b22465e65bf6'

resource vault 'Microsoft.KeyVault/vaults@2024-11-01' = {
  name: vaultName
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'premium' } // the one with an HSM
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90 // a lost key is every ledger's keys lost, so as long as there is
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled' // to the subnet below only: a rule for a subnet needs it
    networkAcls: {
      bypass: 'AzureServices' // Azure's management makes the keys below, and with 'None' the vault refuses it too (../foundation.bicep)
      defaultAction: 'Deny'
      ipRules: []
      virtualNetworkRules: [{ id: subnetId }]
    }
  }
}

resource keys 'Microsoft.KeyVault/vaults/keys@2024-11-01' = [
  for name in keyNames: {
    parent: vault
    name: name
    tags: tags
    properties: {
      kty: 'RSA-HSM'
      keySize: 3072
      keyOps: ['wrapKey', 'unwrapKey']
      // No rotation by itself: the server is given one version, and the next one comes with a deployment.
      attributes: { enabled: true, exportable: false }
    }
  }
]

resource serverUses 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (name, i) in keyNames: {
    name: guid(vault.id, name, serverPrincipalId, wrapAndUnwrap)
    scope: keys[i]
    properties: {
      principalId: serverPrincipalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', wrapAndUnwrap)
    }
  }
]

resource setupUses 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (name, i) in keyNames: {
    name: guid(vault.id, name, setupPrincipalId, wrapAndUnwrap)
    scope: keys[i]
    properties: {
      principalId: setupPrincipalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', wrapAndUnwrap)
    }
  }
]

resource uses 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'who-used-the-key'
  scope: vault
  properties: { workspaceId: workspaceId, logs: [{ category: 'AuditEvent', enabled: true }] }
}

@description('PURSER_AZURE_VAULT_KEY: the wrapping key with its version. No secret. With :443 in it, as Microsoft\'s examples have it, or without: cloud/node-host/azure/vault.ts reads both.')
output keyId string = keys[length(keyNames) - 1].properties.keyUriWithVersion
@description('PURSER_AZURE_VAULT_KEY_PREVIOUS while a rotation is under way, else empty.')
output previousKeyId string = length(keyNames) > 1
  ? keys[max(length(keyNames) - 2, 0)].properties.keyUriWithVersion
  : ''
