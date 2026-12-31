// Who administers the database of the audit logs' copy: the identity that only the job of auditCopy-job.bicep has. A part of
// auditCopy-database.bicep, not applied by itself.
param serverName string
@description('The object id of that identity.')
param principalId string
param principalName string

resource server 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' existing = { name: serverName }

resource administrator 'Microsoft.DBforPostgreSQL/flexibleServers/administrators@2025-08-01' = {
  parent: server
  name: principalId
  properties: { principalName: principalName, principalType: 'ServicePrincipal', tenantId: tenant().tenantId }
}
