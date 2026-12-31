// The second copy of each company's audit log (cloud/node-host/azure/auditCopy.ts): where it is kept, one of two. auditCopy.md says
// what it does, costs and does not protect. TEST MONEY ONLY.
//
//   file       files that only grow, in the storage account that is there already (auditCopy-files.bicep). The usual one
//   database   a small PostgreSQL of its own (auditCopy-database.bicep)
//
// A module of parts.bicep, off until it is asked for.
param location string = resourceGroup().location
@description('Where the copy is kept. Another place begins with an empty copy, which is filled from the ledgers as they are then: auditCopy.md.')
@allowed(['file', 'database'])
param store string = 'file'
@description('The sandbox\'s network, for the database.')
param networkName string = 'purser-network'
@description('The storage account of the lease and the backups (foundation.bicep), for the files. It answers the apps\' own subnet and nobody else.')
param blobsAccount string
@description('The registry the job\'s image is in.')
param registryName string
@description('The server\'s managed identity: its name.')
param serverIdentity string
@description('The setup image, by its digest: the job\'s program is in it.')
param image string
@description('The environment of the server and the jobs.')
param environmentName string
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

module files 'auditCopy-files.bicep' = if (store == 'file') {
  name: 'part-audit-copy-files'
  params: {
    location: location
    tags: tags
    blobsAccount: blobsAccount
    registryName: registryName
    serverIdentity: serverIdentity
    image: image
    environmentName: environmentName
  }
}

module database 'auditCopy-database.bicep' = if (store == 'database') {
  name: 'part-audit-copy-database'
  params: {
    location: location
    tags: tags
    networkName: networkName
    registryName: registryName
    serverIdentity: serverIdentity
    image: image
    environmentName: environmentName
  }
}

@description('The server\'s two settings. None is a secret.')
output settings array = files.?outputs.settings ?? database.?outputs.settings ?? []
