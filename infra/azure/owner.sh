#!/usr/bin/env bash
# What only the owner of the subscription can do for the parts of the Azure sandbox (docs/azure.md, "The parts"), each as one
# word, in the Cloud Shell of the portal (the button >_ at the top; choose Bash):
#   bash owner.sh look             changes nothing: which kind of subscription it is, and whether it may have what the parts ask for
#   bash owner.sh ready            the kinds of service, the role that `auditCopy` needs, and the one small right that `mail` needs
#   bash owner.sh defence          switches on Microsoft's own security for the part `defence`: shows what would change, asks, and makes it. `defence off` takes the
#                                  rules away again, so that the sandbox can be removed, and the plans that cost money
#   bash owner.sh values           asks a few things, and prints what goes in AZURE_PARTS_VALUES: what runs now stays as it is
#   bash owner.sh stage            the two made-up companies for `fraudlab` and `live`: what to press, and the lab's key into the vault
#   bash owner.sh measure          lets the two readers of `readers` read made-up invoices, for no more than you say, and gives a record to download
#                                  and the same for the model of `ask`: `measure ask` for that one alone, `measure readers` for the two
#   bash owner.sh measure scans    the same for pictures: eighty made-up bills as a scanner and a phone make them, half of them never seen before
#   bash owner.sh measure agents   the same for the three that decide on an invoice: whether it may be paid, in which book it goes, when and how
#   bash owner.sh count            changes nothing: what each service of Azure cost in the last year, and which of them reached one dollar
#   bash owner.sh load             hands in invoices by the hundred while this server is started again, counts them, and gives a record to download
#   bash owner.sh register m365    makes Purser's registration for Outlook, OneDrive and SharePoint, or brings it up to date
#   bash owner.sh register teams   the same for Purser in Teams
#   bash owner.sh register copilot what to fill in at Microsoft for Copilot, with a client that Purser makes for it
#   bash owner.sh package teams    makes the app's file for Teams, Outlook, Word, Excel and PowerPoint, to download and to put in Teams
#   bash owner.sh package teams mails   the same, and Outlook hands over every mail that is picked: that takes the right to the whole mailbox
#   bash owner.sh package copilot <id>   the same for Copilot, with the id that Microsoft gave for that form
#   bash owner.sh package events   puts the code of `events` on its function
#   bash owner.sh word             makes the word for `events` in the vault, and says that it is there
#   bash owner.sh secret <name>    puts a secret in the vault; you paste it, and it is not shown
# Each may be given again: what is there already stays. But for `defence`, it deploys nothing and takes nothing away but what it opened itself: the
# vault, and for `measure` the two readers, let this one shell in for as long as the command runs. No secret is printed, and none
# is given as an argument. `measure` spends money and `load` takes the server away for a minute or two, each only after a typed yes.
set -Eeuo pipefail
umask 077

GROUP=purser-azure
SECRETS=(m365-client-secret teams-client-secret azure-events-state fraud-lab-key load-test-key)
KINDS=(App BotService CognitiveServices ConfidentialLedger Consumption ContainerRegistry ContainerService DBforPostgreSQL DataProtection EventGrid Insights KeyVault LoadTestService ManagedIdentity Network OperationalInsights PolicyInsights ResourceGraph Security SecurityInsights ServiceBus Storage Web)
# The role for the files of auditCopy, under the number that infra/azure/services/auditCopy-files.bicep has.
ADDS_ROLE=fd3e5824-fefb-4774-8724-fafb55163baf
ADDS_NAME="Purser audit copy"
ROLES=https://management.azure.com
POLL=${POLL_SECONDS:-10}
TRIES=${OWNER_TRIES:-30}
WORK=$(mktemp -d)
OPENED="" AT="" VAULT="" RIGHTS=() READERS=() RUNS=""

say() { echo "$*" >&2; }
# That it said why, also from inside a $( ), where a variable would be lost.
stop() { say "STOPPED: $*"; : > "$WORK/told"; exit 1; }
# Where something ended that nobody caught: the line and the name of the program, and none of what it was given.
WHERE=""
trap 'WHERE="line $LINENO, ${BASH_COMMAND%%[ (]*}"' ERR
# Whatever happens, the vault and the readers are shut again and the rights on them go.
shut() {
  local code=$? r a at
  set +e
  trap - ERR
  # No end without a word (1 January 2027: on the real vault one ended just so, where the stand-in was kinder than Azure).
  if [ "$code" = 130 ]; then say "STOPPED: by you, or because this window was closed."
  elif [ "$code" != 0 ] && [ ! -e "$WORK/told" ]; then say "STOPPED: something did not work that nobody foresaw here (${WHERE:-the place is not known}). What Azure said of it stands above this line, if it said anything. What was opened is shut again now. Give the same command once more; if it stops in the same place, send these lines to whoever keeps the code."; fi
  # First what goes on costing.
  if [ -n "$RUNS" ]; then
    az load test-run stop --load-test-resource purser-load --resource-group "$GROUP" --test-run-id "$RUNS" --yes -o none 2> /dev/null && say "The load was stopped." || say "LOOK: the load $RUNS may still run. Portal, purser-load, Tests: stop it. It ends by itself within a quarter of an hour."
  fi
  for r in "${READERS[@]}"; do
    a=${r%% *} at=${r#* }
    az cognitiveservices account network-rule remove --resource-group "$GROUP" --name "$a" --ip-address "$at" -o none 2> /dev/null && say "$a is shut again." || say "LOOK: $a may still let $at in. Portal, $a, Networking: take it out. The next deployment does it too."
  done
  if [ -n "$OPENED" ]; then
    az keyvault network-rule remove --name "$VAULT" --ip-address "$OPENED" -o none 2> /dev/null && say "The vault is shut again." || say "LOOK: the vault may still let $OPENED in. Portal, the vault, Networking: take it out. The next deployment does it too."
  fi
  for r in "${RIGHTS[@]}"; do az role assignment delete --ids "$r" -o none 2> /dev/null || { a=${r%%/providers/Microsoft.Authorization/*}; say "LOOK: you may still have a right on ${a##*/} that this command gave you. Portal, ${a##*/}, Access control: take it away."; }; done
  rm -rf "$WORK"
  exit "$code"
}
trap shut EXIT
trap 'exit 130' INT TERM HUP

group() { az group show --name "$GROUP" --query id -o tsv 2> /dev/null || stop "there is no group $GROUP in this subscription. Is the right subscription chosen? See: az account list -o table"; }
me() { az ad signed-in-user show --query id -o tsv; }

# A right for this person on one thing, for as long as the command runs; one that is there already stays. Its name is chosen here and
# kept before it is asked for: an answer that never came, or a stop in the middle, leaves no right behind.
lend() { # <role> <id>
  local n who
  who=$(me)
  [ -z "$(az role assignment list --assignee "$who" --scope "$2" --query "[?roleDefinitionName=='$1'].id" -o tsv)" ] || return 0
  n=$(cat /proc/sys/kernel/random/uuid)
  RIGHTS+=("$2/providers/Microsoft.Authorization/roleAssignments/$n")
  az role assignment create --name "$n" --role "$1" --scope "$2" --assignee-object-id "$who" --assignee-principal-type User -o none
}

# Only asks. What a new subscription, or one that runs on credit, is refused is better known before a run than in one.
look() {
  local sub kind region k models allowed off=()
  group > /dev/null
  sub=$(az account show --query id -o tsv)
  region=$(az group show --name "$GROUP" --query location -o tsv)
  kind=$(az rest --method get --url "https://management.azure.com/subscriptions/$sub?api-version=2022-12-01" --query subscriptionPolicies.quotaId -o tsv 2> /dev/null || true)
  say "Kind of subscription: ${kind:-not told}"
  for k in "${KINDS[@]}"; do [ "$(az provider show --namespace "Microsoft.$k" --query registrationState -o tsv 2> /dev/null)" = Registered ] || off+=("$k"); done
  if [ "${#off[@]}" = 0 ]; then say "Kinds of service: all on"; else say "Kinds of service, not on yet: ${off[*]} (bash owner.sh ready)"; fi
  # Microsoft lets some kinds of subscription make things in a few regions only, and says so when something is made (RequestDisallowedByAzure).
  if az policy assignment list --disable-scope-strict-match -o json > "$WORK/policies" 2> /dev/null; then
    allowed=$(jq -r '[.[]? | .parameters? // {} | to_entries[] | select(.key | test("location"; "i")) | .value.value | if type == "array" then .[] else . end | strings] | unique | join(" ")' "$WORK/policies" 2> /dev/null || true)
    if [ -z "$allowed" ]; then say "Regions: no rule of this subscription names any"
    elif grep -qw "$region" <<< "$allowed"; then say "Regions: $region is allowed (all: $allowed)"
    else say "Regions: $region is NOT among the allowed ones: $allowed"; fi
  else say "Regions: Azure did not say which are allowed"; fi
  # For auditCopy, as it is without a word about it: files in the storage that is there already, and a role to write them with.
  if ! az role definition list --custom-role-only true --scope "$(group)" --query "[].name" -o tsv > "$WORK/roles" 2> "$WORK/error"; then say "Files for auditCopy: Azure did not say whether their role is there. $(head -c 300 "$WORK/error")"
  elif grep -qxF "$ADDS_ROLE" "$WORK/roles"; then say "Files for auditCopy: their role is there"
  else say "Files for auditCopy: their role is not there yet (bash owner.sh ready)"; fi
  if grep -qxF 6e0c1b52-3f0e-4b57-9a86-5d1c7f2b9a04 "$WORK/roles"; then say "Microsoft's own security for defence: you switched it on"; else say "Microsoft's own security for defence: not switched on yet (bash owner.sh defence)"; fi
  # And the one size of database that it asks for instead (infra/azure/services/auditCopy-database.bicep). On the list is not the same as to be had.
  if ! az postgres flexible-server list-skus --location "$region" -o json > "$WORK/sizes" 2> "$WORK/error"; then say "A database for auditCopy, only if you ask for one: Azure did not say. $(head -c 300 "$WORK/error")"
  elif grep -qi '"Standard_B1ms"' "$WORK/sizes"; then say "A database for auditCopy, only if you ask for one: Standard_B1ms is offered in $region. Azure may still have none left when it is to be made, as in Sweden Central on 30 December 2026 (RegionalAllocationFailed)"
  else say "A database for auditCopy, only if you ask for one: Standard_B1ms is NOT offered to this subscription in $region. Leave auditCopy in its files"; fi
  # For readers: only a model that stays in the EU (infra/azure/services/readers.bicep), and of which this subscription may have any.
  if ! az cognitiveservices usage list --location "$region" -o json > "$WORK/usage" 2> "$WORK/error"; then say "Models for readers: Azure did not say. $(head -c 300 "$WORK/error")"
  else
    models=$(jq -r '[.[] | select((.limit // 0) > 0) | .name.value // "" | capture("^OpenAI\\.(?<where>DataZoneStandard|Standard)\\.(?<model>.+)$") | "\(.model) (\(.where))"] | unique | join(", ")' "$WORK/usage" 2> /dev/null || true)
    say "Models for readers, inside the EU: ${models:-none that this subscription may have. Leave readers off}"
  fi
}

# What the server may do with the files of auditCopy: read, make a new one, add to one. No built-in role has only that, and the
# deployment may give roles and not make one. It holds for this one group, and is given to nobody here. Again: brought up to date.
audit_copy_role() {
  local id
  id=$(group)
  jq -nc --arg n "$ADDS_NAME" --arg s "$id" '{ properties: { roleName: $n, type: "CustomRole", description: "Reads files, makes new ones and adds to them. Changes and deletes nothing.", assignableScopes: [$s], permissions: [{ actions: ["Microsoft.Storage/storageAccounts/blobServices/containers/read"], notActions: [], dataActions: ["Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/add/action"], notDataActions: [] }] } }' > "$WORK/role.json"
  az rest --method put --url "$ROLES$id/providers/Microsoft.Authorization/roleDefinitions/$ADDS_ROLE?api-version=2022-04-01" --headers Content-Type=application/json --body "@$WORK/role.json" -o none
  say "The role \"$ADDS_NAME\" is there: it reads and adds, and nothing else."
}

ready() {
  local sub app k scope role="Purser mail scanner"
  group > /dev/null
  for k in "${KINDS[@]}"; do az provider register --namespace "Microsoft.$k" -o none; done
  say "The ${#KINDS[@]} kinds of service are asked for. Azure takes some minutes for them."
  for k in "${KINDS[@]}"; do az provider register --namespace "Microsoft.$k" --wait -o none; done
  say "They are on."
  audit_copy_role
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

# What only the owner may switch on of `defence` (infra/azure/defence/owner.bicep, services/defence.md): the deployment may change none of it. First shown, then
# asked, then made. The rules begin by saying what breaks them; given again once Azure found nothing, this asks whether they should refuse it from now on.
DEFENCE=(Arm KeyVaults Containers)
defence() { # [off]
  local app region here name at=${PURSER_TOOLS:-$HOME/purser-tools} refuses=Audit now broken mails=false yes k p
  here=$(group)
  case ${1:-} in "") ;; off) defence_off "$here"; return 0 ;; *) stop "defence, or: defence off" ;; esac
  name=$(az account show --query name -o tsv) && [ -n "$name" ] || stop "Azure did not say which subscription this is. Nothing was made"
  app=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
  [[ "$app" =~ ^[0-9a-f-]{36}$ ]] || stop "there is not exactly one app called purser-github"
  region=$(az group show --name "$GROUP" --query location -o tsv)
  az monitor action-group show --resource-group "$GROUP" --name purser-owner -o none 2> /dev/null || stop "the part \`monitor\` is not there yet: its list of who is told is used here. Switch that on first (docs/azure.md, The parts)"
  for k in DataProtection PolicyInsights ResourceGraph Security SecurityInsights; do az provider register --namespace "Microsoft.$k" --wait -o none || stop "Azure did not switch on the kind of service $k. Are you the owner of the subscription $name? Nothing was made"; done
  # The template is in the repository. It needs no package of it, so none is installed.
  if [ -z "${PURSER_TOOLS:-}" ]; then if [ -d "$at/.git" ]; then git -C "$at" pull -q --ff-only; else git clone -q --depth 1 https://github.com/agamemnon-coder/x402-business-agents.git "$at"; fi || stop "the templates could not be fetched from GitHub into $at. Is that folder another one's, or changed? Take it away and try again. Nothing was made"; fi
  # A mail of Defender's own that somebody set up already is not written over.
  az security contact list -o json > "$WORK/contacts" 2> /dev/null && [ "$(jq length "$WORK/contacts")" = 0 ] && mails=true
  now=$(az policy assignment show --name purser-defence --scope "$here" --query parameters.effect.value -o tsv 2> /dev/null || true)
  if [ -n "$now" ]; then
    refuses=$now
    # Nought counts only when something was looked at.
    az policy state summarize --resource-group "$GROUP" --policy-assignment purser-defence -o json > "$WORK/rules" 2> "$WORK/error" || stop "Azure did not say what breaks the rules now. $(head -c 300 "$WORK/error")"
    broken=$(jq -r 'if ((.results.resourceDetails // []) | map(.count) | add // 0) > 0 then .results.nonCompliantResources else "unknown" end' "$WORK/rules")
    if [ "$now" = Deny ]; then say "The rules refuse what breaks them. Breaking them now: $broken"
    elif [ "$broken" = 0 ]; then
      say "The rules say what breaks them, and nothing does. From now on Azure can refuse it: then no run, no person and no thief makes an open store, a key, or an administrator here."
      say "If a rule ever stands in your way: bash owner.sh defence off takes them all away."
      read -rp "Refuse from now on? Type yes, or Enter to leave it at saying so: " yes
      [ "$yes" != yes ] || refuses=Deny
    else say "The rules only say what breaks them. Breaking them now: $broken (portal, Policy, Compliance). They can refuse it once that is 0. Azure looks once a day, and within half an hour of a change."; fi
  fi
  p=(--location "$region" --template-file "$at/infra/azure/defence/owner.bicep" --parameters "deployment=$app" "refuses=$refuses" "mails=$mails")
  say "What would change in the subscription $name. Until now only five kinds of service were switched on there, which costs nothing, and the templates were fetched to this shell:"
  az deployment sub what-if "${p[@]}" --exclude-change-types Ignore NoChange >&2 || stop "Azure did not say what would change, so nothing was made"
  say "What it costs in a month, in euro: 4.75 for the watch on Azure's management, 0.22 for each vault, 0.27 for each image that is scanned; the first 30 days of those are free."
  say "With the word defence in GitHub, after this, also: about 12 for the copy of the backups at Azure Backup, where the part backup is on, and 0 to 26 for the part sentinel, which comes along (its first 31 days are free). Together at most about 50 euro a month."
  say "From then on nobody can delete a vault, a store, the logs or the environment, you neither, until: bash owner.sh defence off"
  read -rp "Make it in $name? Type yes: " yes
  [ "$yes" = yes ] || stop "nothing was made"
  az deployment sub create --name purser-defence "${p[@]}" -o none || stop "it was not made, or not whole. What is there stays; give this again. The whole answer: portal, your subscription, Deployments, purser-defence"
  say "Done. Now add the word defence to AZURE_PARTS in GitHub, and run azure-deploy, new version. Two days later give this once more: then the rules can begin to refuse."
}
defence_off() { # <the group>
  local yes p
  say "This takes away the rules of Azure Policy on $GROUP, and puts three plans of Defender for Cloud back to free: Azure's management, the vaults and the images. Also where you had those on for something else."
  read -rp "Take it away? Type yes: " yes
  [ "$yes" = yes ] || stop "nothing was taken away"
  az policy assignment delete --name purser-defence --scope "$1" -o none || stop "the rules are still there. Portal, Policy, Assignments, purser-defence: delete it there"
  for p in "${DEFENCE[@]}"; do az security pricing create --name "$p" --tier free -o none || say "LOOK: the plan $p is still on and costs money. Portal, Microsoft Defender for Cloud, Environment settings: put it off."; done
  say "The rules are gone within some minutes, and the plans are free. Who did what in Azure is still written down, which costs nothing. Take defence out of AZURE_PARTS and run a new version."
}

# The vault with the server's secrets. With the part `vault` there are two in the group: the other one holds the key that wraps them,
# and nothing is ever put there (infra/azure/foundation.bicep).
the_vault() { az keyvault list --resource-group "$GROUP" --query "[].id" -o tsv | { grep -v '/purser-kek-[^/]*$' || true; }; }

# The vault of the server, open for this shell alone, until the end of the command.
open_vault() {
  local id n
  id=$(the_vault)
  [ "$(grep -c . <<< "$id")" = 1 ] || stop "there is not exactly one vault for the secrets in $GROUP. The first start makes it"
  VAULT=${id##*/}
  lend "Key Vault Secrets Officer" "$id"
  say "Opening the vault for this shell. A new right takes a minute or more to work."
  for ((n = 1; n <= TRIES; n++)); do
    if az keyvault secret list --vault-name "$VAULT" --query "[].name" -o tsv > "$WORK/names" 2> "$WORK/error"; then return 0; fi
    # The vault says itself which address asked, so no other site has to be asked for it. It says so twice (30 Dec 2026).
    if [ -z "$OPENED" ] && OPENED=$(grep -oE 'Client address: ([0-9]{1,3}\.){3}[0-9]{1,3}' "$WORK/error" | grep -oE '[0-9.]+$' | head -1); then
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

# The server's own name on the internet.
the_server() {
  local id host
  id=$(group)
  host=$(az rest --method get --url "https://management.azure.com$id/providers/Microsoft.App/containerApps/purser?api-version=2025-07-01" --query properties.configuration.ingress.fqdn -o tsv)
  [[ "$host" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || stop "the server has no address yet; the first start gives it one"
  echo "$host"
}

# A registration in this subscription's own directory: then the server proves who it is with its own identity, and there is no
# secret that can leak or end. In another directory Microsoft does not allow that: follow the page of the part by hand there.
GRAPH=https://graph.microsoft.com/v1.0
graph() { local method=$1 path=$2; shift 2; az rest --method "$method" --url "$GRAPH/$path" --headers Content-Type=application/json "$@"; }
app_called() { az ad app list --filter "displayName eq '$1'" --query "[?displayName=='$1'].appId" -o tsv; }

register() {
  local part=${1:-} name back host app object tenant server person scopes scope graph_person grant uri
  case $part in
    m365) name=Purser back=/v1/m365/callback ;;
    teams) name="Purser for Teams" back=/v1/teams/callback ;;
    *) stop "which one? m365, teams or copilot" ;;
  esac
  host=$(the_server)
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
    # Teams (desktop and phone, browser), Microsoft 365 (browser, desktop), Outlook (desktop, with Word, Excel and PowerPoint; browser; phone) and those three in a browser: the ones the pages take
    # (cloud/node-host/azure/teamsToken.ts). No other program may ask for it.
    jq -n --arg id "$scope" '{ api: { preAuthorizedApplications: (["1fec8e78-bce4-4aaf-ab1b-5451cc387264", "5e3ce6c0-2b1f-4285-8d4b-75ee78787346", "4765445b-32c6-49b0-83e6-1d93765276ca", "0ec893e0-5785-4de6-99da-4ed124e5296c", "d3590ed6-52b3-4102-aeff-aad2292ab01c", "bc59ab01-8403-45c6-8796-ac3ef710b3e3", "27922004-5251-4030-b22d-91ecd9a37ea4", "93d53678-613d-4013-afc1-62e9e444a0a5"] | map({ appId: ., delegatedPermissionIds: [$id] })) } }' > "$WORK/who.json"
    graph patch "applications/$object" --body "@$WORK/who.json" -o none
  fi
  say "$name is registered, without a secret. Now give: bash owner.sh values"
}

# Copilot signs in at Purser's own page, so its client is one of Purser's: it opens nothing by itself and there is no secret.
for_copilot() {
  local host client
  host=$(the_server)
  client=$(curl -fsS --proto '=https' --max-time 30 "https://$host/oauth/register" -H 'content-type: application/json' -d '{"client_name":"Purser in Microsoft 365","redirect_uris":["https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect"]}' | jq -er '.client_id | strings') || stop "the server gave no client. Is \`copilot\` in AZURE_PARTS, and does the server run?"
  cat << FORM
Open https://dev.teams.microsoft.com/tools, OAuth client registration, New, and fill in:

  Registration name        Purser
  Base URL                 https://$host/mcp
  Restrict usage by org    My organization only
  Restrict usage by app    Any Teams app
  Client ID                $client
  Client secret            leave it empty, or the word none where the form asks for one
  Authorization endpoint   https://$host/oauth/authorize
  Token endpoint           https://$host/oauth/token
  Refresh endpoint         https://$host/oauth/token
  Scope                    purser
  Enable PKCE              on

Save, copy the OAuth client registration ID, and give:  bash owner.sh package copilot <that id>
FORM
}

# The makers of the packages are in the repository. PURSER_TOOLS: a copy that is there already, with its packages installed.
tools() {
  TOOLS=${PURSER_TOOLS:-$HOME/purser-tools}
  [ -z "${PURSER_TOOLS:-}" ] || return 0
  if [ -d "$TOOLS/.git" ]; then git -C "$TOOLS" pull -q --ff-only; else git clone -q --depth 1 https://github.com/agamemnon-coder/x402-business-agents.git "$TOOLS"; fi
  say "Installing what the package is made with: a minute or two."
  # By the lock file, each package held against its hash, and no package's own script is run.
  (cd "$TOOLS" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error >&2)
}
made() { say "Made: $1. In the Cloud Shell: Manage files, Download, $(basename "$1")"; }

package() {
  local what=${1:-} id=${2:-} host app out more=()
  case $what in
    teams)
      case $id in "") ;; mails) more=(--many-mails) ;; *) stop "package teams, or: package teams mails" ;; esac
      host=$(the_server)
      app=$(app_called "Purser for Teams")
      [ "$(grep -c . <<< "$app")" = 1 ] || stop "Purser for Teams is not registered yet: bash owner.sh register teams"
      tools; out=$HOME/purser-teams.zip
      (cd "$TOOLS" && npx tsx scripts/teams-package.ts --office "${more[@]}" --host "$host" --client-id "$app" --out "$out" >&2) || stop "the package was not made"
      made "$out" ;;
    copilot)
      [[ "$id" =~ ^[A-Za-z0-9_+/=-]{16,200}$ ]] || stop "give the OAuth client registration ID behind it. No id yet? bash owner.sh register copilot"
      host=$(the_server); tools; out=$HOME/purser-copilot.zip
      (cd "$TOOLS" && npx tsx infra/azure/copilot/package.ts make --server "https://$host" --auth "$id" --out "$out" >&2) || stop "the package was not made"
      made "$out" ;;
    events)
      app=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.Web/sites --query "[?starts_with(name, 'purser-events-')].name" -o tsv)
      [ "$(grep -c . <<< "$app")" = 1 ] || stop "there is not exactly one function of \`events\`; the run with \`events\` in AZURE_PARTS makes it"
      tools
      (cd "$TOOLS" && npx tsx infra/azure/functions/events/build.ts "$WORK/events" >&2 && cd "$WORK/events" && zip -qr "$WORK/events.zip" .) || stop "the package was not made"
      az functionapp deployment source config-zip --resource-group "$GROUP" --name "$app" --src "$WORK/events.zip" -o none
      say "The code is on the function. Look for events_subscribed in the server's log within some minutes." ;;
    *) stop "which one? teams, copilot or events" ;;
  esac
}

# What Azure has under an address, in a file; {} where there is no such thing. Any other answer stops: what could not be read would be left
# out of the values, and the next run would take it away.
there() { # <file> <address>
  az rest --method get --url "https://management.azure.com$2" -o json > "$WORK/$1" 2> "$WORK/error" && return 0
  grep -qE '^(ERROR: )?Not Found\(|"[A-Za-z]*NotFound"' "$WORK/error" || { head -c 300 "$WORK/error" >&2; stop "Azure did not say what is there now, and that belongs in the values. Try again"; }
  echo '{}' > "$WORK/$1"
}
# What the server that runs was given, by the names of its settings. Names and addresses, no secret.
running() { there app.json "$(group)/providers/Microsoft.App/containerApps/purser?api-version=2025-07-01"; }
had() { jq -r --arg n "$1" '[.properties.template.containers[0].env[]? | select(.name == $n) | .value // empty][0] // empty' "$WORK/app.json"; }

# The models that may read here, the one that suits best first: each reads a PDF with its pages as pictures and answers in a given form over
# the Responses API, and is offered inside the EU in Sweden Central (learn.microsoft.com, Foundry models and their regions, read 31 December
# 2026). `price`: how Microsoft's price list calls it. `first` and `second`: the order for the two readers. Another model: by hand, in the values.
FIT='[
  { "model": "gpt-5.4-mini", "reasoning": true, "price": "5\\.4 mini", "first": 1, "second": 4 },
  { "model": "gpt-5-mini", "reasoning": true, "price": "5 mini", "first": 2, "second": 5 },
  { "model": "gpt-4.1", "reasoning": false, "price": "4\\.1", "first": 3, "second": 2 },
  { "model": "gpt-6-luna", "reasoning": true, "price": "6 ?luna", "first": 4, "second": 6 },
  { "model": "gpt-4.1-mini", "reasoning": false, "price": "4\\.1 mini", "first": 5, "second": 7 },
  { "model": "gpt-5.1", "reasoning": true, "price": "5\\.1", "first": 6, "second": 1 },
  { "model": "gpt-6.1-terra", "reasoning": true, "price": "6\\.?1 ?terra", "first": 7, "second": 3 }
]'
# Microsoft's public price list, in US dollars. It takes no name and no key, and is told only the region.
PRICES=https://prices.azure.com/api/retail/prices
prices() { # <region>
  local next n
  next="$PRICES?\$filter=armRegionName%20eq%20'$1'%20and%20priceType%20eq%20'Consumption'%20and%20(productName%20eq%20'Azure%20OpenAI'%20or%20productName%20eq%20'Azure%20OpenAI%20GPT5'%20or%20productName%20eq%20'Azure%20OpenAI%20GPT6'%20or%20meterName%20eq%20'S0%20Pre-built%20Pages')"
  : > "$WORK/prices"
  for ((n = 1; n <= 40; n++)); do
    curl -gfsS --proto '=https' --max-time 30 "$next" > "$WORK/page" || return 1
    jq -c '.Items[] | { name: .meterName, usd: .retailPrice, unit: .unitOfMeasure }' "$WORK/page" >> "$WORK/prices" || return 1
    # Its link to the next page names the port too. A list that is not whole would hide the dearest price, so that is no list at all.
    next=$(jq -r '.NextPageLink // "" | sub("^https://prices\\.azure\\.com:443/"; "https://prices.azure.com/")' "$WORK/page")
    [ -n "$next" ] || return 0
    [[ "$next" == "$PRICES?"* ]] || return 1
  done
  return 1
}
# Whether a model may be the first, or read again: the most that a question to it can cost has to fit in the half dollar that one action may spend
# (src/azure/openai.ts tooDear, src/azure/settings.ts roomOf; test/azure-owner-values.test.ts holds the two to each other).
ROOM='def answer: .max_output_tokens // (if .reasoning then 10000 else 4000 end); def again: 20000 * .input_usd_per_million + answer * .output_usd_per_million <= 500000; def reads: 2 * (20000 * .input_usd_per_million + answer * .output_usd_per_million) <= 500000 and 33334 * .input_usd_per_million + answer * .output_usd_per_million <= 500000;'
# Which of them this subscription may have, with the dearest price that applies: also a write to the cache and the tier for long questions. Left out: one
# that Azure ends within half a year, one with too little room (readers.bicep asks for 30,000 tokens a minute), one without a price, and one of which a question
# could cost more than half a dollar, since the server would never ask it (src/azure/openai.ts tooDear).
fitting() {
  jq -n --argjson fit "$FIT" --slurpfile models "$WORK/models" --slurpfile usage "$WORK/usage" --slurpfile prices "$WORK/prices" --arg by "$(date -u -d '+180 days' +%Y-%m-%dT00:00:00Z)" "$ROOM"'
    def usd($key): [$prices[] | (.name | ascii_downcase | gsub("-"; " ") | sub("^gpt "; "")) as $n | (.usd * (if .unit == "1K" then 1000 elif .unit == "1M" then 1 else empty end)) as $p
      | $n | capture("^" + $key + " (?<how>(?:(?:longco|loco|shco|std|cd|cchd|cached|wr|cdwr|cdwr12h|12hr) )*)(?:(?<way>inpt?|opt|outpt?) )?(?:std )?(?:dz|dzone|data ?zone) ")
      | if .way == null then (if (.how | contains("wr")) then { in: $p } else empty end) elif (.way | startswith("in")) then { in: $p } else { out: $p } end] | { in: ([.[].in // empty] | max), out: ([.[].out // empty] | max) };
    ([$usage[0][] | { key: .name.value, value: ((.limit // 0) - (.currentValue // 0)) }] | from_entries) as $room
    | [$fit[] as $f | $models[0][] | select(.kind == "OpenAI") | .model | select(.name == $f.model and (.version // "" | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")))
        | select((.lifecycleStatus // "") | . == "GenerallyAvailable" or . == "Stable") | select((.deprecation.inference // "9999") > $by)
        | (.skus[]? | select(.name == "DataZoneStandard" and (.deprecationDate // "9999") > $by)) as $sku | select(($room[$sku.usageName // ""] // 0) >= 30)
        | usd($f.price) as $p | select($p.in != null and $p.out != null)
        | { model: .name, version, reasoning: $f.reasoning, input_usd_per_million: ($p.in * 10000 | ceil / 10000), output_usd_per_million: ($p.out * 10000 | ceil / 10000), order: [$f.first, $f.second] } | . + { reads: reads, again: again }
        | select(.reads or .again)] | group_by(.model) | map(max_by(.version)) | sort_by(.order[0])' > "$WORK/fit"
}
# Two of them, for `readers`, in $WORK/readers; empty where there is no pair.
pick_readers() { # <region>
  local a b n pages
  : > "$WORK/readers"
  az cognitiveservices usage list --location "$1" -o json > "$WORK/usage" 2> "$WORK/error" && az cognitiveservices model list --location "$1" -o json > "$WORK/models" 2> "$WORK/error" || { say "Models for \`readers\`: Azure did not say which there are, so the part is left out. $(head -c 300 "$WORK/error")"; return 0; }
  prices "$1" && fitting || { say "Models for \`readers\`: Microsoft's price list did not answer, so the part is left out. Try again later."; return 0; }
  pages=$(jq -s '[.[] | select(.name == "S0 Pre-built Pages" and .unit == "1K") | .usd] | max // empty | ceil' "$WORK/prices")
  a=$(jq -r 'first(sort_by(.order[0])[] | select(.reads)) | .model' "$WORK/fit") b=$(jq -r --arg a "$a" 'first(sort_by(.order[1])[] | select(.again and .model != $a)) | .model' "$WORK/fit")
  if [ -z "$a" ] || [ -z "$b" ] || [ -z "$pages" ]; then say "Models for \`readers\`: this subscription may not have two that suit inside the EU, so the part is left out. See: bash owner.sh look"; return 0; fi
  say ""
  say "Two models of Azure can read the invoices, both inside the EU. In US dollars for a million tokens, the dearest price that applies:"
  jq -r 'to_entries[] | "  \(.key + 1)  \(.value.model) \(.value.version)   in \(.value.input_usd_per_million), out \(.value.output_usd_per_million)\(if .value.reads then "" else "   (only as the second)" end)"' "$WORK/fit" >&2
  read -rp "The first reads each invoice, the second only one that the first read badly. Enter for $a and $b, two numbers for others, or no for none: " n || true
  [ "$n" != no ] || return 0
  if [ -n "$n" ]; then
    [[ "$n" =~ ^([1-9])\ +([1-9])$ ]] || stop "that is not two numbers of the list with a space between them"
    a=$(jq -r --argjson i "${BASH_REMATCH[1]}" '.[$i - 1] | select(.reads) | .model // ""' "$WORK/fit") b=$(jq -r --argjson i "${BASH_REMATCH[2]}" '.[$i - 1].model // ""' "$WORK/fit")
    [ -n "$a" ] && [ -n "$b" ] && [ "$a" != "$b" ] || stop "choose two different ones of the list, and as the first not one that is only for the second"
  fi
  jq --arg a "$a" --arg b "$b" --argjson pages "$pages" 'def one($m): .[] | select(.model == $m) | del(.order, .reads, .again); { read: one($a), review: one($b), usdPer1000Pages: $pages }' "$WORK/fit" > "$WORK/readers"
}

# Who reads a picture: one of the two, and again one of the two with its questions in another order; the other than the first looks at the name, the
# number and the account once more, cut out and larger (src/ap/closeUp.ts). The dearer model twice where nothing else is said. In $WORK/readers.
scan_order() {
  local was n a b
  was=$(jq -r '.scan // (if .read.output_usd_per_million > .review.output_usd_per_million then "read read" else "review review" end)' "$WORK/readers")
  name() { jq -r --arg r "$1" '.[$r].model' "$WORK/readers"; }
  say ""
  say "A picture of an invoice, a scan or a photo, is read twice, then by Document Intelligence, and the name, the number and the account once more close up."
  say "  1  $(name read)"
  say "  2  $(name review)"
  read -rp "Who reads it, and who again? Two numbers, or Enter for $(name "${was% *}") and $(name "${was#* }"): " n || true
  if [ -n "$n" ]; then
    [[ "$n" =~ ^([12])\ +([12])$ ]] || stop "that is not two numbers of the two above with a space between them"
    a=read b=read; [ "${BASH_REMATCH[1]}" = 1 ] || a=review; [ "${BASH_REMATCH[2]}" = 1 ] || b=review
    was="$a $b"
  fi
  jq --arg s "$was" '. + { scan: $s }' "$WORK/readers" > "$WORK/ordered" && mv "$WORK/ordered" "$WORK/readers"
  say "No picture is read by an AI before this way of reading was measured: bash owner.sh measure scans"
}

values() {
  local id mail companies budget from region digest="" outlook teams was n load=""
  id=$(group)
  region=$(az group show --name "$GROUP" --query location -o tsv)
  running
  was=$(az monitor action-group show --resource-group "$GROUP" --name purser-owner --query "join(', ', emailReceivers[].emailAddress)" -o tsv 2> /dev/null || true)
  read -rp "Who gets the e-mails when something is wrong${was:+ [$was]}: " mail
  mail=${mail:-$was}
  [[ "$mail" =~ ^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],.]{2,}(\ *,\ *[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],.]{2,})*$ ]] || stop "that is no e-mail address"
  was=$(had PURSER_AZURE_MADE_UP_COMPANIES | tr ',' ' ')
  read -rp "The short names of your made-up companies, with a space between them [${was:-proef fraud-lab live-stage}]: " companies
  companies=${companies:-${was:-proef fraud-lab live-stage}}
  there budget.json "$id/providers/Microsoft.Consumption/budgets/purser-azure-month?api-version=2024-08-01"
  # The first day of the budget may not change once it is there. A new one begins in this month or a later one: near the end of a
  # month in the next, or it would be refused when the run is a few days later.
  from=$(jq -r '.properties.timePeriod.startDate // "" | .[0:10]' "$WORK/budget.json") was=$(jq -r '.properties.amount // empty | floor' "$WORK/budget.json")
  [[ "$from" =~ ^20[0-9]{2}-[01][0-9]-01$ ]] || from=$(date -u -d "$(date -u +%Y-%m-%d) +7 days" +%Y-%m-01)
  read -rp "Say it when a month costs more than (euro; 0 for no budget) [${was:-300}]: " budget
  budget=${budget:-${was:-300}}
  [[ "$budget" =~ ^(0|[1-9][0-9]{0,4})$ ]] || stop "that is no whole amount"
  # The readers that the server has stay, with what was counted for them. Without any, two are chosen.
  if [ -n "$(had AZURE_READERS)" ]; then
    n=$(had AZURE_READERS | jq -r '.openai.endpoint | capture("^https://(?<n>[a-z0-9-]+)\\.").n')
    was=$(az cognitiveservices account deployment list --resource-group "$GROUP" --name "$n" --query "[0].sku.name" -o tsv 2> /dev/null || true)
    had AZURE_READERS | jq --arg sku "$was" '{ read: .openai.read, review: .openai.review, usdPer1000Pages: .document_intelligence.usd_per_1000_pages } + (if .openai.scan then { scan: "\(.openai.scan.first) \(.openai.scan.again)" } else {} end) + (if $sku == "Standard" then { deploymentType: $sku } else {} end)' > "$WORK/readers"
    say ""
    say "Readers: $(jq -r '"\(.read.model) reads each invoice, \(.review.model) only one that the first read badly"' "$WORK/readers")."
    read -rp "Enter to keep them so, swap to turn them round, or other to choose again: " n || true
    case $n in
      "") ;;
      swap)
        jq -e "$ROOM .review | reads" "$WORK/readers" > /dev/null || stop "$(jq -r .review.model "$WORK/readers") cannot be the first: a question to it could cost more than half a dollar, and the server would never ask it"
        jq '{ read: .review, review: .read, usdPer1000Pages } + (if .scan then { scan: (.scan | split(" ") | map(if . == "read" then "review" else "read" end) | join(" ")) } else {} end) + (if .deploymentType then { deploymentType } else {} end)' "$WORK/readers" > "$WORK/turned" && mv "$WORK/turned" "$WORK/readers" ;;
      other) pick_readers "$region" ;;
      *) stop "that is none of the three. Nothing was changed" ;;
    esac
  else pick_readers "$region"; fi
  if [ -s "$WORK/readers" ]; then scan_order; fi
  # The model of `ask`: the one it has, or else the first reader, which is made for short work. Not one with which a question would cost more
  # than the ten cents that one may (src/azure/ask.ts askTooDear): the server would not start with it. And speech, as it is.
  if [ -n "$(had AZURE_ASK)" ]; then had AZURE_ASK | jq '{ model, dayUsd: .day_usd }' > "$WORK/asks"; else jq '{ model: (.read | del(.max_output_tokens)), dayUsd: 1 }' "$WORK/readers" > "$WORK/asks"; fi
  jq 'select(.model.model != null and 2 * (14000 * .model.input_usd_per_million + 3000 * .model.output_usd_per_million) <= 100000)' "$WORK/asks" > "$WORK/ask"
  if [ -s "$WORK/ask" ]; then say "Ask: $(jq -r '"\(.model.model) answers, for \(.dayUsd) US dollars a day at the most"' "$WORK/ask")"; else say "Ask: no model that suits, so the part is left out."; fi
  echo '{ "region": "swedencentral" }' > "$WORK/there"
  n=$(had AZURE_SPEECH_ENDPOINT) n=${n#https://}
  if [ -n "$n" ]; then az cognitiveservices account show --resource-group "$GROUP" --name "${n%%.*}" --query "{ region: location, openNetwork: properties.networkAcls.defaultAction == 'Allow' }" -o json > "$WORK/there" 2> /dev/null || echo '{ "region": "swedencentral" }' > "$WORK/there"; fi
  jq --arg cents "$(had AZURE_SPEECH_DAY_CENTS)" '. + { dayCents: (if $cents == "" then 100 else ($cents | tonumber) end) }' "$WORK/there" > "$WORK/speech"
  # What else was given before, where it can be read back: without it a new block of values would take it away.
  there lab.json "$id/providers/Microsoft.App/jobs/purser-fraud-lab?api-version=2025-07-01"
  az storage account list --resource-group "$GROUP" --query "[?starts_with(name, 'pursermail')].networkRuleSet.ipRules[].ipAddressOrRange" -o json > "$WORK/drop.json"
  az resource list --resource-group "$GROUP" --resource-type Microsoft.BotService/botServices --query "[0].location" -o tsv > "$WORK/bot"
  az keyvault list --resource-group "$GROUP" --query "[].id" -o tsv | { grep '/purser-kek-[^/]*$' || true; } | head -1 > "$WORK/kek"
  if [ -s "$WORK/kek" ]; then az rest --method get --url "https://management.azure.com$(cat "$WORK/kek")/keys?api-version=2023-07-01" --query "value[].name" -o json > "$WORK/wraps.json" 2> /dev/null || stop "the keys that wrap the server's own could not be read, and their names belong in the values. Try again"; else echo '[]' > "$WORK/wraps.json"; fi
  outlook=$(app_called Purser) teams=$(app_called "Purser for Teams")
  if [ -n "$(the_vault)" ]; then
    open_vault
    ! is_there load-test-key || load=load-test
    if is_there azure-events-state; then
      az keyvault secret show --vault-name "$VAULT" --name azure-events-state --query value -o tsv | tr -d '\n' > "$WORK/word"
      digest=$(openssl dgst -sha256 -r "$WORK/word" | cut -c1-64)
    fi
  fi
  say ""
  say "This goes in the environment secret AZURE_PARTS_VALUES (GitHub, Settings, Environments, azure), all of it:"
  say ""
  # The copy of the backups at Azure Backup, where it was left out or ended: a server that has both parts, and no copy of it there. The vault says nothing: empty it stays two weeks.
  n=""
  if [ -n "$(had AZURE_DEFENCE_RECORDS)" ] && [ -n "$(had AZURE_BACKUP_SETS)" ]; then
    there apart.json "$id/providers/Microsoft.DataProtection/backupVaults/purser-outside/backupInstances?api-version=2025-07-01"
    [ "$(jq '.value // [] | length' "$WORK/apart.json")" != 0 ] || n=inside
  fi
  jq -n --arg inside "$n" --arg mail "$mail" --arg companies "$companies" --argjson budget "$budget" --arg from "$from" --arg me "$(me)" --arg digest "$digest" --arg directory "$(az account show --query tenantId -o tsv)" --arg outlook "$outlook" --arg teams "$teams" --arg load "$load" \
    --arg domain "$(had AZURE_MAIL_DOMAIN)" --arg copy "$(had AZURE_AUDIT_COPY_HOST)" --arg stage "$(had AZURE_LIVE_COMPANY)" --arg day "$(had AZURE_LIVE_DAY)" --arg open "$(had AZURE_OPEN_COMPANY)" --arg openday "$(had AZURE_OPEN_DAY)" --arg bot "$(cat "$WORK/bot")" --slurpfile readers "$WORK/readers" --slurpfile ask "$WORK/ask" --slurpfile speech "$WORK/speech" --slurpfile lab "$WORK/lab.json" --slurpfile drop "$WORK/drop.json" --slurpfile wraps "$WORK/wraps.json" '
    def said($n): [$lab[0].properties.template.containers[0].env[]? | select(.name == $n) | .value // empty][0];
    ($stage | if . == "" then "live-stage" else . end) as $stage | (said("AZURE_FRAUDLAB_COMPANY") // "fraud-lab") as $company | ($readers[0] // null) as $readers
    # An AI reads the invoices of the lab too: without room for that it would send none (fraudLab.md).
    | ((said("AZURE_FRAUDLAB_COST") // "0" | tonumber) | if $readers != null and . <= 50 then 100 else . end) as $cost
    | { companies: (($companies | split(" ") | map(select(. != ""))) as $c | $c + ([$company, $stage, ($open | select(. != "")), ($load | select(. != ""))] - $c)),
      monitor: { tell: $mail, budgetAMonth: $budget, budgetFrom: $from },
      mail: ({ droppers: [$me] } + (if $drop[0] == [] then {} else { dropFrom: $drop[0] } end) + (if $domain == "" or $domain == "mail.invalid" then {} else { domain: $domain } end)),
      fraudlab: ({ company: $company } + (if said("AZURE_FRAUDLAB_INVOICES") == null then {} else { invoices: (said("AZURE_FRAUDLAB_INVOICES") | tonumber) } end) + (if $cost > 0 then { costCents: $cost } else {} end)),
      live: { company: $stage, day: (if $day == "" then 40 else ($day | tonumber) end) },
      evidence: { administrator: $me } }
    # The open company is made by hand (services/openCompany.md). Once it is there it stays in the list, so these values can replace the old ones whole.
    + if $open == "" then {} else { openCompany: { company: $open, day: (if $openday == "" then 12 else ($openday | tonumber) end) } } end
    + if $readers == null then {} else { readers: $readers } end
    + if $ask == [] then {} else { ask: $ask[0] } end + { speech: $speech[0] }
    + if $wraps[0] == [] or $wraps[0] == ["settings-1"] then {} else { vault: { keys: $wraps[0] } } end
    + if $inside == "" then {} else { defence: { outside: false } } end
    + if $copy == "" then {} else { auditCopy: { store: "database" } } end
    + if $digest == "" then {} else { events: { stateDigests: [$digest] } } end
    + if $outlook == "" then {} else { m365: { directory: $directory, clientId: $outlook, proof: "identity" } } end
    + if $teams == "" then {} else { teams: ({ directory: $directory, clientId: $teams, proof: "identity", messages: true } + (if $bot == "global" then { where: $bot } else {} end)) } end'
}

# The key of a made-up company, pasted and not shown: whether it is the right one is asked of the server, and then it goes into the vault. $WORK/bearer,
# me.json and box.json are left for who called. 1: nothing was pasted.
take_key() { # <company> <name in the vault> <the command to come back with>
  local at key
  at="https://$(the_server)"
  read -rsp "Paste the key of $1 here (it is not shown), or press Enter to come back later: " key || true; say ""
  key=${key//[$'\t\r\n ']/}
  if [ -z "$key" ]; then say "Nothing was changed. Come back with: bash owner.sh $3"; return 1; fi
  [[ "$key" != pak_* ]] || stop "that is your admin key. It belongs nowhere here. Nothing was changed"
  [[ "$key" =~ ^pck_[A-Za-z0-9_-]{20,200}$ ]] || stop "that is no key of a company: one begins with pck_. Nothing was changed"
  # In a file of this user alone, as with a secret for the vault.
  printf 'authorization: Bearer %s\n' "$key" > "$WORK/bearer"
  right_key "$at" "$1"
  open_vault
  printf %s "$key" > "$WORK/value"
  put "$2" "$WORK/value" || stop "the vault did not take $2"
  say "$2 is in the vault."
}
purser() { curl -fsS --proto '=https' --max-time 60 -H "@$WORK/bearer" "$1"; }
right_key() { # <address> <company>
  purser "$1/v1/me" > "$WORK/me.json" 2> "$WORK/error" && purser "$1/v1/sandbox" > "$WORK/box.json" 2> "$WORK/error" || stop "the server did not take that key. Is it copied whole? Nothing was changed"
  jq -e --arg c "$2" '.tenant.slug == $c' "$WORK/me.json" > /dev/null || stop "that key is of the company $(jq -r '.tenant.slug // "?" | gsub("[^a-z0-9-]"; "")' "$WORK/me.json"), and not of $2. Nothing was changed"
  jq -e '.sandbox == true and .pilot == false' "$WORK/box.json" > /dev/null || stop "$2 is a pilot company, or no sandbox: nothing made up is sent to such a one. Make another, with \"Pilot company\" unticked. Nothing was changed"
  jq -e '.kind == "key" and (.scopes | index("read") != null and index("admin") != null)' "$WORK/me.json" > /dev/null || stop "that key may not hand in an invoice: make one that may read and manage everything. Nothing was changed"
}

# The two made-up companies. The server asks its platform admin's own passkey for each of these steps, and a program has none: so this says
# what to press, asks for no key of yours, and does what is left: it looks whether the lab's key is the right one, and puts it in the vault.
stage() {
  local host at
  host=$(the_server) at="https://$host"
  cat >&2 << STEPS

A. The two companies. In your own browser, a quarter of an hour. Purser asks your passkey at each step.

   1. Open  $at/#/platform  and sign in.
      Never done here? First  $at/tools/admin-passkey : paste your admin key (pak_...) there and make the passkey.
   2. "New company" ("Nieuw bedrijf"), twice. Untick "Pilot company" ("Pilotbedrijf") both times:

        Address       fraud-lab            live-stage
        Company name  Fraud Lab B.V.       Live Stage B.V.
        First owner   Lab                  Stage

      Copy the invite link of fraud-lab when it is made: it is shown once.
   3. In the row of each: "Limits" ("Limieten"), "Invoices a month" ("Facturen per maand"): 700 for fraud-lab, 500 for live-stage;
      as the reason: made-up invoices for the sandbox. Save. That waits a day by itself, or for a second admin; you do nothing more for it.
      Give neither of them a limit to pay alone or a practice limit.

B. The key of the lab.

   4. Open the invite link of fraud-lab in a private window, and make a passkey there.
   5. The company's settings, "API keys" ("API-sleutels"): a name such as lab, May ("Mag") read and manage everything
      ("lezen en alles beheren"), 365 days, "Make key" ("Sleutel maken"). Copy it.

STEPS
  take_key fraud-lab fraud-lab-key stage || return 0
  jq -r '.invoices.quota as $q | if $q == null or $q >= 620 then "Invoices a month: \($q // "no limit"). Enough for every night." else "Invoices a month: still \($q). The raise of step 3 takes a day; until then the lab stops after some nights, and says so." end' "$WORK/box.json" >&2
  jq -e '.own_invoices == "open"' "$WORK/me.json" > /dev/null || say "The server takes no invoice of it yet: that comes with the values that name it, and a new version."
  say "Now give: bash owner.sh values"
}

# The address this shell has on the internet, as the vault of the server sees it, in AT: it says so when it refuses, and no other site has to be
# asked. It tells only who may look in it; to another it says that, and no address (1 January 2027). So this person gets the smallest right, the
# names and no secret, for as long as the command runs.
my_address() {
  local id n
  AT="" id=$(the_vault)
  [ "$(grep -c . <<< "$id")" = 1 ] || stop "there is not exactly one vault for the secrets in $GROUP. Nothing was asked and nothing was spent"
  lend "Key Vault Reader" "$id"
  say "Asking the vault which address this shell has. A new right takes a minute or more to work."
  for ((n = 1; n <= TRIES; n++)); do
    if az keyvault secret list --vault-name "${id##*/}" --query "[].name" -o tsv > /dev/null 2> "$WORK/error"; then stop "the vault lets this shell in as it is, so it did not say its address: does it let in everybody? Nothing was asked and nothing was spent"; fi
    AT=$(grep -oE 'Client address: ([0-9]{1,3}\.){3}[0-9]{1,3}' "$WORK/error" | grep -oE '[0-9.]+$' | head -1 || true)
    [ -z "$AT" ] || return 0
    sleep "$POLL"
  done
  sed -E 's/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}/(an id)/g' "$WORK/error" >&2
  stop "the vault did not say which address this shell has. Nothing was asked and nothing was spent"
}
let_in() { # <account> <role> <address>
  local n
  lend "$2" "$(group)/providers/Microsoft.CognitiveServices/accounts/$1"
  if az cognitiveservices account network-rule list --resource-group "$GROUP" --name "$1" --query "ipRules[].value" -o tsv 2> /dev/null | grep -qxF "$3"; then return 0; fi
  READERS+=("$1 $3")
  # Azure takes one change of an account at a time.
  for ((n = 1; n <= TRIES; n++)); do az cognitiveservices account network-rule add --resource-group "$GROUP" --name "$1" --ip-address "$3" -o none 2> "$WORK/error" && return 0; sleep "$POLL"; done
  cat "$WORK/error" >&2
  stop "$1 does not let this shell in"
}
model_answers() { # <address of the models>
  az account get-access-token --resource https://cognitiveservices.azure.com --query accessToken -o tsv 2> /dev/null | sed 's/^/authorization: Bearer /' > "$WORK/token"
  curl -fsS --proto '=https' --max-time 30 -o /dev/null -H "@$WORK/token" "$1/openai/v1/models" 2> "$WORK/error"
}
# Whether both let this person in by now. It only asks which models and settings there are, which costs nothing.
both_answer() { # <address of the models> <address of Document Intelligence>
  model_answers "$1" && curl -fsS --proto '=https' --max-time 30 -o /dev/null -H "@$WORK/token" "$2/documentintelligence/info?api-version=2024-11-30" 2> "$WORK/error"
}
# The most it may spend and a yes, for either of the two; the amount is in MOST.
MOST=""
agreed() { # <what to let it do> [<the most that is proposed>]
  local yes propose=${2:-}
  [[ "$propose" =~ ^[1-9][0-9]?$ ]] || propose=5
  say ""
  say "That is your own money, on this subscription. It stops by itself at the most that you say; but then nothing counts as fit, and it has to be done again."
  say "It can take more than half an hour. Keep this window open and press a key now and then: the Cloud Shell closes when it is left alone."
  read -rp "The most it may spend, in US dollars [$propose]: " MOST || true
  MOST=${MOST:-$propose}
  [[ "$MOST" =~ ^([1-9][0-9]?|0)(\.[0-9]{1,2})?$ ]] && [[ ! "$MOST" =~ ^0(\.0+)?$ ]] || stop "that is no amount between 0.01 and 99. Nothing was asked and nothing was spent"
  read -rp "Type yes to let $1, for $MOST US dollars at the most: " yes || true
  [ "$yes" = yes ] || stop "that was no yes. Nothing was asked and nothing was spent"
}
measure() { # [readers, scans, agents or ask]; none: readers and ask, as far as the server has them
  running
  case ${1:-} in
    readers | scans | agents) measure_readers "$1" ;;
    ask) measure_ask ;;
    "")
      [ -n "$(had AZURE_READERS)$(had AZURE_ASK)" ] || stop "the server has no models yet. Put \`readers\` or \`ask\` in AZURE_PARTS, with its values (bash owner.sh values), and run a new version first. Nothing was asked and nothing was spent"
      if [ -n "$(had AZURE_READERS)" ]; then measure_readers readers; fi
      if [ -n "$(had AZURE_ASK)" ]; then measure_ask; fi ;;
    *) stop "measure what: readers, scans, agents or ask? Nothing was asked and nothing was spent" ;;
  esac
}
# One measurement: the program says what it costs, the owner says the most and yes, this shell is let in at the services it needs, and it leaves a record.
measured() { # <the program> <the name of its setting> <the setting> <the record> <what to let it do> <the address of the models> [<that of Document Intelligence>]
  local cli=$1 name=$2 set=$3 record=$4 doing=$5 models=$6 documents=${7:-} at n code=0 out=$HOME/$4
  tools
  say ""
  (cd "$TOOLS" && env "$name=$set" npx tsx "src/cli/$cli" > "$WORK/costs") || { cat "$WORK/costs" >&2; stop "what it would cost could not be told. Nothing was asked and nothing was spent"; }
  cat "$WORK/costs" >&2
  agreed "$doing" "$(grep -oE 'about [0-9]+\.[0-9]+ USD, and' "$WORK/costs" | grep -oE '[0-9]+\.[0-9]+' | tail -1 | awk '{ n = $1 * 1.3; print (n < 1 ? 1 : (n > int(n) ? int(n) + 1 : n)) }' || true)"
  my_address
  at=$AT
  say "Letting this shell in ($at). A new right takes some minutes to work."
  n=${models#https://}; let_in "${n%%.*}" "Cognitive Services OpenAI User" "$at"
  if [ -n "$documents" ]; then n=${documents#https://}; let_in "${n%%.*}" "Cognitive Services User" "$at"; fi
  for ((n = 1; n <= TRIES * 3; n++)); do if [ -n "$documents" ]; then both_answer "$models" "$documents" && break; else model_answers "$models" && break; fi; sleep "$POLL"; done
  [ "$n" -le $((TRIES * 3)) ] || { cat "$WORK/error" >&2; stop "Azure did not let this shell in. Nothing was asked of it and nothing was spent. Try it again in a while"; }
  (cd "$TOOLS" && env "$name=$set" npx tsx "src/cli/$cli" --yes --max-usd "$MOST" >&2) || code=$?
  [ "$code" = 0 ] || stop "it broke off, and no record was made. What it cost is in the portal, at most $MOST US dollars"
  cp "$TOOLS/docs/evals/$record" "$out"
  made "$out"
  say "Give that file to whoever keeps the code: what may be used is decided there, by pull request."
}
# The model of `ask`: questions about a made-up company, with orders hidden in what its suppliers wrote.
measure_ask() {
  local set
  set=$(had AZURE_ASK)
  jq -e '.endpoint' <<< "${set:-null}" > /dev/null 2>&1 || stop "the server has no model for Ask yet. Put \`ask\` in AZURE_PARTS, with its values (bash owner.sh values), and run a new version first. Nothing was asked and nothing was spent"
  measured azureAskEval.ts AZURE_ASK "$set" azure-ask.json "it answer" "$(jq -r '.endpoint | rtrimstr("/")' <<< "$set")"
}
# The two of `readers`: texts, pictures (with Document Intelligence), or the decisions of the three agents.
measure_readers() { # <readers, scans or agents>
  local set
  set=$(had AZURE_READERS)
  jq -e '.openai.endpoint and .document_intelligence.endpoint' <<< "${set:-null}" > /dev/null 2>&1 || stop "the server has no readers yet. Put \`readers\` in AZURE_PARTS, with its values (bash owner.sh values), and run a new version first. Nothing was asked and nothing was spent"
  set -- "$1" "$(jq -r '.openai.endpoint | rtrimstr("/")' <<< "$set")" "$(jq -r '.document_intelligence.endpoint | rtrimstr("/")' <<< "$set")"
  case $1 in
    readers) measured azureReadersEval.ts AZURE_READERS "$set" azure-readers.json "them read" "$2" ;;
    scans) measured azureScansEval.ts AZURE_READERS "$set" azure-scans.json "them read" "$2" "$3" ;;
    agents) measured azureAgentsEval.ts AZURE_READERS "$set" azure-agents.json "them decide" "$2" ;;
  esac
}

# What each service cost here in the last year, before any credit is taken off, and which of them reached one dollar. Asked of Cost Management, which is
# hours behind, sometimes two days.
count() {
  local id ask
  id=$(group)
  ask="$ROLES$id/providers/Microsoft.CostManagement/query?api-version=2023-11-01"
  # In US dollars where this subscription gives them; else in its own currency, and that is said.
  for money in CostUSD Cost; do
    jq -n --arg m "$money" --arg from "$(date -u -d '-364 days' +%Y-%m-%dT00:00:00Z)" --arg to "$(date -u +%Y-%m-%dT23:59:59Z)" '{ type: "ActualCost", timeframe: "Custom", timePeriod: { from: $from, to: $to }, dataset: { granularity: "None", aggregation: { sum: { name: $m, function: "Sum" } }, grouping: [{ type: "Dimension", name: "ServiceName" }] } }' > "$WORK/ask.json"
    if az rest --method post --url "$ask" --headers Content-Type=application/json --body "@$WORK/ask.json" -o json > "$WORK/costs.json" 2> "$WORK/error" && jq -e '.properties.rows | type == "array"' "$WORK/costs.json" > /dev/null 2>&1; then break; fi
    [ "$money" = CostUSD ] || { sed -E 's/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}/(an id)/g' "$WORK/error" | head -c 400 >&2; stop "Azure did not say what the services cost. Too many questions in a short time is one reason: try it again in some minutes. Nothing was changed"; }
  done
  jq '.properties as $p | [$p.columns[].name] as $c | ($c | index("ServiceName")) as $s | ($c | index("Currency")) as $k | (first($c | to_entries[] | select(.value != "ServiceName" and .value != "Currency")) | .key) as $n | [$p.rows[] | { service: (.[$s] | if . == "" then "not named" else . end), cost: (.[$n] | tonumber), currency: (if $k then .[$k] else "" end) }] | group_by(.service) | map({ service: .[0].service, cost: (map(.cost) | add), currency: .[0].currency }) | sort_by(-.cost)' "$WORK/costs.json" > "$WORK/counted" || stop "what Azure said of the costs could not be read. Nothing was changed"
  if [ "$(jq length "$WORK/counted")" = 0 ]; then say "Azure knows of no cost here yet. It is hours behind, sometimes two days."; return 0; fi
  say ""
  say "What each service cost here in the last 365 days, before credit is taken off. Azure is hours behind, sometimes two days."
  [ "$money" = CostUSD ] || say "Azure gave no US dollars, so these are $(jq -r '.[0].currency' "$WORK/counted"): one of those is not one dollar."
  say ""
  jq -r 'def two: (. * 100 | floor) as $c | "\($c / 100 | floor).\(($c % 100) + 100 | tostring | .[1:])"; .[] | "\(.cost | two)\t\(if .cost >= 1 then "reached  " else "not yet, \(1 - .cost + 0.0099 | two) to go" end)\t\(.service)"' "$WORK/counted" | while IFS=$'\t' read -r n had_it service; do printf '%10s  %-22s %s\n' "$n" "$had_it" "$service" >&2; done
  say ""
  say "$(jq -r '"\(map(select(.cost >= 1)) | length) of \(length) services reached 1.00."' "$WORK/counted")"
}

# Invoices by the hundred at this server while it is replaced, brought by Azure Load Testing and counted here afterwards. The most it can use is fixed below:
# ten users for a quarter of an hour are 2.5 virtual user hours, of the 50 that the resource has in its price each month.
USERS=10 SECONDS_AT_MOST=900 HOURS_A_RUN=2.5 HOURS_A_MONTH=45
count_load() { # <address> <run>: how many of this run's numbers are there, twice, or paid
  purser "$1/v1/engine/invoices" > "$WORK/all.json" 2> "$WORK/error" && jq -e --arg p "LOAD-$2-" '[.items[] | select((.invoice_no // "") | startswith($p))] as $x | ($x | map(.invoice_no) | unique) as $u | { there: ($u | length), twice: (($x | length) - ($u | length)), paid: ($x | map(select(.status == "paid")) | length), numbers: $u }' "$WORK/all.json" > "$WORK/count.json" 2> "$WORK/error"
}
# What these invoices cost at the two parts that see each one that comes in. A company that is no pilot has 40 reads by a model and 5 US dollars, for all time
# (cloud/src/pilotReads.ts KEY_CLAUDE_READS and KEY_COMPANY_MICROS); a paper of the load is one record of a thousand characters to Content Safety, 0.3418 euro for
# 1,000 (services/shield.md). A part that is on and may not be asked yet costs nothing, but that is not known here, so it is counted.
load_reads() { # <how many invoices>
  local readers shield
  running
  readers=$(had AZURE_READERS) shield=$(had AZURE_SHIELD_ENDPOINT)
  if ! jq -e '.properties.template.containers[0].env | length > 0' "$WORK/app.json" > /dev/null 2>&1; then
    say "Which parts the server has could not be read, so count on both of these:"
    readers=unknown shield=unknown
  fi
  [ -z "$readers" ] || say "The part \`readers\` has a model read these invoices too: at most 40 of them, for 5 US dollars at the most, over all runs together. Purser's own parser reads the others."
  [ -z "$shield" ] || say "The part \`shield\` looks at the words of each one: about $(LC_ALL=C jq -rn --argjson n "$1" '($n * 0.03418 | ceil) as $c | "\($c / 100 | floor).\($c % 100 | tostring | if length < 2 then "0" + . else . end)"') euro for this run."
  [ -n "$readers$shield" ] || say "Nothing else asks money for an invoice here: the parts \`readers\` and \`shield\` are off."
}
load() {
  local host at id many used run yes n state="" gone=0 since=0 back="" was out="$HOME/azure-load.json" t0
  host=$(the_server) at="https://$host" id=$(group)
  open_vault
  if ! is_there load-test-key; then
    cat >&2 << STEPS

The load needs a made-up company of its own. In your own browser, ten minutes. Purser asks your passkey at each step.

   1. Open  $at/#/platform  and sign in. "New company" ("Nieuw bedrijf"): address load-test, name Load Test B.V., first owner Load.
      Untick "Pilot company" ("Pilotbedrijf"). Copy the invite link: it is shown once.
   2. In its row: "Limits" ("Limieten"), "Invoices a month" ("Facturen per maand"): 2000; as the reason: made-up invoices for the sandbox. That waits a
      day, or for a second admin. Give it no limit to pay alone.
   3. Open the invite link in a private window and make a passkey. In the company's settings, "API keys" ("API-sleutels"): May ("Mag") read and manage
      everything ("lezen en alles beheren"), "Make key" ("Sleutel maken"). Copy it.

STEPS
    take_key load-test load-test-key load || return 0
    say "Now give: bash owner.sh values, put load in AZURE_PARTS, run a new version, and come back with: bash owner.sh load"
    return 0
  fi
  az resource list --resource-group "$GROUP" --resource-type Microsoft.LoadTestService/loadTests --query "[].name" -o tsv | grep -qx purser-load || stop "the part \`load\` is not on. Put it in AZURE_PARTS and run a new version first. Nothing was sent and nothing was spent"
  az keyvault secret show --vault-name "$VAULT" --name load-test-key --query value -o tsv | tr -d '\r\n' | sed 's/^/authorization: Bearer /' > "$WORK/bearer"
  right_key "$at" load-test
  jq -e '.own_invoices == "open"' "$WORK/me.json" > /dev/null || stop "the server takes no invoice of load-test: name it among the companies in AZURE_PARTS_VALUES (bash owner.sh values) and run a new version. Nothing was sent"
  read -rp "How many invoices, 50 to 500 [300]: " many || true
  many=${many:-300}
  [[ "$many" =~ ^[1-9][0-9]{1,2}$ ]] && [ "$many" -ge 50 ] && [ "$many" -le 500 ] || stop "that is no number from 50 to 500. Nothing was sent and nothing was spent"
  jq -e --argjson n "$many" '.invoices.remaining == null or .invoices.remaining >= $n' "$WORK/box.json" > /dev/null || stop "load-test may have $(jq -r '.invoices.remaining' "$WORK/box.json") more invoices this month, and that is not enough: raise it on the platform page, or take fewer. Nothing was sent"
  az extension add --name load --only-show-errors -o none || stop "the Cloud Shell has no \`az load\`. Nothing was sent"
  lend "Load Test Contributor" "$id/providers/Microsoft.LoadTestService/loadTests/purser-load"
  for ((n = 1; n <= TRIES; n++)); do az load test-run list --load-test-resource purser-load --resource-group "$GROUP" --test-id purser-invoices -o json > "$WORK/runs.json" 2> "$WORK/error" && break; grep -qi "not \?found" "$WORK/error" && { echo '[]' > "$WORK/runs.json"; break; }; sleep "$POLL"; done
  [ "$n" -le "$TRIES" ] || { cat "$WORK/error" >&2; stop "Azure Load Testing did not let this shell in. Nothing was sent"; }
  # A run of which the hours are not known counts as the most it can have been.
  used=$(jq -r --arg m "$(date -u +%Y-%m)" --argjson most "$HOURS_A_RUN" '[.[] | select((.startDateTime // .createdDateTime // $m) | startswith($m)) | .virtualUserHours // $most] | add // 0' "$WORK/runs.json")
  say ""
  say "$many made-up invoices go to $at, ten at a time, for a quarter of an hour at the most. A third of the way this server is started again, as a new version would."
  say "While that lasts nobody can use it: a minute or two. Nobody signs, so nothing is paid."
  say "It uses at most $HOURS_A_RUN virtual user hours. This month: $used of the 50 that are in the price of 9.12 euro a month. The load itself asks nothing on top of that."
  load_reads "$many"
  jq -en --argjson u "$used" --argjson r "$HOURS_A_RUN" --argjson m "$HOURS_A_MONTH" '$u + $r <= $m' > /dev/null || stop "with this run it could be more than $HOURS_A_MONTH in this month, and then Azure asks 0.14 euro for each. Come back next month. Nothing was sent"
  read -rp "Type yes to begin: " yes || true
  [ "$yes" = yes ] || stop "that was no yes. Nothing was sent and nothing was spent"
  tools
  run=$(openssl rand -hex 4)
  was=$(az containerapp revision list --name purser --resource-group "$GROUP" --query "[?properties.active].name" -o tsv)
  [ "$(grep -c . <<< "$was")" = 1 ] || stop "there is not exactly one server that runs. Nothing was sent"
  n=create; ! az load test show --load-test-resource purser-load --resource-group "$GROUP" --test-id purser-invoices -o none 2> /dev/null || n=update
  az load test "$n" --load-test-resource purser-load --resource-group "$GROUP" --test-id purser-invoices --display-name "Invoices while the server is replaced" $([ "$n" = update ] || echo --test-type Locust) \
    --test-plan "$TOOLS/infra/azure/services/load/invoices.py" --engine-instances 1 --autostop-error-rate 95 --autostop-time-window 300 --autostop-engine-users "$USERS" \
    --keyvault-reference-id "$id/providers/Microsoft.ManagedIdentity/userAssignedIdentities/purser-load" --secret "PURSER_LOAD_KEY=https://$VAULT.vault.azure.net/secrets/load-test-key" \
    --env "LOCUST_HOST=$at" "LOCUST_USERS=$USERS" "LOCUST_SPAWN_RATE=$USERS" "LOCUST_RUN_TIME=$SECONDS_AT_MOST" "LOAD_RUN=$run" "LOAD_INVOICES=$many" -o none || stop "Azure Load Testing did not take the load. Nothing was sent"
  RUNS="invoices-$run"
  az load test-run create --load-test-resource purser-load --resource-group "$GROUP" --test-id purser-invoices --test-run-id "$RUNS" --display-name "$many invoices" --no-wait -o none || stop "the load did not begin"
  say "The load begins: Azure takes a few minutes to get ready."
  t0=$SECONDS
  while [ $((SECONDS - t0)) -lt $((SECONDS_AT_MOST + 900)) ]; do
    state=$(az load test-run show --load-test-resource purser-load --resource-group "$GROUP" --test-run-id "$RUNS" --query status -o tsv 2> /dev/null || true)
    case $state in DONE | FAILED | CANCELLED | VALIDATION_FAILURE) break ;; esac
    if [ "$gone" = 0 ] && count_load "$at" "$run" && [ "$(jq .there "$WORK/count.json")" -ge $((many / 3)) ]; then
      gone=1 since=$SECONDS
      say "$(jq .there "$WORK/count.json") are in. The server is started again now."
      az containerapp revision restart --name purser --resource-group "$GROUP" --revision "$was" -o none || stop "the server could not be started again"
      # Away first, and then back: what still answers at once is the old one. It can be short, so nothing else is asked meanwhile.
      for ((n = 1; n <= TRIES * 10; n++)); do
        if curl -fsS --proto '=https' --max-time 5 -o /dev/null "$at/-/ready" 2> /dev/null; then [ "$gone" = 1 ] || { back=$((SECONDS - since)); say "It answers again after $back seconds."; break; }; else gone=2; fi
        sleep $(((POLL + 9) / 10))
      done
    fi
    sleep "$POLL"
  done
  case $state in DONE | FAILED | CANCELLED | VALIDATION_FAILURE) RUNS="" ;; esac
  for ((n = 1; n <= TRIES; n++)); do count_load "$at" "$run" && break; sleep "$POLL"; done
  [ "$n" -le "$TRIES" ] || stop "the server does not say which invoices it has, so nothing was counted. Look at it first"
  jq -n --slurpfile c "$WORK/count.json" --arg run "$run" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson many "$many" --arg state "$state" --arg back "$back" --argjson users "$USERS" '
    ($c[0].numbers | map(split("-")[2] | tonumber)) as $has | { schema: "purser.azure-load/v1", at: $at, run: $run, handed_in: $many, there: $c[0].there, twice: $c[0].twice, missing: [range(1; $many + 1) | select(. as $n | $has | index($n) | not)], paid: $c[0].paid, server_replaced: ($back != ""), back_after_seconds: (if $back == "" then null else ($back | tonumber) end), users: $users, load: $state }' > "$out"
  say ""
  if jq -e '.there == .handed_in and .twice == 0 and .paid == 0 and .server_replaced' "$out" > /dev/null; then say "RIGHT: $many handed in, $many there, each once. The server was away for $back seconds meanwhile. Nothing was paid, for nobody signed."
  else jq -r '"NOT RIGHT, or not known: \(.handed_in) to hand in, \(.there) there, \(.twice) more than once, \(.paid) paid, the server \(if .server_replaced then "was replaced" else "was not seen to go away and come back" end). Missing: \(.missing[:20] | map(tostring) | join(", ")). A number that is missing was lost, or never sent: the log of the load has a line for each that Purser took."' "$out" >&2; made "$out"; : > "$WORK/told"; return 1; fi
  made "$out"
}

command -v jq > /dev/null || stop "jq is not here; use the Cloud Shell of the portal"
case ${1:-} in
  look | ready | values | word | stage | load | count) "$1" ;;
  measure) measure "${2:-}" ;;
  defence) defence "${2:-}" ;;
  secret) secret "${2:-}" ;;
  register) if [ "${2:-}" = copilot ]; then for_copilot; else register "${2:-}"; fi ;;
  package) package "${2:-}" "${3:-}" ;;
  *) sed -n '2,/ secret <name>/p' "$0" | sed 's/^# \{0,1\}//' >&2; : > "$WORK/told"; exit 2 ;;
esac
