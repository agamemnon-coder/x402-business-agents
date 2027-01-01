// The part of owner.bicep that stands on the one group: its rules, what Defender raises handed to the workspace, and a mail when Azure itself has a fault.
// Applied with owner.bicep, by the owner of the subscription.
param rules string
param refuses string
param roles array
param deployment string
param location string = resourceGroup().location
param tags object = {
  app: 'purser-cloud'
  purpose: 'sandbox, test money only'
  source: 'infra/azure'
  part: 'defence'
}

resource workspace 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = { name: 'purser-logs' }
resource owner 'Microsoft.Insights/actionGroups@2023-01-01' existing = { name: 'purser-owner' }

resource stand 'Microsoft.Authorization/policyAssignments@2025-03-01' = {
  name: 'purser-defence'
  properties: {
    displayName: 'Purser: the rules of the sandbox'
    policyDefinitionId: rules
    enforcementMode: 'Default'
    parameters: { effect: { value: refuses }, roles: { value: roles }, deployment: { value: deployment } }
    nonComplianceMessages: [{ message: 'This breaks a rule of the sandbox. Which one, and the way round for its owner: infra/azure/services/defence.md.' }]
  }
}

// Every alert of Defender, about the whole subscription, into the table that a rule of Microsoft Sentinel reads (services/defence/alert.kql).
resource alerts 'Microsoft.Security/automations@2023-12-01-preview' = {
  name: 'purser-defender-alerts'
  location: location
  tags: tags
  properties: {
    description: 'Each alert of Microsoft Defender for Cloud goes into the workspace of the sandbox.'
    isEnabled: true
    scopes: [{ description: 'the subscription', scopePath: subscription().id }]
    sources: [
      {
        eventSource: 'Alerts'
        ruleSets: [
          for severity in ['high', 'medium', 'low', 'informational']: {
            rules: [{ propertyJPath: 'Severity', propertyType: 'String', expectedValue: severity, operator: 'Equals' }]
          }
        ]
      }
    ]
    actions: [{ actionType: 'Workspace', workspaceResourceId: workspace.id }]
  }
}

// When it is Azure that has a fault, in this region or everywhere, and not Purser: a mail to whom the other alarms go.
resource azureHasAFault 'Microsoft.Insights/activityLogAlerts@2020-10-01' = {
  name: 'purser-azure-has-a-fault'
  location: 'global'
  tags: tags
  properties: {
    description: 'Microsoft says that a service of Azure has a fault, will be worked on, or needs something done, in the region of the sandbox or everywhere.'
    enabled: true
    scopes: [subscription().id]
    condition: {
      allOf: [
        { field: 'category', equals: 'ServiceHealth' }
        { field: 'properties.impactedServices[*].ImpactedRegions[*].RegionName', containsAny: ['Sweden Central', 'Global'] }
      ]
    }
    actions: { actionGroups: [{ actionGroupId: owner.id }] }
  }
}
