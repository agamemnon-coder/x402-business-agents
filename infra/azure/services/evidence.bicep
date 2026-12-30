// The ledger that nobody can rewrite (cloud/node-host/azure/evidence.ts): one Azure Confidential Ledger, in which the server writes
// a hash of each paid payment and of each day's logs. infra/azure/services/evidence.md says what it does, costs and does not protect.
//   https://learn.microsoft.com/azure/templates/microsoft.confidentialledger/2026-02-23/ledgers, read 30 Dec 2026
//
// It costs by the hour for as long as it is there, written in or not. Two in a subscription is Azure's limit.
//
// WHO MAY WHAT. A ledger keeps its own list of who may do what, inside itself; Azure's roles do not count in it. So there is no role
// assignment here. The server's identity is Contributor: it reads and adds, and there is no right in a ledger to change or take
// away an entry, for nobody. A principal that was ever named here is not taken out by leaving it away: Azure keeps that right, and
// a person does it in the ledger. The administrator adds readers there (an auditor, say) and cannot change an entry either.
//
// NO PRIVATE ADDRESS. The service has no private endpoint and no firewall (it is not on Azure's list of services with one). It is
// reached over TLS that ends inside the ledger's own hardware, and answers only who is on its list.

param location string = resourceGroup().location
@description('The name of the ledger: 3 to 35 letters, digits and dashes, one in all of Azure. AZURE_EVIDENCE_LEDGER, and the name whoever checks a proof has to know.')
@minLength(3)
@maxLength(35)
param ledgerName string = 'purser-evidence-${uniqueString(resourceGroup().id)}'
@description('The object id of the server\'s managed identity: it reads and adds entries.')
param serverPrincipalId string
@description('Its client id: AZURE_EVIDENCE_IDENTITY.')
param serverClientId string
@description('The object id of the person or group that administers the ledger. Never the server: an administrator says who else may write. Without one named, whoever deploys this would become it.')
@minLength(36)
@maxLength(36)
param administratorId string
@description('Keeps the ledger from being deleted by mistake. Only an owner of the resource group may set one, so it is off for the deployment\'s own identity (evidence.md has the command). An owner can take it away again, and then delete the ledger.')
param lock bool = false
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

resource ledger 'Microsoft.ConfidentialLedger/ledgers@2026-02-23' = {
  name: ledgerName
  location: location
  tags: tags
  properties: {
    // What is in it lies encrypted on Azure's disks. It cannot be changed afterwards.
    ledgerType: 'Private'
    ledgerSku: 'Standard'
    aadBasedSecurityPrincipals: [
      { principalId: administratorId, tenantId: tenant().tenantId, ledgerRoleName: 'Administrator' }
      { principalId: serverPrincipalId, tenantId: tenant().tenantId, ledgerRoleName: 'Contributor' }
    ]
  }
}

resource stays 'Microsoft.Authorization/locks@2020-05-01' = if (lock) {
  name: 'the-proofs-stay'
  scope: ledger
  properties: {
    level: 'CanNotDelete'
    notes: 'A deleted ledger is gone for good, with every proof in it.'
  }
}

@description('The server\'s settings of this part. None is a secret.')
output settings array = [
  { name: 'AZURE_EVIDENCE_LEDGER', value: ledger.name }
  { name: 'AZURE_EVIDENCE_IDENTITY', value: serverClientId }
]
