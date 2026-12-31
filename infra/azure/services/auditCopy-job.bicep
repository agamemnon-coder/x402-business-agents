// The job that sets the copy of the audit logs up, and that lets a company go on after a restore
// (cloud/node-host/azure/auditCopySetup.ts), for both places it can be kept in (auditCopy.bicep). deploy.sh starts it with each new
// version, to set up what is not there; by hand it is started only when infra/azure/services/auditCopy.md says so. It runs once per
// start and is not tried again. Whoever may start it can act as the owner of the copy: nobody else should.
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
@description('The identity that owns the copy, which only this job has.')
param ownerId string
@description('Where the copy is and as whom to ask it: the settings of the program. None is a secret.')
param env array

resource job 'Microsoft.App/jobs@2025-07-01' = {
  name: 'purser-audit-copy'
  location: location
  tags: tags
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${ownerId}': {} } }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaRetryLimit: 0
      // The program waits up to eleven minutes for rights that were just given.
      replicaTimeout: 780
      registries: [{ server: registryServer, identity: ownerId }]
    }
    template: {
      containers: [
        {
          name: 'audit-copy'
          image: image
          args: ['audit-copy.mjs', 'set-up']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: env
        }
      ]
    }
  }
}
