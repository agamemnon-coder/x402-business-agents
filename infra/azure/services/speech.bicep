// Speech for Ask Purser (cloud/node-host/azure/speech.ts): one resource of Azure AI Speech, which writes down what somebody said while a
// button was held, and reads an answer out loud. speech.md beside this says what it does, costs and does not do. It holds nothing: both
// calls keep neither sound nor text. No key: a token of the server's identity only.
//
// API version, role, kind, regions: learn.microsoft.com, read 31 Dec 2026.
@description('Where a voice goes, and stays. In the EU only, whatever the group is in; each of these has both fast transcription and neural voices.')
@allowed(['swedencentral', 'westeurope', 'northeurope', 'francecentral', 'germanywestcentral', 'italynorth'])
param location string = 'swedencentral'
@description('The one subnet that reaches it. It needs the service endpoint Microsoft.CognitiveServices.')
param subnetId string
@description('Whether it answers other networks than that subnet too. Microsoft\'s page says that reading out loud with a token may need this; without the server\'s identity it answers nobody all the same.')
param openNetwork bool = false
@description('The most a day all of it may cost, in cents of a US dollar.')
@minValue(10)
@maxValue(1000)
param dayCents int = 100
param serverPrincipalId string
param serverClientId string
param tags object

var name = 'purser-speech-${uniqueString(resourceGroup().id)}'
var speak = 'f2dc8367-1007-4938-bd23-fe263f013447' // Cognitive Services Speech User: hears and speaks, lists no key, changes nothing

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: name
  location: location
  tags: tags
  kind: 'SpeechServices'
  sku: { name: 'S0' }
  properties: {
    // An address of its own: without one Azure's sign-in does not work here, only a key.
    customSubDomainName: name
    disableLocalAuth: true
    // It calls nobody: an address in what it is asked to read is not fetched.
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    publicNetworkAccess: 'Enabled' // to the subnet below only, unless openNetwork
    networkAcls: {
      defaultAction: openNetwork ? 'Allow' : 'Deny'
      ipRules: []
      virtualNetworkRules: openNetwork ? [] : [{ id: subnetId, ignoreMissingVnetServiceEndpoint: false }]
    }
  }
}

resource serverSpeaks 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, serverPrincipalId, speak)
  scope: account
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', speak)
  }
}

@description('The server\'s settings for this part. No secret in them.')
output settings array = [
  { name: 'AZURE_SPEECH_ENDPOINT', value: 'https://${name}.cognitiveservices.azure.com' }
  { name: 'AZURE_SPEECH_RESOURCE', value: account.id }
  { name: 'AZURE_SPEECH_IDENTITY', value: serverClientId }
  { name: 'AZURE_SPEECH_DAY_CENTS', value: string(dayCents) }
]
