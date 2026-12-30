// The fraud lab's job (cloud/node-host/azure/fraudLabJob.ts): once a night it attacks this sandbox by its public address and writes
// down what came of it. One container that ends when the night is written down, with an identity of its own and no volume. Not
// tried again: a night that broke off is on record as that (infra/azure/services/fraudLab.md).
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}
@description('The setup image, by its digest.')
param image string
@description('The registry it is in, as purser....azurecr.io.')
param registryServer string
param environmentId string
@description('The address Azure gave the server\'s app: its name and the environment\'s own domain, without https.')
param host string
@description('The short name of the company made for the lab alone.')
param company string
@description('How many invoices a night, an even number.')
@minValue(18)
@maxValue(60)
param invoices int = 20
@description('The most that a night may cost in AI, in US cents. 0: it sends nothing while an AI reads in the sandbox.')
@minValue(0)
@maxValue(500)
param costCents int = 0
@description('Whether the second check of an invoice\'s text (shield.bicep) is on in the sandbox: the record of the night says so.')
param shield bool = false
@description('Whether it runs by itself. Off: it is there, and only a person starts it.')
param nightly bool = true
@description('What fraudLab.bicep made, and where the key lies.')
param records string
param attackerId string
param attackerClientId string
param keyUrl string

resource job 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-fraud-lab'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${attackerId}': {} } }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: union(
      {
        replicaRetryLimit: 0
        // The program sends nothing more after twelve minutes, and then asks and writes down (fraudLabRun.ts). This is for one that hangs.
        replicaTimeout: 1800
        registries: [{ server: registryServer, identity: attackerId }]
        secrets: [{ name: 'fraud-lab-key', keyVaultUrl: keyUrl, identity: attackerId }]
      },
      // 01:40 UTC. The page counts on this hour (cloud/node-host/azure/fraudLabPage.ts dueNight): change both or neither.
      nightly
        ? {
            triggerType: 'Schedule'
            scheduleTriggerConfig: { cronExpression: '40 1 * * *', parallelism: 1, replicaCompletionCount: 1 }
          }
        : { triggerType: 'Manual', manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 } }
    )
    template: {
      containers: [
        {
          name: 'fraud-lab'
          image: image
          args: ['fraud-lab.mjs']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(
            [
              { name: 'AZURE_FRAUDLAB_ORIGIN', value: 'https://${host}' }
              { name: 'AZURE_FRAUDLAB_COMPANY', value: company }
              { name: 'AZURE_FRAUDLAB_KEY', secretRef: 'fraud-lab-key' }
              { name: 'AZURE_FRAUDLAB_RECORDS', value: records }
              { name: 'AZURE_FRAUDLAB_IDENTITY', value: attackerClientId }
              { name: 'AZURE_FRAUDLAB_INVOICES', value: string(invoices) }
              { name: 'AZURE_FRAUDLAB_COST', value: string(costCents) }
            ],
            shield ? [{ name: 'AZURE_FRAUDLAB_SHIELD', value: 'on' }] : []
          )
        }
      ]
    }
  }
}
