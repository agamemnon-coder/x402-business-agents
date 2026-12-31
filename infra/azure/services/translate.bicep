// An invoice in the reader's own language (cloud/node-host/azure/translate.ts): a resource of Azure AI Translator. infra/azure/services/translate.md
// says what it does, costs and does not protect.
//
// A module of the foundation, off until it is asked for. It holds nothing: no text, no glossary, no key anybody can use.

@description('France Central or West Europe: where Microsoft says that the European address works on a text. Translator is not sold in Sweden Central (read 31 Dec 2026).')
@allowed(['francecentral', 'westeurope'])
param location string = 'francecentral'
@minLength(2)
@maxLength(64)
param accountName string = 'purser-translate-${uniqueString(resourceGroup().id)}'
@description('The object id of the server\'s identity: it may ask this resource, and nothing else is given to it here.')
param serverPrincipalId string
@description('S1 is paid for by use. F0 is free up to 2 million characters a month, one of a subscription; whether Microsoft keeps it inside its EU Data Boundary it does not say.')
@allowed(['F0', 'S1'])
param sku string = 'S1'
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

// Cognitive Services User: Microsoft's own page for this service names it. It may also list the resource's keys, which open nothing here: disableLocalAuth.
var ask = 'a97b65f3-24c7-4388-baec-2e87135dc908'

resource account 'Microsoft.CognitiveServices/accounts@2025-09-01' = {
  name: accountName
  location: location
  tags: tags
  kind: 'TextTranslation'
  sku: { name: sku }
  properties: {
    customSubDomainName: accountName
    disableLocalAuth: true
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    // Open to whoever signs in with a right on it, and that is the server. A network rule would shut the European address, the one that says where a text is worked on.
    publicNetworkAccess: 'Enabled'
  }
}

resource serverAsks 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, serverPrincipalId, ask)
  scope: account
  properties: {
    principalId: serverPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', ask)
  }
}

@description('AZURE_TRANSLATE_RESOURCE.')
output resource string = account.id
