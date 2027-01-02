// The daily look at what Microsoft's security services found (cloud/node-host/azure/defenceLook.ts): it asks three, writes one small
// record and ends. An identity of its own, no volume, no secret. Not tried again: the next one is tomorrow, and the server says when
// a look is late (infra/azure/services/defence.md).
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
@description('The container the record goes in.')
param records string
@description('The workspace that Microsoft Sentinel is on, by its name.')
param workspaceName string
param lookerId string
param lookerClientId string

resource job 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-defence-look'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${lookerId}': {} } }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      // Every morning at 06:00 UTC. The server counts on once a day (defence.ts LOOK_LATE_MS).
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: '0 6 * * *', parallelism: 1, replicaCompletionCount: 1 }
      replicaRetryLimit: 0
      replicaTimeout: 900
      registries: [{ server: registryServer, identity: lookerId }]
    }
    template: {
      containers: [
        {
          name: 'defence-look'
          image: image
          args: ['defence-look.mjs']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'AZURE_DEFENCE_RECORDS', value: records }
            { name: 'AZURE_DEFENCE_IDENTITY', value: lookerClientId }
            { name: 'AZURE_DEFENCE_GROUP', value: resourceGroup().id }
            { name: 'AZURE_DEFENCE_LOGS', value: workspaceName }
          ]
        }
      ]
    }
  }
}
