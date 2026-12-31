// Microsoft Sentinel on the workspace of the part `monitor`: seven rules that read the security log Purser sends there and make an
// incident of what one line does not show. Not to be mixed up with Purser's own watch (`npm run sentinel`, docs/security/sentinel.md): that
// one is in Purser and can hold a payment; this one is Azure's, looks from outside, and stops nothing. sentinel.md beside this says what it does and costs.
// TEST MONEY ONLY. The table, the identity of the alarms and who is told are monitor.bicep's.
//
// API versions, limits: learn.microsoft.com, read 31 Dec 2026. The queries are in sentinel/, one file each, and what each rule is called in
// sentinel/rules.json; test/azure-sentinel.test.ts asks them of rows the server's own code wrote, each with an honest twin that has to stay silent.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('The Log Analytics workspace (foundation.bicep: purser-logs). Everything that comes into it is counted by Microsoft Sentinel from now on.')
param workspaceName string = 'purser-logs'
@description('The identity the alarms read with (monitor.bicep: purser-alarms).')
param alarmsIdentity string = 'purser-alarms'
@description('Who is told (monitor.bicep: purser-owner).')
param actionGroup string = 'purser-owner'
@description('The server\'s own address, https and without a path: an incident links to the page in Purser.')
param site string
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
}

resource workspace 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = { name: workspaceName }
resource alarms 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = { name: alarmsIdentity }
resource owner 'Microsoft.Insights/actionGroups@2023-01-01' existing = { name: actionGroup }

resource on 'Microsoft.SecurityInsights/onboardingStates@2025-09-01' = {
  scope: workspace
  name: 'default'
  properties: {}
}

var asked = {
  guessed: loadTextContent('sentinel/guessed.kql')
  account: loadTextContent('sentinel/account.kql')
  places: loadTextContent('sentinel/places.kql')
  key: loadTextContent('sentinel/key.kql')
  decoy: loadTextContent('sentinel/decoy.kql')
  control: loadTextContent('sentinel/control.kql')
  companies: loadTextContent('sentinel/companies.kql')
}
var rules = items(loadJsonContent('sentinel/rules.json'))

resource rule 'Microsoft.SecurityInsights/alertRules@2025-09-01' = [
  for r in rules: {
    scope: workspace
    name: guid(workspace.id, 'purser', r.key)
    kind: 'Scheduled'
    dependsOn: [on]
    properties: {
      displayName: 'Purser: ${r.value.title}'
      description: 'It tells and stops nothing. What it looks for, and what it does not see: infra/azure/services/sentinel.md in Purser\'s repository.'
      enabled: true
      severity: r.value.severity
      tactics: r.value.tactics
      techniques: r.value.techniques
      // The network without its /24: Microsoft Sentinel takes an address there. Page: where in Purser a person looks.
      query: '${trim(asked[r.key])}\n| extend Address = tostring(split(Ip, \'/\')[0]), Page = \'${site}${r.value.page}\''
      queryFrequency: r.value.every
      queryPeriod: r.value.back
      triggerOperator: 'GreaterThan'
      triggerThreshold: 0
      suppressionEnabled: false
      suppressionDuration: 'PT5H'
      // Each row of the answer is one thing that happened.
      eventGroupingSettings: { aggregationKind: 'AlertPerResult' }
      entityMappings: [
        { entityType: 'Account', fieldMappings: [{ identifier: 'Name', columnName: 'Who' }] }
        { entityType: 'IP', fieldMappings: [{ identifier: 'Address', columnName: 'Address' }] }
        { entityType: 'URL', fieldMappings: [{ identifier: 'Url', columnName: 'Page' }] }
      ]
      customDetails: { Company: 'Company', Network: 'Ip' }
      alertDetailsOverride: { alertDescriptionFormat: '{{nl}}\n\n{{en}}' }
      // What goes on is one incident for a day, not one each time it is looked at.
      incidentConfiguration: {
        createIncident: true
        groupingConfiguration: {
          enabled: true
          reopenClosedIncident: false
          lookbackDuration: 'P1D'
          matchingMethod: 'Selected'
          groupByEntities: ['Account', 'IP']
          groupByAlertDetails: []
          groupByCustomDetails: ['Company']
        }
      }
    }
  }
]

// The one thing that happens by itself: an e-mail for each new incident, to whom the other alarms go. No playbook and no automation rule.
resource mail 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = {
  name: 'purser-incident'
  location: location
  tags: tags
  kind: 'LogAlert'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${alarms.id}': {} } }
  dependsOn: [on]
  properties: {
    displayName: 'Purser: a new incident in Microsoft Sentinel'
    description: 'Microsoft Sentinel put something together from Purser\'s security log. Its name is below; the incident says what happened and what to do, in Dutch and in English. It has stopped nothing.'
    enabled: true
    severity: 1
    scopes: [workspace.id]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT1H'
    criteria: {
      allOf: [
        {
          query: loadTextContent('sentinel/mail.kql')
          timeAggregation: 'Count'
          dimensions: map(['Incident', 'Title', 'Severity'], column => { name: column, operator: 'Include', values: ['*'] })
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
        }
      ]
    }
    autoMitigate: true
    // The table is only there once there was an incident.
    skipQueryValidation: true
    actions: { actionGroups: [owner.id] }
  }
}
