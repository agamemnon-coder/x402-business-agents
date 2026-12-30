// One more opinion on the text of an invoice (cloud/node-host/azure/shield.ts): a resource of Azure AI Content Safety, for its
// Prompt Shields. infra/azure/services/shield.md says what it does, costs and does not protect.
//
// A module of the foundation, off until it is asked for. It holds nothing: no list, no text, no key anybody can use.

param location string = resourceGroup().location
@description('Also the first part of its address, so nobody else in Azure may have it.')
@minLength(2)
@maxLength(64)
param accountName string = 'purser-shield-${uniqueString(resourceGroup().id)}'
@description('The one subnet that reaches it. It needs the service endpoint Microsoft.CognitiveServices.')
param subnetId string
@description('The object id of the server\'s identity: it may ask this resource, and nothing else is given to it here.')
param serverPrincipalId string
@description('S0 is paid for by use. F0 is free up to 5,000 text records a month, then it stops answering, and every invoice waits for a person.')
@allowed(['F0', 'S0'])
param sku string = 'S0'
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

// Cognitive Services User. There is no built-in role for Content Safety alone. This one may also list the resource's keys,
// which open nothing here: disableLocalAuth.
var ask = 'a97b65f3-24c7-4388-baec-2e87135dc908'

resource account 'Microsoft.CognitiveServices/accounts@2025-09-01' = {
  name: accountName
  location: location
  tags: tags
  kind: 'ContentSafety'
  sku: { name: sku }
  properties: {
    // An address of its own: without one Azure's sign-in does not work here, only a key.
    customSubDomainName: accountName
    disableLocalAuth: true
    // It calls nobody.
    restrictOutboundNetworkAccess: true
    allowedFqdnList: []
    publicNetworkAccess: 'Enabled' // to the subnet below only: a rule for a subnet needs it
    // Without `bypass`: Azure refuses it for this kind of account (NetworkAclsBypassNotSupported, run 13, 30 Dec 2026), and lets nobody past.
    networkAcls: {
      defaultAction: 'Deny'
      ipRules: []
      virtualNetworkRules: [{ id: subnetId }]
    }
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

@description('AZURE_SHIELD_ENDPOINT. Built from the name: Azure writes it with a slash at the end, which the server does not take.')
output endpoint string = 'https://${account.properties.customSubDomainName}.cognitiveservices.azure.com'
