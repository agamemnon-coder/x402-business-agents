#!/usr/bin/env bash
# What only the owner of the subscription can do for the parts of the Azure sandbox (docs/azure.md, "The parts"), each as one
# word, in the Cloud Shell of the portal (the button >_ at the top; choose Bash):
#   bash owner.sh ready            the kinds of service, and the one small right that `mail` needs
#   bash owner.sh values           asks who gets the e-mails, and prints what goes in AZURE_PARTS_VALUES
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

# The vault of the server, open for this shell alone, until the end of the command.
open_vault() {
  local who id n
  id=$(az keyvault list --resource-group "$GROUP" --query "[].id" -o tsv)
  [ "$(grep -c . <<< "$id")" = 1 ] || stop "there is not exactly one vault in $GROUP. The first start makes it"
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

values() {
  local mail companies budget from scanner digest=""
  group > "$WORK/id"
  read -rp "Who gets the e-mails when something is wrong (your address): " mail
  [[ "$mail" =~ ^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],.]{2,}$ ]] || stop "that is no e-mail address"
  read -rp "The short names of your made-up companies, with a space between them [proef fraud-lab]: " companies
  companies=${companies:-proef fraud-lab}
  read -rp "Say it when a month costs more than (euro) [300]: " budget
  budget=${budget:-300}
  [[ "$budget" =~ ^[1-9][0-9]{0,4}$ ]] || stop "that is no whole amount"
  # The first day of the budget may not change once it is there.
  from=$(az rest --method get --url "https://management.azure.com$(cat "$WORK/id")/providers/Microsoft.Consumption/budgets/purser-azure-month?api-version=2024-08-01" --query properties.timePeriod.startDate -o tsv 2> /dev/null || true)
  from=${from:0:10}
  [[ "$from" =~ ^20[0-9]{2}-[01][0-9]-01$ ]] || from=$(date -u +%Y-%m-01)
  scanner=$(az ad sp list --display-name StorageDataScanner --query "[?displayName=='StorageDataScanner'].id" -o tsv 2> /dev/null || true)
  [[ "$scanner" =~ ^[0-9a-f-]{36}$ ]] || { scanner=""; say "The mail's scanner is not there yet: after the first run with \`mail\`, give this command once more."; }
  if [ -n "$(az keyvault list --resource-group "$GROUP" --query "[].id" -o tsv)" ]; then
    open_vault
    if is_there azure-events-state; then
      az keyvault secret show --vault-name "$VAULT" --name azure-events-state --query value -o tsv | tr -d '\n' > "$WORK/word"
      digest=$(openssl dgst -sha256 -r "$WORK/word" | cut -c1-64)
    fi
  fi
  say ""
  say "This goes in the environment secret AZURE_PARTS_VALUES (GitHub, Settings, Environments, azure), all of it:"
  say ""
  jq -n --arg mail "$mail" --arg companies "$companies" --argjson budget "$budget" --arg from "$from" --arg scanner "$scanner" --arg me "$(me)" --arg digest "$digest" '
    { companies: ($companies | split(" ") | map(select(. != ""))),
      monitor: { tell: $mail, budgetAMonth: $budget, budgetFrom: $from },
      mail: ({ droppers: [$me] } + if $scanner == "" then {} else { scannerPrincipal: $scanner } end),
      fraudlab: { company: "fraud-lab" },
      evidence: { administrator: $me } }
    + if $digest == "" then {} else { events: { stateDigests: [$digest] } } end'
}

command -v jq > /dev/null || stop "jq is not here; use the Cloud Shell of the portal"
case ${1:-} in
  ready | values | word) "$1" ;;
  secret) secret "${2:-}" ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
