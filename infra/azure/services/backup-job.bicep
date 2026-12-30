// The weekly drill of the backup (cloud/node-host/azure/backupDrill.ts): it fetches the newest backup into its own container, looks
// whether it is whole, writes down what came of it and ends. An identity of its own, no volume, no secret. Not tried again: a drill
// that did not pass is on record as that (infra/azure/services/backup.md).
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
@description('What backup.bicep made: the container it reads, the one it writes in, and its identity.')
param sets string
param records string
param drillerId string
param drillerClientId string

resource job 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-backup-drill'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${drillerId}': {} } }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      // Sundays at 04:07 UTC, when the night's backup is there. The server counts on once a week (backup.ts DRILL_LATE_MS).
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: '7 4 * * 0', parallelism: 1, replicaCompletionCount: 1 }
      replicaRetryLimit: 0
      replicaTimeout: 1800
      registries: [{ server: registryServer, identity: drillerId }]
    }
    template: {
      containers: [
        {
          name: 'backup-drill'
          image: image
          args: ['backup-drill.mjs']
          // Half a processor comes with 2 GiB of disk (learn.microsoft.com/azure/container-apps/storage-mounts, read 30 Dec 2026),
          // and a backup is 1 GiB at the most (backupSet.ts MOST).
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'AZURE_BACKUP_SETS', value: sets }
            { name: 'AZURE_BACKUP_DRILLS', value: records }
            { name: 'AZURE_BACKUP_IDENTITY', value: drillerClientId }
          ]
        }
      ]
    }
  }
}
