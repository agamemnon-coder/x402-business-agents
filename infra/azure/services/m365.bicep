// Microsoft 365 for the server (cloud/node-host/azure/m365.ts): its settings, and the right to read one secret. It makes no
// service in Azure: Microsoft Graph is asked over the internet, with each company's own sign-in. infra/azure/services/m365.md.
//
// The registration in Microsoft Entra is made by hand: it stands in a directory of Purser's own, which need not be the one this
// resource group belongs to, and a template here reaches no other directory.

@description('The directory whose people may connect: its id, or "organizations" for any work account. PURSER_AZURE_M365_TENANT.')
param directory string
@description('The application\'s id in Microsoft Entra. PURSER_AZURE_M365_CLIENT_ID.')
@minLength(36)
@maxLength(36)
param clientId string
@description('How the server shows that it is that application. "identity": its managed identity, which works only when the registration is in this resource group\'s own directory. "secret": a client secret, put into the vault by hand before this is applied.')
@allowed(['identity', 'secret'])
param proof string
@description('The server\'s managed identity: its resource id, its client id and its principal id.')
param serverId string
param serverClientId string
param serverPrincipalId string
@description('The vault the secret lies in. Only read when proof is "secret".')
param vaultName string
@description('The secret\'s name in the vault.')
param secretName string = 'm365-client-secret'

var bySecret = proof == 'secret'
var readSecrets = '4633458b-17de-408a-b874-0445c86b69e6' // Key Vault Secrets User

resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = { name: vaultName }
resource secret 'Microsoft.KeyVault/vaults/secrets@2024-11-01' existing = { parent: vault, name: secretName }

// This one secret and no other. Where the server may read the whole vault already (foundation.bicep), it adds nothing.
resource mayRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (bySecret) {
  name: guid(secret.id, serverPrincipalId, readSecrets)
  scope: secret
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', readSecrets)
  }
}

@description('For the app\'s configuration.secrets: the address of the secret, never its value.')
output secrets array = bySecret
  ? [{ name: secretName, keyVaultUrl: secret!.properties.secretUriWithVersion, identity: serverId }]
  : []
@description('For the app\'s container env.')
output env array = concat(
  [
    { name: 'PURSER_AZURE_M365_TENANT', value: directory }
    { name: 'PURSER_AZURE_M365_CLIENT_ID', value: clientId }
  ],
  bySecret
    ? [{ name: 'PURSER_AZURE_M365_CLIENT_SECRET', secretRef: secretName }]
    : [{ name: 'PURSER_AZURE_M365_IDENTITY', value: serverClientId }]
)
