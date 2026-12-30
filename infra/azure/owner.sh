#!/usr/bin/env bash
# What only the owner of the subscription can do for the parts of the Azure sandbox (docs/azure.md, "The parts"), each as one
# word, in the Cloud Shell of the portal (the button >_ at the top; choose Bash):
#   bash owner.sh look             changes nothing: which kind of subscription it is, and whether it may have what the parts ask for
#   bash owner.sh ready            the kinds of service, and the one small right that `mail` needs
#   bash owner.sh values           asks who gets the e-mails, and prints what goes in AZURE_PARTS_VALUES
#   bash owner.sh register m365    makes Purser's registration for Outlook, OneDrive and SharePoint, or brings it up to date
#   bash owner.sh register teams   the same for Purser in Teams
#   bash owner.sh word             makes the word for `events` in the vault, and says that it is there
#   bash owner.sh secret <name>    puts a secret in the vault; you paste it, and it is not shown
# Each may be given again: what is there already stays. It deploys nothing and takes nothing away but what it opened itself: the
# vault lets this one shell in for as long as the command runs. No secret is printed, and none is given as an argument.
set -euo pipefail
umask 077

GROUP=purser-azure
SECRETS=(m365-client-secret teams-client-secret azure-events-state fraud-lab-key)
KINDS=(App BotService CognitiveServices ConfidentialLedger Consumption ContainerRegistry ContainerService DBforPostgreSQL EventGrid Insights KeyVault ManagedIdentity Network OperationalInsights Security ServiceBus Storage Web)
POLL=${POLL_SECONDS:-10}
TRIES=${OWNER_TRIES:-30}
WORK=$(mktemp -d)
OPENED="" RIGHT="" VAULT=""

say() { echo "$*" >&2; }
stop() { say "STOPPED: $*"; exit 1; }
# Whatever happens, the vault is shut again and the right on it goes.
shut() {
  local code=$?
  set +e
  if [ -n "$OPENED" ]; then
    az keyvault network-rule remove --name "$VAULT" --ip-address "$OPENED" -o none 2> /dev/null && say "The vault is shut again." || say "LOOK: the vault may still let $OPENED in. Portal, the vault, Networking: take it out. The next deployment does it too."
  fi
  if [ -n "$RIGHT" ]; then az role assignment delete --ids "$RIGHT" -o none 2> /dev/null || say "LOOK: you may still have Key Vault Secrets Officer on the vault. Portal, the vault, Access control: take it away."; fi
  rm -rf "$WORK"
  exit "$code"
}
trap shut EXIT

group() { az group show --name "$GROUP" --query id -o tsv 2> /dev/null || stop "there is no group $GROUP in this subscription. Is the right subscription chosen? See: az account list -o table"; }
me() { az ad signed-in-user show --query id -o tsv; }

# Only asks. What a new subscription, or one that runs on credit, is refused is better known before a run than in one.
look() {
  local sub kind region k off=()
  group > /dev/null
  sub=$(az account show --query id -o tsv)
  region=$(az group show --name "$GROUP" --query location -o tsv)
  kind=$(az rest --method get --url "https://management.azure.com/subscriptions/$sub?api-version=2022-12-01" --query subscriptionPolicies.quotaId -o tsv 2> /dev/null || true)
  say "Kind of subscription: ${kind:-not told}"
  for k in "${KINDS[@]}"; do [ "$(az provider show --namespace "Microsoft.$k" --query registrationState -o tsv 2> /dev/null)" = Registered ] || off+=("$k"); done
  if [ "${#off[@]}" = 0 ]; then say "Kinds of service: all on"; else say "Kinds of service, not on yet: ${off[*]} (bash owner.sh ready)"; fi
  # For auditCopy: the one size of database it asks for (infra/azure/services/auditCopy.bicep).
  if ! az postgres flexible-server list-skus --location "$region" -o json > "$WORK/sizes" 2> "$WORK/error"; then say "Database for auditCopy: Azure did not say. $(head -c 300 "$WORK/error")"
  elif grep -qi '"Standard_B1ms"' "$WORK/sizes"; then say "Database for auditCopy: Standard_B1ms is offered in $region"
  else say "Database for auditCopy: Standard_B1ms is NOT offered to this subscription in $region. Leave auditCopy off"; fi
}

ready() {
  local sub app k scope role="Purser mail scanner"
  group > /dev/null
  for k in "${KINDS[@]}"; do az provider register --namespace "Microsoft.$k" -o none; done
  say "The ${#KINDS[@]} kinds of service are asked for. Azure takes some minutes for them."
  for k in "${KINDS[@]}"; do az provider register --namespace "Microsoft.$k" --wait -o none; done
  say "They are on."
  sub=$(az account show --query id -o tsv) scope="/subscriptions/$sub"
  app=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
  [[ "$app" =~ ^[0-9a-f-]{36}$ ]] || stop "there is not exactly one app called purser-github"
  if [ -z "$(az role definition list --name "$role" --query "[].id" -o tsv)" ]; then
    az role definition create -o none --role-definition "$(jq -nc --arg n "$role" --arg s "$scope" '{ Name: $n, IsCustom: true, Description: "Reads and makes the scanner of Defender for Storage. Nothing else.", Actions: ["Microsoft.Security/datascanners/read", "Microsoft.Security/datascanners/write"], AssignableScopes: [$s] }')"
  fi
  # A role that was just made is not known everywhere at once.
  for ((k = 1; k <= TRIES; k++)); do
    if [ -n "$(az role assignment list --assignee "$app" --scope "$scope" --query "[?roleDefinitionName=='$role'].id" -o tsv)" ]; then say "The deployment may make the mail's scanner, and nothing else on the subscription."; return 0; fi
    az role assignment create --role "$role" --scope "$scope" --assignee-object-id "$app" --assignee-principal-type ServicePrincipal -o none 2> "$WORK/error" || sleep "$POLL"
  done
  cat "$WORK/error" >&2
  stop "the role \"$role\" could not be given"
}

# The vault with the server's secrets. With the part `vault` there are two in the group: the other one holds the key that wraps them,
# and nothing is ever put there (infra/azure/foundation.bicep).
the_vault() { az keyvault list --resource-group "$GROUP" --query "[].id" -o tsv | { grep -v '/purser-kek-[^/]*$' || true; }; }

# The vault of the server, open for this shell alone, until the end of the command.
open_vault() {
  local who id n
  id=$(the_vault)
  [ "$(grep -c . <<< "$id")" = 1 ] || stop "there is not exactly one vault for the secrets in $GROUP. The first start makes it"
  VAULT=${id##*/}
  who=$(me)
  if [ -z "$(az role assignment list --assignee "$who" --scope "$id" --query "[?roleDefinitionName=='Key Vault Secrets Officer'].id" -o tsv)" ]; then
    RIGHT=$(az role assignment create --role "Key Vault Secrets Officer" --scope "$id" --assignee-object-id "$who" --assignee-principal-type User --query id -o tsv)
  fi
  say "Opening the vault for this shell. A new right takes a minute or more to work."
  for ((n = 1; n <= TRIES; n++)); do
    if az keyvault secret list --vault-name "$VAULT" --query "[].name" -o tsv > "$WORK/names" 2> "$WORK/error"; then return 0; fi
    # The vault says itself which address asked, so no other site has to be asked for it.
    if [ -z "$OPENED" ] && OPENED=$(grep -oE 'Client address: ([0-9]{1,3}\.){3}[0-9]{1,3}' "$WORK/error" | grep -oE '[0-9.]+$'); then
      az keyvault network-rule add --name "$VAULT" --ip-address "$OPENED" -o none
    fi
    sleep "$POLL"
  done
  cat "$WORK/error" >&2
  stop "the vault did not let this shell in"
}
is_there() { grep -qxF -- "$1" "$WORK/names"; }
# From a file of this user alone: an argument can be seen in the list of processes.
put() { az keyvault secret set --vault-name "$VAULT" --name "$1" --file "$2" --encoding utf-8 -o none; }

word() {
  open_vault
  if ! is_there azure-events-state; then
    openssl rand -base64 32 | tr -d '\n' > "$WORK/word"
    put azure-events-state "$WORK/word"
  fi
  say "The word for \`events\` is in the vault. Now give: bash owner.sh values"
}

secret() {
  local name=${1:-} value
  [[ " ${SECRETS[*]} " == *" $name "* ]] || stop "which one? One of: ${SECRETS[*]}"
  [ "$name" != azure-events-state ] || stop "that one is made here: bash owner.sh word"
  read -rsp "Paste the secret for $name (it is not shown) and press Enter: " value; say ""
  value=${value//[$'\t\r\n ']/}
  [ "${#value}" -ge 16 ] || stop "that is too short for a secret; nothing was changed"
  # Entra shows an id beside the value, and it is easily taken for it.
  [[ ! "$value" =~ ^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$ ]] || stop "that is an id and not the secret itself: in Entra copy the column Value. Nothing was changed"
  open_vault
  printf %s "$value" > "$WORK/value"
  put "$name" "$WORK/value"
  say "$name is in the vault."
}

# A registration in this subscription's own directory: then the server proves who it is with its own identity, and there is no
# secret that can leak or end. In another directory Microsoft does not allow that: follow the page of the part by hand there.
GRAPH=https://graph.microsoft.com/v1.0
graph() { local method=$1 path=$2; shift 2; az rest --method "$method" --url "$GRAPH/$path" --headers Content-Type=application/json "$@"; }
app_called() { az ad app list --filter "displayName eq '$1'" --query "[?displayName=='$1'].appId" -o tsv; }

register() {
  local part=${1:-} name back host app object tenant server person scopes scope graph_person grant uri id
  case $part in
    m365) name=Purser back=/v1/m365/callback ;;
    teams) name="Purser for Teams" back=/v1/teams/callback ;;
    *) stop "which one? m365 or teams" ;;
  esac
  id=$(group)
  host=$(az rest --method get --url "https://management.azure.com$id/providers/Microsoft.App/containerApps/purser?api-version=2025-07-01" --query properties.configuration.ingress.fqdn -o tsv)
  [[ "$host" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || stop "the server has no address yet; the first start gives it one"
  tenant=$(az account show --query tenantId -o tsv)
  server=$(az identity show --resource-group "$GROUP" --name purser-server --query principalId -o tsv)
  app=$(app_called "$name")
  case $(grep -c . <<< "$app") in
    0) app=$(az ad app create --display-name "$name" --sign-in-audience AzureADMyOrg --query appId -o tsv); say "Registration $name: made" ;;
    1) say "Registration $name: it is there, and is brought up to date" ;;
    *) stop "there is more than one registration called $name: remove those that are not Purser's in the portal, Entra ID, App registrations" ;;
  esac
  object=$(az ad app show --id "$app" --query id -o tsv)
  person=$(az ad sp list --filter "appId eq '$app'" --query "[].id" -o tsv)
  [ -n "$person" ] || person=$(az ad sp create --id "$app" --query id -o tsv)
  # Where the browser comes back, and nothing beside it: no implicit grant, no public client.
  jq -n --arg back "https://$host$back" '{ web: { redirectUris: [$back], implicitGrantSettings: { enableAccessTokenIssuance: false, enableIdTokenIssuance: false } }, isFallbackPublicClient: false }' > "$WORK/web.json"
  graph patch "applications/$object" --body "@$WORK/web.json" -o none
  if [ -z "$(az ad app federated-credential list --id "$app" --query "[?subject=='$server'].name" -o tsv)" ]; then
    jq -n --arg issuer "https://login.microsoftonline.com/$tenant/v2.0" --arg server "$server" '{ name: "purser-server", issuer: $issuer, subject: $server, audiences: ["api://AzureADTokenExchange"] }' > "$WORK/proof.json"
    az ad app federated-credential create --id "$app" --parameters "@$WORK/proof.json" -o none
  fi
  if [ "$part" = m365 ]; then
    # Exactly what infra/azure/services/m365.md names, on behalf of a person who signs in. The ids are asked of Microsoft Graph itself.
    scopes='["openid","profile","offline_access","Mail.Read","Files.ReadWrite.AppFolder","Sites.Selected"]'
    az ad sp show --id 00000003-0000-0000-c000-000000000000 -o json > "$WORK/graph.json"
    jq --argjson want "$scopes" '[.oauth2PermissionScopes[] | select(.value as $v | $want | index($v)) | { id, type: "Scope" }] | if length == ($want | length) then { requiredResourceAccess: [{ resourceAppId: "00000003-0000-0000-c000-000000000000", resourceAccess: . }] } else error("a permission is not on the list") end' "$WORK/graph.json" > "$WORK/access.json" || stop "Microsoft Graph does not know one of the permissions"
    graph patch "applications/$object" --body "@$WORK/access.json" -o none
    graph_person=$(jq -r .id "$WORK/graph.json") scope=$(jq -r 'join(" ")' <<< "$scopes")
    grant=$(graph get "oauth2PermissionGrants?\$filter=clientId%20eq%20'$person'%20and%20resourceId%20eq%20'$graph_person'" --query "value[?consentType=='AllPrincipals'].id | [0]" -o tsv)
    jq -n --arg c "$person" --arg r "$graph_person" --arg s "$scope" '{ clientId: $c, consentType: "AllPrincipals", resourceId: $r, scope: $s }' > "$WORK/grant.json"
    if [ -n "$grant" ]; then jq '{ scope }' "$WORK/grant.json" > "$WORK/again.json"; graph patch "oauth2PermissionGrants/$grant" --body "@$WORK/again.json" -o none
    else graph post oauth2PermissionGrants --body "@$WORK/grant.json" -o none 2> "$WORK/error" || say "LOOK: the consent was not taken. Portal, Entra ID, App registrations, $name, API permissions: Grant admin consent."; fi
  else
    # No right to mail or files at all. Tokens of version 2 first: without that Entra takes no address of this form.
    uri="api://$host/botid-$app"
    scope=$(az ad app show --id "$app" --query "api.oauth2PermissionScopes[?value=='access_as_user'].id | [0]" -o tsv)
    [ -n "$scope" ] || scope=$(cat /proc/sys/kernel/random/uuid)
    jq -n --arg id "$scope" '{ requiredResourceAccess: [], api: { requestedAccessTokenVersion: 2, oauth2PermissionScopes: [{ id: $id, value: "access_as_user", type: "User", isEnabled: true, adminConsentDisplayName: "See who you are", adminConsentDescription: "Purser sees which account opened the tab.", userConsentDisplayName: "See who you are", userConsentDescription: "Purser sees which account opened the tab." }] } }' > "$WORK/api.json"
    graph patch "applications/$object" --body "@$WORK/api.json" -o none
    jq -n --arg uri "$uri" '{ identifierUris: [$uri] }' > "$WORK/uri.json"
    graph patch "applications/$object" --body "@$WORK/uri.json" -o none
    # Teams on a desktop or phone, and in a browser. No other program may ask for it.
    jq -n --arg id "$scope" '{ api: { preAuthorizedApplications: (["1fec8e78-bce4-4aaf-ab1b-5451cc387264", "5e3ce6c0-2b1f-4285-8d4b-75ee78787346"] | map({ appId: ., delegatedPermissionIds: [$id] })) } }' > "$WORK/who.json"
    graph patch "applications/$object" --body "@$WORK/who.json" -o none
  fi
  say "$name is registered, without a secret. Now give: bash owner.sh values"
}

values() {
  local mail companies budget from scanner digest="" outlook teams
  group > "$WORK/id"
  read -rp "Who gets the e-mails when something is wrong (your address): " mail
  [[ "$mail" =~ ^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],.]{2,}$ ]] || stop "that is no e-mail address"
  read -rp "The short names of your made-up companies, with a space between them [proef fraud-lab]: " companies
  companies=${companies:-proef fraud-lab}
  read -rp "Say it when a month costs more than (euro; 0 for no budget) [300]: " budget
  budget=${budget:-300}
  [[ "$budget" =~ ^(0|[1-9][0-9]{0,4})$ ]] || stop "that is no whole amount"
  # The first day of the budget may not change once it is there. A new one begins in this month or a later one: near the end of a
  # month in the next, or it would be refused when the run is a few days later.
  from=$(az rest --method get --url "https://management.azure.com$(cat "$WORK/id")/providers/Microsoft.Consumption/budgets/purser-azure-month?api-version=2024-08-01" --query properties.timePeriod.startDate -o tsv 2> /dev/null || true)
  from=${from:0:10}
  [[ "$from" =~ ^20[0-9]{2}-[01][0-9]-01$ ]] || from=$(date -u -d "$(date -u +%Y-%m-%d) +7 days" +%Y-%m-01)
  scanner=$(az ad sp list --display-name StorageDataScanner --query "[?displayName=='StorageDataScanner'].id" -o tsv 2> /dev/null || true)
  [[ "$scanner" =~ ^[0-9a-f-]{36}$ ]] || { scanner=""; say "The mail's scanner is not there yet: after the first run with \`mail\`, give this command once more."; }
  outlook=$(app_called Purser) teams=$(app_called "Purser for Teams")
  if [ -n "$(the_vault)" ]; then
    open_vault
    if is_there azure-events-state; then
      az keyvault secret show --vault-name "$VAULT" --name azure-events-state --query value -o tsv | tr -d '\n' > "$WORK/word"
      digest=$(openssl dgst -sha256 -r "$WORK/word" | cut -c1-64)
    fi
  fi
  say ""
  say "This goes in the environment secret AZURE_PARTS_VALUES (GitHub, Settings, Environments, azure), all of it:"
  say ""
  jq -n --arg mail "$mail" --arg companies "$companies" --argjson budget "$budget" --arg from "$from" --arg scanner "$scanner" --arg me "$(me)" --arg digest "$digest" --arg directory "$(az account show --query tenantId -o tsv)" --arg outlook "$outlook" --arg teams "$teams" '
    { companies: ($companies | split(" ") | map(select(. != ""))),
      monitor: { tell: $mail, budgetAMonth: $budget, budgetFrom: $from },
      mail: ({ droppers: [$me] } + if $scanner == "" then {} else { scannerPrincipal: $scanner } end),
      fraudlab: { company: "fraud-lab" },
      evidence: { administrator: $me } }
    + if $digest == "" then {} else { events: { stateDigests: [$digest] } } end
    + if $outlook == "" then {} else { m365: { directory: $directory, clientId: $outlook, proof: "identity" } } end
    + if $teams == "" then {} else { teams: { directory: $directory, clientId: $teams, proof: "identity", messages: true } } end'
}

command -v jq > /dev/null || stop "jq is not here; use the Cloud Shell of the portal"
case ${1:-} in
  look | ready | values | word) "$1" ;;
  secret) secret "${2:-}" ;;
  register) register "${2:-}" ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
