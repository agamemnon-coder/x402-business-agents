// What only the owner of the subscription can switch on for `defence`: applied by him with `bash owner.sh defence`, in the Cloud Shell, and by nobody and nothing
// else. The deployment has rights on one group and may change none of this: that is the point of it. infra/azure/services/defence.md says what each does and costs, and
// how to take it away. What the deployment makes itself is services/defence.bicep.
//
//   Defender for Cloud   three plans: Resource Manager (who does what in Azure), Key Vault, and the images in the registry. Not the one for AI: it hears what a
//                        model is asked, and the register of third parties has no row for that (docs/compliance/third-parties.json)
//   who did what         Azure's own activity log goes into the sandbox's workspace
//   a small role         with which the daily look may read findings, and nothing else
//   our own rules        five of Azure Policy, on the one group (rules.json, group.bicep)
//
// API versions, plans: learn.microsoft.com and Microsoft's own built-in policies (github.com/Azure/azure-policy), read 1 Jan 2027.
targetScope = 'subscription'

@description('The group of the sandbox.')
param groupName string = 'purser-azure'
@description('The object id of the app that deploys (purser-github): the two rights it has on the group are no finding.')
param deployment string
@description('Audit: what breaks a rule is only said. Deny: it is refused. owner.sh begins with the first, and asks before the second.')
@allowed(['Audit', 'Deny'])
param refuses string = 'Audit'
@description('Whether Defender\'s own mails go to the owners of the subscription. owner.sh says no where somebody set that up already: this would write over it.')
param mails bool = false

resource group 'Microsoft.Resources/resourceGroups@2024-11-01' existing = { name: groupName }

// ---- Defender for Cloud. One after the other: Azure takes one change of these at a time. Nothing is said of a plan that is not here, and what the owner set for it stays.

resource management 'Microsoft.Security/pricings@2024-01-01' = {
  name: 'Arm'
  properties: { pricingTier: 'Standard', subPlan: 'PerSubscription' }
}
resource vaults 'Microsoft.Security/pricings@2024-01-01' = {
  name: 'KeyVaults'
  dependsOn: [management]
  properties: { pricingTier: 'Standard', subPlan: 'PerKeyVault' }
}
// The images alone: there is no Kubernetes here, so the rest of this plan has nothing to look at and is off.
resource images 'Microsoft.Security/pricings@2024-01-01' = {
  name: 'Containers'
  dependsOn: [vaults]
  properties: {
    pricingTier: 'Standard'
    extensions: [
      { name: 'ContainerRegistriesVulnerabilityAssessments', isEnabled: 'True' }
      { name: 'AgentlessDiscoveryForKubernetes', isEnabled: 'False' }
      { name: 'AgentlessVmScanning', isEnabled: 'False' }
      { name: 'ContainerSensor', isEnabled: 'False' }
    ]
  }
}
resource told 'Microsoft.Security/securityContacts@2023-12-01-preview' = if (mails) {
  name: 'default'
  properties: {
    isEnabled: true
    notificationsByRole: { state: 'On', roles: ['Owner'] }
    notificationsSources: [{ sourceType: 'Alert', minimalSeverity: 'Medium' }]
  }
}

// ---- Who did what in Azure, in the workspace beside the other logs. Microsoft asks nothing for this table.

resource activity 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'purser-who-did-what'
  properties: {
    workspaceId: resourceId(subscription().subscriptionId, groupName, 'Microsoft.OperationalInsights/workspaces', 'purser-logs')
    logs: [
      for category in ['Administrative', 'Security', 'Policy', 'Alert', 'ServiceHealth', 'ResourceHealth']: { category: category, enabled: true }
    ]
  }
}

// ---- The daily look may read findings: of Defender, of Policy and of Microsoft Sentinel. No built-in role has only that. services/defence.bicep gives it, on the one group.

resource readsFindings 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: '6e0c1b52-3f0e-4b57-9a86-5d1c7f2b9a04'
  properties: {
    roleName: 'Purser reads findings'
    description: 'Reads what Defender for Cloud, Azure Policy and Microsoft Sentinel found. Changes nothing, and reads no data, no key and no setting.'
    type: 'CustomRole'
    assignableScopes: [group.id]
    permissions: [
      {
        actions: [
          'Microsoft.Security/assessments/read'
          'Microsoft.PolicyInsights/policyStates/read'
          'Microsoft.PolicyInsights/policyStates/queryResults/read'
          'Microsoft.PolicyInsights/policyStates/summarize/read'
          'Microsoft.SecurityInsights/incidents/read'
          'Microsoft.OperationalInsights/workspaces/read'
        ]
        notActions: []
        dataActions: []
        notDataActions: []
      }
    ]
  }
}

// ---- The rules. Each in words in rules.json; `stays` keeps what is there from being deleted, and the others say or refuse what is made or changed.

var rules = items(loadJsonContent('rules.json'))
var roles = filter(objectKeys(loadJsonContent('roles.json')), k => k != '//')

resource rule 'Microsoft.Authorization/policyDefinitions@2025-03-01' = [
  for r in rules: {
    name: 'purser-${toLower(r.key)}'
    properties: {
      displayName: r.value.title
      description: r.value.says
      policyType: 'Custom'
      mode: r.value.mode
      metadata: { category: 'Purser' }
      parameters: union(
        r.value.how == 'stays' ? {} : { effect: { type: 'String', allowedValues: ['Audit', 'Deny', 'Disabled'], defaultValue: 'Audit' } },
        r.key == 'rights' ? { roles: { type: 'Array' }, deployment: { type: 'String' } } : {}
      )
      policyRule: {
        if: r.value.if
        then: r.value.how == 'stays'
          ? { effect: 'denyAction', details: { actionNames: ['delete'], cascadeBehaviors: { resourceGroup: 'deny' } } }
          : { effect: '[parameters(\'effect\')]' }
      }
    }
  }
]

resource all 'Microsoft.Authorization/policySetDefinitions@2025-03-01' = {
  name: 'purser-defence'
  properties: {
    displayName: 'Purser: the rules of the sandbox'
    description: 'infra/azure/services/defence.md in Purser\'s repository.'
    policyType: 'Custom'
    metadata: { category: 'Purser' }
    parameters: {
      effect: { type: 'String', allowedValues: ['Audit', 'Deny', 'Disabled'], defaultValue: 'Audit' }
      roles: { type: 'Array' }
      deployment: { type: 'String' }
    }
    policyDefinitions: [
      for (r, i) in rules: {
        policyDefinitionReferenceId: r.key
        policyDefinitionId: rule[i].id
        parameters: union(
          r.value.how == 'stays' ? {} : { effect: { value: '[parameters(\'effect\')]' } },
          r.key == 'rights' ? { roles: { value: '[parameters(\'roles\')]' }, deployment: { value: '[parameters(\'deployment\')]' } } : {}
        )
      }
    ]
  }
}

module onTheGroup 'group.bicep' = {
  name: 'purser-defence-group'
  scope: group
  params: { rules: all.id, refuses: refuses, roles: roles, deployment: deployment }
}
