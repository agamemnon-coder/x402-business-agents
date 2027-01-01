// The model that answers in Ask Purser (src/azure/ask.ts): one deployment of Azure OpenAI. ask.md beside this says what it does,
// costs and does not do. TEST MONEY ONLY, made-up companies.
//
// With `readers` on it is one more deployment on that account, which lets in the server's subnet and nobody else and takes no key.
// Without it, an account of its own, the same way. Making this asks no model anything. Whether the server may ask it is the code's
// to say (src/azure/evaluated.ts).
//
// API version, role, kind: learn.microsoft.com, read 31 Dec 2026.
param location string = resourceGroup().location
@description('{ model, version, reasoning, input_usd_per_million, output_usd_per_million } as in src/azure/settings.ts. Its deployment is named after both, and never upgrades by itself.')
param model object
@description('The most all questions of a day together may cost, in whole US dollars.')
@minValue(1)
@maxValue(5)
param dayUsd int = 1
@description('Whether the account of `readers` is there to be used.')
param shared bool
@description('Where the model may run. DataZoneStandard: anywhere in the EU. Standard: in this region alone, and not every model has it.')
@allowed(['DataZoneStandard', 'Standard'])
param deploymentType string = 'DataZoneStandard'
@description('Thousands of tokens a minute. It sets how fast, not what it costs.')
@minValue(1)
param capacity int = 30
@description('The subnet the server runs in, with the service endpoint for Microsoft.CognitiveServices.')
param appsSubnetId string
param serverPrincipalId string
param serverClientId string
param tags object

var tail = uniqueString(resourceGroup().id)
// Not named purser-openai-: with `readers` off, the step "rights" of deploy.sh takes the rights on that one away.
var name = shared ? 'purser-openai-${tail}' : 'purser-ask-${tail}'
var askModels = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd' // Cognitive Services OpenAI User: asks a deployment, and makes or changes none

resource own 'Microsoft.CognitiveServices/accounts@2025-06-01' = if (!shared) {
  name: 'purser-ask-${tail}'
  location: location
  tags: tags
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'purser-ask-${tail}'
    disableLocalAuth: true
    // It calls nobody: an address in what it is asked to read is not fetched.
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    publicNetworkAccess: 'Enabled' // to what is named below only
    networkAcls: {
      defaultAction: 'Deny'
      ipRules: []
      virtualNetworkRules: [{ id: appsSubnetId, ignoreMissingVnetServiceEndpoint: false }]
    }
  }
}
resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: name
}

resource deployment 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: account
  name: '${model.model}-${model.version}'
  dependsOn: [own]
  sku: { name: deploymentType, capacity: capacity }
  properties: {
    model: { format: 'OpenAI', name: model.model, version: model.version }
    versionUpgradeOption: 'NoAutoUpgrade'
  }
}

// On the readers' account the server has this right already (readers.bicep).
resource serverAsks 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!shared) {
  name: guid(own.id, serverPrincipalId, askModels)
  scope: own
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', askModels)
  }
}

@description('The server\'s settings for this part. No secret in them.')
output settings array = [
  { name: 'AZURE_ASK', value: string({ endpoint: 'https://${name}.openai.azure.com', model: model, day_usd: dayUsd }) }
  { name: 'AZURE_ASK_IDENTITY', value: serverClientId }
]
