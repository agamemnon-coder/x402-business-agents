// Purser in Microsoft Teams (cloud/node-host/azure/teams.ts): the bot that writes the messages and answers three questions, the server's
// settings, and the right to read one secret. infra/azure/services/teams.md has the steps around it.
//
// Teams brings what somebody asks the bot to one address of the server, /v1/teams/bot, which hears the bot service's own token and nobody else
// (cloud/node-host/azure/teamsDoor.ts). Nothing said there approves or pays. The bot has no key of its own. The registration in
// Microsoft Entra is made by hand, as it stands in the directory whose people use it, and a template here reaches no other one.

@description('The directory whose people use the app: its id. PURSER_AZURE_TEAMS_TENANT.')
@minLength(36)
@maxLength(36)
param directory string
@description('The registration\'s application id. PURSER_AZURE_TEAMS_CLIENT_ID.')
@minLength(36)
@maxLength(36)
param clientId string
@description('How the server shows that it is that application. "identity": its managed identity, which works only when the registration is in this resource group\'s own directory. "secret": a client secret, put into the vault by hand before this is applied.')
@allowed(['identity', 'secret'])
param proof string
@description('Whether there are messages. False: the tab alone, and no bot is made.')
param messages bool = true
@description('The bot\'s name: letters, digits, - and _, not in use by anybody else in Azure.')
@minLength(4)
@maxLength(42)
param botName string
@description('The server\'s name, without https:// and without a path: where Teams brings what the bot is asked.')
@minLength(4)
param host string
@description('Where the bot\'s own data is kept. westeurope keeps it in the EU; global does not promise that.')
@allowed(['westeurope', 'global'])
param botLocation string = 'westeurope'
@description('The server\'s managed identity: its resource id, its client id and its principal id.')
param serverId string
param serverClientId string
param serverPrincipalId string
@description('The vault the secret lies in. Only read when proof is "secret".')
param vaultName string
@description('The secret\'s name in the vault.')
param secretName string = 'teams-client-secret'

var bySecret = proof == 'secret'
var readSecrets = '4633458b-17de-408a-b874-0445c86b69e6' // Key Vault Secrets User

resource bot 'Microsoft.BotService/botServices@2023-09-15-preview' = if (messages) {
  name: botName
  location: botLocation
  kind: 'azurebot'
  sku: { name: 'F0' }
  properties: {
    displayName: 'Purser (sandbox)'
    description: 'Tells an owner what waits in Purser, and answers when it is asked. It approves nothing and pays nothing.'
    endpoint: 'https://${host}/v1/teams/bot'
    msaAppId: clientId
    msaAppType: 'SingleTenant'
    msaAppTenantId: directory
    disableLocalAuth: true
  }
}
resource teamsChannel 'Microsoft.BotService/botServices/channels@2023-09-15-preview' = if (messages) {
  parent: bot
  name: 'MsTeamsChannel'
  location: botLocation
  properties: {
    channelName: 'MsTeamsChannel'
    properties: { isEnabled: true, enableCalling: false, acceptedTerms: true }
  }
}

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
    { name: 'PURSER_AZURE_TEAMS_TENANT', value: directory }
    { name: 'PURSER_AZURE_TEAMS_CLIENT_ID', value: clientId }
  ],
  bySecret
    ? [{ name: 'PURSER_AZURE_TEAMS_CLIENT_SECRET', secretRef: secretName }]
    : [{ name: 'PURSER_AZURE_TEAMS_IDENTITY', value: serverClientId }],
  messages ? [{ name: 'PURSER_AZURE_TEAMS_NOTICES', value: 'bot' }] : []
)
