// The parts beside the server, each a module in services/ and each off unless its name is in `on`: AZURE_PARTS in the GitHub
// environment "azure" (parts.json has the list, with the prices; docs/azure.md says how). With none on this is not applied at all.
// deploy.sh applies it while the server that runs still runs: whatever is refused here stops nothing. It hands the two outputs
// to app.bicep. A part gives the server's identity its rights itself, in its own module, so the server has those of the parts
// that are on; what is left behind by one that is switched off, the step "rights" of deploy.sh takes away.
//
// A new part: a module in services/, its block here, its settings in the outputs, its line in parts.json.
import { namesOf, tags } from 'shared.bicep'

@description('The names of the parts that are on.')
param on array
@description('What each part has to be told, by its name (AZURE_PARTS_VALUES): identifiers and addresses, no key and no person. deploy.sh looked at it before.')
param values object
@secure()
@description('Who gets the monitor\'s e-mails: taken out of the values, so that no deployment shows it. While that part is off, deploy.sh gives an address that is nobody\'s.')
param tell string
@description('Whether the whole internet may reach the server. Only then does Azure Monitor look at it from outside.')
param open bool
@description('The setup image, by its digest, for the jobs of the fraud lab, of the audit logs\' copy, of the backup and of the look at Microsoft\'s findings. Empty while all of them are off.')
param setupImage string = ''
param location string = resourceGroup().location

var names = namesOf(uniqueString(resourceGroup().id))

resource network 'Microsoft.Network/virtualNetworks@2025-01-01' existing = {
  name: names.network
  resource apps 'subnets' existing = { name: 'apps' }
}
resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = { name: names.environment }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: names.server }
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = {
  name: names.vault
  resource word 'secrets' existing = if (contains(on, 'events')) { name: 'azure-events-state' }
}

// A value that is asked for here is never missing from one that is on: deploy.sh refuses that, and an empty one is refused by the
// part's own template. A part that is off is given what its template would take all the same: Azure may look at that too, and does
// not say. These name nothing and nobody.
var nothing = {
  id: '00000000-0000-0000-0000-000000000000'
  digest: '0000000000000000000000000000000000000000000000000000000000000000'
}
module monitor 'services/monitor.bicep' = if (contains(on, 'monitor')) {
  name: 'part-monitor'
  params: {
    location: location
    tags: union(tags, { part: 'monitor' })
    serverIdentity: names.server
    workspaceName: names.logs
    filesAccount: names.files
    tell: tell
    budgetAMonth: values.?monitor.?budgetAMonth ?? 1
    budgetFrom: values.?monitor.?budgetFrom ?? '2027-01-01'
    site: open ? 'https://${names.app}.${environment.properties.defaultDomain}' : ''
    lab: contains(on, 'fraudlab') ? values.?fraudlab.?company ?? '' : ''
  }
}

module sentinel 'services/sentinel.bicep' = if (contains(on, 'sentinel')) {
  name: 'part-sentinel'
  dependsOn: [monitor] // its table, its identity and who is told are that one's
  params: {
    location: location
    tags: union(tags, { part: 'sentinel' })
    workspaceName: names.logs
    site: 'https://${names.app}.${environment.properties.defaultDomain}'
  }
}

module backup 'services/backup.bicep' = if (contains(on, 'backup')) {
  name: 'part-backup'
  params: {
    location: location
    tags: union(tags, { part: 'backup' })
    blobsAccount: names.blobs
    registryName: names.registry
    serverIdentity: names.server
    image: setupImage
    environmentName: names.environment
  }
}

module defence 'services/defence.bicep' = if (contains(on, 'defence')) {
  name: 'part-defence'
  dependsOn: [sentinel, backup] // its rules stand on the first, and what it copies is the second's
  params: {
    location: location
    tags: union(tags, { part: 'defence' })
    blobsAccount: names.blobs
    registryName: names.registry
    workspaceName: names.logs
    serverIdentity: names.server
    image: setupImage
    environmentName: names.environment
    outside: values.?defence.?outside ?? true
    backups: contains(on, 'backup')
    outsideVault: names.outside
    site: 'https://${names.app}.${environment.properties.defaultDomain}'
  }
}

module readers 'services/readers.bicep' = if (contains(on, 'readers')) {
  name: 'part-readers'
  params: {
    location: location
    tags: union(tags, { part: 'readers' })
    read: values.?readers.?read ?? {}
    review: values.?readers.?review ?? {}
    usdPer1000Pages: values.?readers.?usdPer1000Pages ?? 1
    scan: values.?readers.?scan ?? 'review review'
    deploymentType: values.?readers.?deploymentType ?? 'DataZoneStandard'
    appsSubnetId: network::apps.id
    from: values.?readers.?from ?? []
    evaluator: values.?readers.?evaluator ?? ''
    serverPrincipalId: server.properties.principalId
    serverClientId: server.properties.clientId
  }
}

module ask 'services/ask.bicep' = if (contains(on, 'ask')) {
  name: 'part-ask'
  dependsOn: [readers] // Azure takes one change of an account at a time
  params: {
    location: location
    tags: union(tags, { part: 'ask' })
    model: values.?ask.?model ?? {}
    dayUsd: values.?ask.?dayUsd ?? 1
    deploymentType: values.?ask.?deploymentType ?? 'DataZoneStandard'
    shared: contains(on, 'readers')
    appsSubnetId: network::apps.id
    serverPrincipalId: server.properties.principalId
    serverClientId: server.properties.clientId
  }
}

module speech 'services/speech.bicep' = if (contains(on, 'speech')) {
  name: 'part-speech'
  params: {
    location: values.?speech.?region ?? 'swedencentral'
    tags: union(tags, { part: 'speech' })
    subnetId: network::apps.id
    openNetwork: values.?speech.?openNetwork ?? false
    dayCents: values.?speech.?dayCents ?? 100
    serverPrincipalId: server.properties.principalId
    serverClientId: server.properties.clientId
  }
}

module shield 'services/shield.bicep' = if (contains(on, 'shield')) {
  name: 'part-shield'
  params: {
    location: location
    tags: union(tags, { part: 'shield' })
    subnetId: network::apps.id
    serverPrincipalId: server.properties.principalId
  }
}

module translate 'services/translate.bicep' = if (contains(on, 'translate')) {
  name: 'part-translate'
  params: {
    tags: union(tags, { part: 'translate' })
    serverPrincipalId: server.properties.principalId
  }
}

module mail 'services/mail.bicep' = if (contains(on, 'mail')) {
  name: 'part-mail'
  params: {
    location: location
    tags: union(tags, { part: 'mail' })
    serverIdentity: names.server
    appsSubnetId: network::apps.id
    droppers: values.?mail.?droppers ?? []
    dropFrom: values.?mail.?dropFrom ?? []
  }
}

module m365 'services/m365.bicep' = if (contains(on, 'm365')) {
  name: 'part-m365'
  params: {
    directory: values.?m365.?directory ?? (contains(on, 'm365') ? '' : nothing.id)
    clientId: values.?m365.?clientId ?? (contains(on, 'm365') ? '' : nothing.id)
    proof: values.?m365.?proof ?? (contains(on, 'm365') ? '' : 'secret')
    serverId: server.id
    serverClientId: server.properties.clientId
    serverPrincipalId: server.properties.principalId
    vaultName: names.vault
  }
}

module events 'services/events.bicep' = if (contains(on, 'events')) {
  name: 'part-events'
  dependsOn: [mail] // its queue is in that one's namespace
  params: {
    location: location
    tags: union(tags, { part: 'events' })
    serverIdentity: names.server
    logsName: names.logs
    stateDigests: values.?events.?stateDigests ?? (contains(on, 'events') ? [] : [nothing.digest])
    alwaysReady: values.?events.?alwaysReady ?? 0
  }
}

module teams 'services/teams.bicep' = if (contains(on, 'teams')) {
  name: 'part-teams'
  params: {
    directory: values.?teams.?directory ?? (contains(on, 'teams') ? '' : nothing.id)
    clientId: values.?teams.?clientId ?? (contains(on, 'teams') ? '' : nothing.id)
    proof: values.?teams.?proof ?? (contains(on, 'teams') ? '' : 'secret')
    messages: values.?teams.?messages ?? true
    botLocation: values.?teams.?where ?? 'westeurope'
    botName: 'purser-${uniqueString(resourceGroup().id)}'
    host: '${names.app}.${environment.properties.defaultDomain}'
    serverId: server.id
    serverClientId: server.properties.clientId
    serverPrincipalId: server.properties.principalId
    vaultName: names.vault
  }
}

module fraudlab 'services/fraudLab.bicep' = if (contains(on, 'fraudlab')) {
  name: 'part-fraudlab'
  params: {
    location: location
    tags: union(tags, { part: 'fraudlab' })
    blobsAccount: names.blobs
    registryName: names.registry
    vaultName: names.vault
    serverIdentity: names.server
    image: setupImage
    environmentName: names.environment
    host: '${names.app}.${environment.properties.defaultDomain}'
    company: values.?fraudlab.?company ?? (contains(on, 'fraudlab') ? '' : 'nobody')
    invoices: values.?fraudlab.?invoices ?? 20
    costCents: values.?fraudlab.?costCents ?? 0
  }
}

module load 'services/load.bicep' = if (contains(on, 'load')) {
  name: 'part-load'
  params: {
    location: location
    tags: union(tags, { part: 'load' })
    vaultName: names.vault
  }
}

module auditCopy 'services/auditCopy.bicep' = if (contains(on, 'auditCopy')) {
  name: 'part-audit-copy'
  params: {
    location: location
    tags: union(tags, { part: 'auditCopy' })
    store: values.?auditCopy.?store ?? 'file'
    networkName: names.network
    blobsAccount: names.blobs
    registryName: names.registry
    serverIdentity: names.server
    image: setupImage
    environmentName: names.environment
  }
}

module evidence 'services/evidence.bicep' = if (contains(on, 'evidence')) {
  name: 'part-evidence'
  params: {
    location: location
    tags: union(tags, { part: 'evidence' })
    serverPrincipalId: server.properties.principalId
    serverClientId: server.properties.clientId
    administratorId: values.?evidence.?administrator ?? (contains(on, 'evidence') ? '' : nothing.id)
  }
}

@description('The server\'s settings of these parts, for app.bicep. A secret is only named here, by secretRef.')
output settings array = concat(
  // The two that stand beside the server, which it asks nothing: named for its page about the sandbox alone.
  empty(intersection(on, ['sentinel', 'load'])) ? [] : [{ name: 'AZURE_BESIDE', value: join(intersection(on, ['sentinel', 'load']), ' ') }],
  monitor.?outputs.settings ?? [],
  backup.?outputs.settings ?? [],
  defence.?outputs.settings ?? [],
  readers.?outputs.settings ?? [],
  ask.?outputs.settings ?? [],
  speech.?outputs.settings ?? [],
  contains(on, 'shield')
    ? [
        { name: 'AZURE_SHIELD_ENDPOINT', value: shield!.outputs.endpoint }
        { name: 'AZURE_SHIELD_IDENTITY', value: server.properties.clientId }
      ]
    : [],
  contains(on, 'translate')
    ? [
        { name: 'AZURE_TRANSLATE_RESOURCE', value: translate!.outputs.resource }
        { name: 'AZURE_TRANSLATE_IDENTITY', value: server.properties.clientId }
        { name: 'AZURE_TRANSLATE_CHARACTERS', value: string(values.?translate.?characters ?? 200000) }
        { name: 'AZURE_TRANSLATE_CENTS', value: string(values.?translate.?costCents ?? 200) }
      ]
    : [],
  fraudlab.?outputs.settings ?? [],
  auditCopy.?outputs.settings ?? [],
  evidence.?outputs.settings ?? [],
  mail.?outputs.settings ?? [],
  contains(on, 'mail') ? [{ name: 'AZURE_MAIL_DOMAIN', value: values.?mail.?domain ?? 'mail.invalid' }] : [],
  m365.?outputs.env ?? [],
  events.?outputs.settings ?? [],
  contains(on, 'events') ? [{ name: 'AZURE_EVENTS_STATE', secretRef: 'azure-events-state' }] : [],
  teams.?outputs.env ?? [],
  // No service of Azure's: these four are a switch in the server.
  contains(on, 'copilot') ? [{ name: 'PURSER_AZURE_COPILOT', value: 'on' }] : [],
  contains(on, 'about') ? [{ name: 'AZURE_ABOUT_PAGE', value: 'on' }] : [],
  contains(on, 'live')
    ? [
        { name: 'AZURE_LIVE_COMPANY', value: values.?live.?company ?? '' }
        { name: 'AZURE_LIVE_DAY', value: string(values.?live.?day ?? 40) }
      ]
    : [],
  contains(on, 'openCompany')
    ? [
        { name: 'AZURE_OPEN_COMPANY', value: values.?openCompany.?company ?? '' }
        { name: 'AZURE_OPEN_DAY', value: string(values.?openCompany.?day ?? 12) }
      ]
    : [],
  empty(values.?companies ?? []) ? [] : [{ name: 'PURSER_AZURE_MADE_UP_COMPANIES', value: join(values.companies, ',') }]
)
@description('Where those secrets lie in the vault, each with its version. Never a value.')
output secrets array = concat(
  m365.?outputs.secrets ?? [],
  teams.?outputs.secrets ?? [],
  contains(on, 'events')
    ? [{ name: 'azure-events-state', keyVaultUrl: vault::word!.properties.secretUriWithVersion, identity: server.id }]
    : []
)
