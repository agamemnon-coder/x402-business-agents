// The two readers of invoices (src/azure/readers.ts): Azure OpenAI with two models, and Document Intelligence, which reads a scan
// once more on its own. readers.md beside this says what they do, cost and do not do. TEST MONEY ONLY, made-up invoices.
//
// Neither has a key: they take a Microsoft Entra token only, from the server's subnet and from the addresses named in `from`.
// Making this asks no model anything. Whether the server may ask them is the code's to say (src/azure/evaluated.ts).
//
// API version, roles, kinds: learn.microsoft.com, read 30 Dec 2026.
param location string = resourceGroup().location
@description('The model that reads each invoice: { model, version, reasoning, input_usd_per_million, output_usd_per_million, max_output_tokens? } as in src/azure/settings.ts. Its deployment is named after both, and never upgrades by itself.')
param read object
@description('Another model, for a reading that was refused by the code\'s checks. The same fields.')
param review object
@description('Who of the two reads a scan, and who reads it again: "read" or "review" twice. The one that did not read it first looks at the lines cut out of it.')
@allowed(['read read', 'read review', 'review read', 'review review'])
param scan string = 'review review'
@description('What Document Intelligence costs for 1,000 pages of its invoice model, in US dollars: the server counts it against the company\'s limit.')
param usdPer1000Pages int
@description('Where the two models may run. DataZoneStandard: anywhere in the EU. Standard: in this region alone, and not every model has it.')
@allowed(['DataZoneStandard', 'Standard'])
param deploymentType string = 'DataZoneStandard'
@description('Thousands of tokens a minute, for each of the two models. It sets how fast, not what it costs.')
@minValue(1)
param capacity int = 30
@description('The subnet the server runs in, with the service endpoint for Microsoft.CognitiveServices.')
param appsSubnetId string
@description('Public addresses that also reach them, for the one who runs the evaluation (npm run eval:azure-readers). Empty: none.')
param from array = []
@description('Who may ask them besides the server, by object id: the person who runs the evaluation. Empty: nobody.')
param evaluator string = ''
param serverPrincipalId string
param serverClientId string
param tags object

var tail = uniqueString(resourceGroup().id)
var models = [read, review]
var role = {
  askModels: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd' // Cognitive Services OpenAI User: asks a deployment, and makes or changes none
  askDocuments: 'a97b65f3-24c7-4388-baec-2e87135dc908' // Cognitive Services User
}
var addresses = [for address in from: { value: address }]
var onlyThese = {
  defaultAction: 'Deny'
  ipRules: addresses
  virtualNetworkRules: [{ id: appsSubnetId, ignoreMissingVnetServiceEndpoint: false }]
}

resource openai 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: 'purser-openai-${tail}'
  location: location
  tags: tags
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'purser-openai-${tail}'
    disableLocalAuth: true
    // It calls nobody: an address in what it is asked to read is not fetched.
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    publicNetworkAccess: 'Enabled' // to what is named above only
    networkAcls: onlyThese
  }
  // One after the other: Azure takes one change of an account at a time.
  @batchSize(1)
  resource deployment 'deployments' = [
    for m in models: {
      name: '${m.model}-${m.version}'
      sku: { name: deploymentType, capacity: capacity }
      properties: {
        model: { format: 'OpenAI', name: m.model, version: m.version }
        versionUpgradeOption: 'NoAutoUpgrade'
      }
    }
  ]
}

resource documents 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: 'purser-documents-${tail}'
  location: location
  tags: tags
  kind: 'FormRecognizer' // what Azure still calls Document Intelligence
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'purser-documents-${tail}'
    disableLocalAuth: true
    // It calls nobody: an address in what it is asked to read is not fetched.
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    publicNetworkAccess: 'Enabled' // to what is named above only
    networkAcls: onlyThese
  }
}

resource serverAsksModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(openai.id, serverPrincipalId, role.askModels)
  scope: openai
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.askModels)
  }
}
resource serverAsksDocuments 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(documents.id, serverPrincipalId, role.askDocuments)
  scope: documents
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.askDocuments)
  }
}
resource evaluatorAsksModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(evaluator)) {
  name: guid(openai.id, evaluator, role.askModels)
  scope: openai
  properties: {
    principalId: evaluator
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.askModels)
  }
}
resource evaluatorAsksDocuments 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(evaluator)) {
  name: guid(documents.id, evaluator, role.askDocuments)
  scope: documents
  properties: {
    principalId: evaluator
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.askDocuments)
  }
}

@description('The server\'s settings for this part. No secret in them.')
output settings array = [
  {
    name: 'AZURE_READERS'
    value: string({
      openai: { endpoint: 'https://${openai.name}.openai.azure.com', read: read, review: review, scan: { first: split(scan, ' ')[0], again: split(scan, ' ')[1] } }
      document_intelligence: { endpoint: 'https://${documents.name}.cognitiveservices.azure.com', usd_per_1000_pages: usdPer1000Pages }
    })
  }
  { name: 'AZURE_READERS_IDENTITY', value: serverClientId }
]
