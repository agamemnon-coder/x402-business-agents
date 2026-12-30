// The job that sets the copy of the audit logs up in its database, and that lets a company go on after a restore
// (cloud/node-host/azure/auditCopySetup.ts). deploy.sh starts it with each new version, to set up what is not there; by hand it is
// started only when infra/azure/services/auditCopy.md says so. It runs once per start and is not tried again. Whoever may start it can act as the owner of the tables: nobody else should.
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
@description('The database server\'s name.')
param host string
@description('The identity that owns the tables, which only this job has.')
param ownerId string
param ownerName string
param ownerClientId string
@description('The object id of the server\'s identity (purser-server): it gets the role that adds and reads, and nothing else.')
param serverPrincipalId string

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
      replicaTimeout: 600
      registries: [{ server: registryServer, identity: ownerId }]
    }
    template: {
      containers: [
        {
          name: 'audit-copy'
          image: image
          args: ['audit-copy.mjs', 'set-up']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'AZURE_AUDIT_COPY_HOST', value: host }
            { name: 'AZURE_AUDIT_COPY_OWNER', value: ownerName }
            { name: 'AZURE_AUDIT_COPY_OWNER_IDENTITY', value: ownerClientId }
            { name: 'AZURE_AUDIT_COPY_SERVER', value: serverPrincipalId }
          ]
        }
      ]
    }
  }
}
