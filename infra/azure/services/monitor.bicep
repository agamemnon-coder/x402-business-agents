// Azure Monitor for the server: the security log's table and the way into it, and the alarms. cloud/node-host/azure/monitor.ts
// sends the rows and writes what the alarms read; monitor.md beside this says what it does, costs and does not protect.
// TEST MONEY ONLY. The workspace, the server's own log in it, and the share are foundation.bicep's.
//
// API versions, roles, limits: learn.microsoft.com, read 29 Dec 2026. The alarms' queries are in monitor/, one file each, and
// test/azure-monitor-alarms.test.ts asks them of the lines the server really writes.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('The name of the server\'s managed identity (foundation.bicep: purser-server). It may write to this one rule, and reads nothing.')
param serverIdentity string = 'purser-server'
@description('The Log Analytics workspace (foundation.bicep: purser-logs), in the same region.')
param workspaceName string = 'purser-logs'
@description('The storage account of the ledgers\' share (foundation.bicep: purserfiles...), for the warning before it is full. Empty: no such warning.')
param filesAccount string = ''
@description('What the share holds at most, in GiB (foundation.bicep shareQuota).')
param shareGiB int = 32
@secure()
@minLength(6)
@description('Who is told, by e-mail: one address, or several with a comma between them. Not kept in the repository, nor shown in the deployment.')
param tell string
@description('The server\'s own address, https and without a path (ORIGIN). Empty: nobody looks from outside, which is right only while the server takes no visitor from the internet.')
param site string = ''
@description('Seconds between two looks from the same place. Five places look; each look costs 0.0006 euro.')
@allowed([300, 600, 900])
param lookEvery int = 900
@description('What this resource group may cost a month, in the currency of the bill. 0: no budget, for a kind of subscription that Azure keeps none for.')
@minValue(0)
param budgetAMonth int
@description('The first of the month the budget begins in. Azure takes the month that runs or a later one, so a later deployment passes on the one of the first.')
param budgetFrom string = utcNow('yyyy-MM-01')
@description('The short name of the company that the fraud lab attacks. The server leaves it out where it counts invoices: it is sent forged ones every night. Empty: there is no lab.')
param lab string = ''
@description('How long Azure keeps the security log, in days. The first 31 are free; Purser itself keeps a year.')
@minValue(31)
@maxValue(4383)
param keepDays int = 365
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

var role = {
  sendLogs: '3913510d-42f4-4e42-8a64-420c390055eb' // Monitoring Metrics Publisher: all it can do is send
  readLogs: '73c42c96-874c-492b-b04d-ab87d138a893' // Log Analytics Reader
}

resource workspace 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = { name: workspaceName }
resource server 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: serverIdentity }

// ---- The security log: its table, and the one rule that lets rows into it.

var columns = [
  { name: 'TimeGenerated', type: 'datetime' }
  { name: 'At', type: 'datetime' }
  { name: 'Source', type: 'string' }
  { name: 'Event', type: 'string' }
  { name: 'RowId', type: 'long' }
  { name: 'Kind', type: 'string' }
  { name: 'Ip', type: 'string' }
  { name: 'Route', type: 'string' }
  { name: 'Status', type: 'int' }
  { name: 'Company', type: 'string' }
  { name: 'Actor', type: 'string' }
  { name: 'Detail', type: 'dynamic' }
  { name: 'Line', type: 'string' }
]

resource security 'Microsoft.OperationalInsights/workspaces/tables@2025-02-01' = {
  parent: workspace
  name: 'PurserSecurity_CL'
  properties: {
    plan: 'Analytics'
    retentionInDays: 31
    totalRetentionInDays: keepDays
    schema: { name: 'PurserSecurity_CL', columns: columns }
  }
}

// "Direct": the rule has an address of its own on the internet, which takes a Microsoft Entra token and no key. One without a
// public address needs a collection endpoint behind Azure Monitor's private link (monitor.md).
resource intake 'Microsoft.Insights/dataCollectionRules@2024-03-11' = {
  name: 'purser-security-log'
  location: location
  tags: tags
  kind: 'Direct'
  properties: {
    streamDeclarations: { 'Custom-PurserSecurity': { columns: columns } }
    destinations: { logAnalytics: [{ name: 'logs', workspaceResourceId: workspace.id }] }
    dataFlows: [
      {
        streams: ['Custom-PurserSecurity']
        destinations: ['logs']
        transformKql: 'source'
        outputStream: 'Custom-${security.name}'
      }
    ]
  }
}

resource serverSends 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(intake.id, server.id, role.sendLogs)
  scope: intake
  properties: {
    principalId: server.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.sendLogs)
  }
}

// ---- Who is told.

resource owner 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'purser-owner'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'purser'
    enabled: true
    emailReceivers: [
      for (address, i) in split(tell, ','): {
        name: 'owner-${i}'
        emailAddress: trim(address)
        useCommonAlertSchema: true
      }
    ]
  }
}

// ---- The alarms that read the log. They have an identity of their own, so that they do not stop working with the rights of
// whoever deployed them last. It reads this workspace and nothing else.

resource alarms 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'purser-alarms'
  location: location
  tags: tags
}

resource alarmsRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(workspace.id, alarms.id, role.readLogs)
  scope: workspace
  properties: {
    principalId: alarms.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.readLogs)
  }
}

// Severity 1: money may wait, or nothing runs. 2: soon.
// split: an alarm that stands sends nothing more, whatever else happens, until it is over. So each rule has one alarm for each
// value of these columns of its query, and a fault that nobody has repaired yet does not hide the next one. A column here holds a
// word that stays the same for as long as the fault does: a new value is a new alarm. None: there is one server, and one disk.
var rules = [
  {
    name: 'payment-stuck'
    severity: 1
    window: 'PT30M'
    every: 'PT5M'
    split: ['company', 'payment']
    query: loadTextContent('monitor/stuck.kql')
    says: 'A payment stands SUBMITTING for more than 15 minutes: written down before the bank was called, and no answer since. Do not pay it another way: look it up at the bank first, by the request id named here (payment).'
  }
  {
    name: 'ledger-refused'
    severity: 1
    window: 'PT30M'
    every: 'PT5M'
    split: ['company']
    query: loadTextContent('monitor/ledger.kql')
    says: 'A ledger was refused, its file failed, or it could not be read for about ten minutes. That company is not paid for, and whether a payment of it is stuck is not known. "every company": it is the cloud\'s own database. After node_host_file_failed the server needs a restart.'
  }
  {
    name: 'disk-full'
    severity: 1
    window: 'PT15M'
    every: 'PT5M'
    split: []
    query: loadTextContent('monitor/disk.kql')
    says: 'The disk was full when something was to be written. Payments wait and are not made twice. Make the ledgers\' share larger.'
  }
  {
    name: 'no-sign-of-life'
    severity: 1
    window: 'PT15M'
    every: 'PT5M'
    split: []
    query: loadTextContent('monitor/life.kql')
    says: 'The server wrote no line for 15 minutes. It is down, or waits for the lease, or its database does not answer, or the workspace reached its daily limit and takes nothing more: then every other alarm is deaf too.'
  }
  {
    name: 'alarm-keeps-failing'
    severity: 2
    window: 'PT30M'
    every: 'PT15M'
    split: ['company']
    query: loadTextContent('monitor/alarm.kql')
    says: 'The alarm of one company has failed for about ten minutes or longer. It finishes what waits, so that company\'s payments may be late.'
  }
  {
    name: 'nobody-was-told'
    severity: 2
    window: 'PT2H'
    every: 'PT15M'
    split: ['event', 'about']
    query: loadTextContent('monitor/untold.kql')
    says: 'A security alarm did not reach you by Purser\'s own push, or the security log does not reach Azure. Read the security log in Purser.'
  }
  {
    name: 'needs-a-look'
    severity: 2
    window: 'PT2H'
    every: 'PT15M'
    split: ['event', 'about']
    query: loadTextContent('monitor/look.kql')
    says: 'Something is left lying. mail_drop_waits: files in the mail drop for more than an hour, by verdict; not_taken is a clean mail whose invoice is NOT in Purser, and Azure deletes it after 14 days. azure_message_dead: a message was given up. azure_part_not_started: that part of the server is off until the next start. backup_late, backup_drill_late, backup_drill_failed: the backup of the ledgers cannot be relied on, services/backup.md says what each means. defence_late, defence_unread: nobody looked at what Microsoft\'s security services find for more than a day, services/defence.md. infra/azure/services/mail.md and docs/azure.md say what to do.'
  }
]

resource logAlarms 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = [
  for rule in rules: {
    name: 'purser-${rule.name}'
    location: location
    tags: tags
    kind: 'LogAlert'
    identity: { type: 'UserAssigned', userAssignedIdentities: { '${alarms.id}': {} } }
    dependsOn: [alarmsRead]
    properties: {
      displayName: 'Purser: ${rule.name}'
      description: rule.says
      enabled: true
      severity: rule.severity
      scopes: [workspace.id]
      evaluationFrequency: rule.every
      windowSize: rule.window
      criteria: {
        allOf: [
          {
            query: rule.query
            timeAggregation: 'Count'
            dimensions: map(rule.split, column => { name: column, operator: 'Include', values: ['*'] })
            operator: 'GreaterThan'
            threshold: 0
            failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
          }
        ]
      }
      // One message when it begins and one when its lines stay away, not one each time it is looked at.
      autoMitigate: true
      // The platform's table is only there once the first line has come.
      skipQueryValidation: true
      actions: { actionGroups: [owner.id] }
    }
  }
]

// ---- Before the disk is full. Azure measures it once an hour.

resource files 'Microsoft.Storage/storageAccounts@2025-06-01' existing = if (!empty(filesAccount)) {
  name: filesAccount
  resource service 'fileServices' existing = { name: 'default' }
}

resource diskFills 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(filesAccount)) {
  name: 'purser-disk-fills'
  location: 'global'
  tags: tags
  properties: {
    description: 'The ledgers\' share is more than four fifths full. Make it larger before it is full.'
    severity: 2
    enabled: true
    scopes: [files::service.id]
    evaluationFrequency: 'PT1H'
    windowSize: 'PT1H'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'used'
          metricNamespace: 'Microsoft.Storage/storageAccounts/fileServices'
          metricName: 'FileCapacity'
          timeAggregation: 'Average'
          operator: 'GreaterThan'
          // 1024 x 1024 x 1024, four fifths of it.
          threshold: shareGiB * 1073741824 / 5 * 4
        }
      ]
    }
    actions: [{ actionGroupId: owner.id }]
  }
}

// ---- From outside: five places in Europe and beyond ask whether the server is ready. The answer holds one word.

resource insights 'Microsoft.Insights/components@2020-02-02' = if (!empty(site)) {
  name: 'purser-outside'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: workspace.id
    IngestionMode: 'LogAnalytics'
    DisableIpMasking: false
    // The server sends nothing here and is given no key. Left on: Microsoft does not say whether the looks from outside still
    // arrive without it, and if they did not, the alarm below would be silent and look healthy.
    DisableLocalAuth: false
    publicNetworkAccessForIngestion: 'Enabled'
    publicNetworkAccessForQuery: 'Enabled'
  }
}

resource outside 'Microsoft.Insights/webtests@2022-06-15' = if (!empty(site)) {
  name: 'purser-ready'
  location: location
  tags: union(tags, { 'hidden-link:${insights.id}': 'Resource' })
  kind: 'standard'
  properties: {
    SyntheticMonitorId: 'purser-ready'
    Name: 'purser-ready'
    Kind: 'standard'
    Enabled: true
    Frequency: lookEvery
    Timeout: 30
    // A second try before a place says no: one lost packet is no alarm.
    RetryEnabled: true
    Locations: [
      { Id: 'emea-nl-ams-azr' }
      { Id: 'emea-gb-db3-azr' }
      { Id: 'emea-ru-msa-edge' }
      { Id: 'emea-fr-pra-edge' }
      { Id: 'us-va-ash-azr' }
    ]
    Request: { RequestUrl: '${site}/-/ready', HttpVerb: 'GET', FollowRedirects: false, ParseDependentRequests: false }
    ValidationRules: {
      ExpectedHttpStatusCode: 200
      IgnoreHttpStatusCode: false
      SSLCheck: true
      SSLCertRemainingLifetimeCheck: 7
    }
  }
}

resource down 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(site)) {
  name: 'purser-down-from-outside'
  location: 'global'
  tags: tags
  properties: {
    description: 'Three of the five places that look from outside do not get "ready" from the server, or its certificate ends within a week.'
    severity: 1
    enabled: true
    scopes: [outside.id, insights.id]
    evaluationFrequency: 'PT5M'
    // As long as one round of the five places, or a part of them has said nothing in it.
    windowSize: lookEvery == 300 ? 'PT5M' : 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.WebtestLocationAvailabilityCriteria'
      webTestId: outside.id
      componentId: insights.id
      failedLocationCount: 3
    }
    actions: [{ actionGroupId: owner.id }]
  }
}

// ---- What it costs. Azure looks once a day at costs that are 8 to 24 hours old. It tells; it stops nothing.

resource budget 'Microsoft.Consumption/budgets@2024-08-01' = if (budgetAMonth > 0) {
  name: 'purser-azure-month'
  properties: {
    category: 'Cost'
    amount: budgetAMonth
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetFrom }
    notifications: {
      mostOfIt: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: []
        contactGroups: [owner.id]
      }
      allOfIt: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Actual'
        contactEmails: []
        contactGroups: [owner.id]
      }
      itWillBe: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: []
        contactGroups: [owner.id]
      }
    }
  }
}

// ---- The picture: one page for the owner and one for whoever repairs, once in English and once in Dutch. In the portal: Monitor,
// Workbooks, or Workbooks on the workspace. What stands on it is in monitor-board/: page.json (what, where and how large), a file for
// each query, and every word in words.json. Here they are only put together, as test/azure-monitor-board.test.ts does too.
// A workbook costs nothing and holds no figure: each query runs when somebody looks, with the rights of whoever looks (monitor.md).

var asked = {
  now: loadTextContent('monitor-board/now.kql')
  figures: loadTextContent('monitor-board/figures.kql')
  held: loadTextContent('monitor-board/held.kql')
  door: loadTextContent('monitor-board/door.kql')
  lab: loadTextContent('monitor-board/lab.kql')
  hang: loadTextContent('monitor-board/hang.kql')
  engine: loadTextContent('monitor-board/engine.kql')
  beats: loadTextContent('monitor-board/beats.kql')
  outside: loadTextContent('monitor-board/outside.kql')
  nights: loadTextContent('monitor-board/nights.kql')
  parts: loadTextContent('monitor-board/parts.kql')
  faults: loadTextContent('monitor-board/faults.kql')
  strangers: loadTextContent('monitor-board/strangers.kql')
}
var words = loadJsonContent('monitor-board/words.json')
var told = { workspace: workspace.id, group: resourceGroup().id, budget: budgetAMonth > 0 ? 'yes' : 'no', budget_amount: string(budgetAMonth) }

// The queries go in first, each written as it stands between the quotes of a JSON string; then the words, which are in the queries too.
var page = reduce(items(asked), loadTextContent('monitor-board/page.json'), (t, q) => replace(t, '@@${q.key}@@', substring(string([q.value]), 2, max(0, length(string([q.value])) - 4))))

resource board 'Microsoft.Insights/workbooks@2023-06-01' = [
  for language in ['en', 'nl']: {
    // Made from the group and the language alone, so that the next deployment finds the same one and an address that was kept stays right.
    name: guid(resourceGroup().id, 'purser-board', language)
    location: location
    tags: tags
    kind: 'shared'
    properties: {
      displayName: words[language].title
      category: 'workbook'
      sourceId: workspace.id
      version: 'Notebook/1.0'
      serializedData: reduce(items(union(words[language], told)), page, (t, w) => replace(t, '@@${w.key}@@', w.value))
    }
    dependsOn: [security]
  }
]

@description('The server\'s settings for this part, as app.bicep takes them (env).')
output settings array = concat([
  { name: 'AZURE_MONITOR_ENDPOINT', value: intake.properties.endpoints.logsIngestion }
  { name: 'AZURE_MONITOR_RULE', value: intake.properties.immutableId }
  { name: 'AZURE_MONITOR_IDENTITY', value: server.properties.clientId }
], empty(lab) ? [] : [{ name: 'AZURE_MONITOR_LAB', value: lab }])
