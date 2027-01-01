#!/usr/bin/env bash
# The steps of .github/workflows/azure-deploy.yml: the sandbox of Purser Cloud on Azure, test money only. Each is one word:
#   bash infra/azure/deploy.sh <step>
# It runs only in that workflow, from a checkout of the commit, after its sign-in, with the templates in $BUNDLE and the images
# in $IMAGES. The public log gets words, codes and names of this repository, never an identifier of the subscription, an address
# of the sandbox or a value: what Azure's tools say themselves goes to a file that is removed at the end.
#
# What Azure did not say is never taken for "there is none". Only the answer 404 with the code ResourceNotFound is; anything
# else is asked a few times more, and then stops the run (or, where the question is asked in a loop, is no yes). For what lies
# in a vault not even that is relied on: its list is asked (in_vault).
set -euo pipefail
umask 077

GROUP=purser-azure
APP=purser
ARM=https://management.azure.com
LOGS=https://api.loganalytics.io
API_APP=2025-07-01
API_VAULT=2024-11-01
API_DEPLOYMENTS=2021-04-01
KEYS=(session-secret oauth-token-key purser-dek-pq-key purser-cloud-checkpoint-key purser-cloud-checkpoint-pq-key purser-enrolment-seal-key)
POLL=${POLL_SECONDS:-10}
TRIES=4
KEEP_IMAGES=5
API_ROLES=2022-04-01
# The role that reads and adds and nothing else, for the files of auditCopy (services/auditCopy-files.bicep). owner.sh makes it. The one of `defence` is in parts.json.
ADDS_ROLE=fd3e5824-fefb-4774-8724-fafb55163baf
API_LOGS=2025-02-01
# How often a failed job's own words are asked for: about a quarter of an hour. They come some 7 to 9 minutes late.
LOG_TRIES=${LOG_TRIES:-90}
LOG_QUIET=${LOG_QUIET:-12}
# The list of the parts, of this commit, beside this script.
PARTS_LIST=$(dirname "${BASH_SOURCE[0]}")/parts.json
WORK=${RUNNER_TEMP:?}/azure
mkdir -p "$WORK"

say() { echo "$*" | tee -a "$GITHUB_STEP_SUMMARY"; }
stop() { echo "::error::$*"; exit 1; }
hide() { [ -z "$1" ] || echo "::add-mask::$1"; }
# The codes in what Azure's tools said, and nothing else of it.
codes() { { grep -oE '"code" *: *"[A-Za-z]+"|\([A-Z][A-Za-z]+\)|AADSTS[0-9]+' "$WORK/error" || true; } | tr -d '"()' | sed 's/^code *: *//' | sort -u | head -8 | paste -sd ' ' -; }

# The group's own id, into $WORK/group. Without it every question below would be asked about something else.
group() {
  local n id
  [ ! -s "$WORK/group" ] || return 0
  for ((n = 1; n <= TRIES; n++)); do
    if id=$(az group show --name "$GROUP" --query id -o tsv 2> "$WORK/error") && [[ "$id" =~ ^/subscriptions/[0-9a-fA-F-]{36}/resource[gG]roups/$GROUP$ ]]; then
      echo "$id" > "$WORK/group"
      return 0
    fi
    sleep "$POLL"
  done
  stop "Azure did not say where the resource group $GROUP is ($(codes)); nothing was asked or changed"
}

# Asks Azure's own management; the answer goes to a file. 0: this is the answer. 4: Azure says that there is no such thing.
# 5: not known, also after a few more tries. Starting a job is asked once: twice could be two.
ask() { # <method> <path under the group> <api version> <file>
  group
  ask_at "$1" "$ARM$(cat "$WORK/group")/providers/$2?api-version=$3" "$4"
}
ask_at() { # <method> <address> <file>
  local n tries=$TRIES
  case "$1 $2" in "post "*/start\?* | "post "*/cancel\?*) tries=1 ;; esac
  for ((n = 1; n <= tries; n++)); do
    if az rest --method "$1" --url "$2" -o json > "$3" 2> "$WORK/error"; then return 0; fi
    if grep -qE '"code" *: *"ResourceNotFound"' "$WORK/error"; then return 4; fi
    [ "$n" = "$tries" ] || sleep "$POLL"
  done
  return 5
}
# A list with all its pages, as one: {"value": [...]}. What is no list, or leads out of Azure's management, is not known.
ask_all() { # <path under the group> <api version> <file>
  local next code=0 n
  ask get "$1" "$2" "$WORK/page.json" || return $?
  echo '{"value":[]}' > "$3"
  for ((n = 0; n < 50; n++)); do
    jq -e '.value | type == "array"' "$WORK/page.json" > /dev/null || return 5
    jq -s '{value: (.[0].value + .[1].value)}' "$3" "$WORK/page.json" > "$3.more" || return 5
    mv "$3.more" "$3"
    next=$(jq -r '.nextLink // ""' "$WORK/page.json") || return 5
    [ -n "$next" ] || return 0
    [[ "$next" == "$ARM"/* ]] || return 5
    ask_at get "$next" "$WORK/page.json" || code=$?
    [ "$code" = 0 ] || return 5
  done
  return 5
}
# Azure answered, and the answer was no: its words begin with the name of a 4xx. No answer, a 5xx and "too many" are not that.
refused() { grep -qE '^(ERROR: )?(Bad Request|Unauthorized|Forbidden|Not Found|Method Not Allowed|Conflict|Gone|Precondition Failed|Unprocessable Entity)\(' "$WORK/error"; }
unclear() { stop "Azure did not answer as expected about $1 ($(codes)). $2"; }
# Yes or no; anything else stops here. The answer is in there.json.
there() { # <path> <api version> <what it is> <what to say when it is not known>
  local code=0
  ask get "$1" "$2" "$WORK/there.json" || code=$?
  case "$code" in 0) return 0 ;; 4) return 1 ;; *) unclear "$3" "$4" ;; esac
}
# The names of the secrets in the server's vault, into $WORK/in-vault. The list is asked, and not each secret: which answer Azure's
# management gives for one that is not there is on no page of Microsoft's, and an empty vault has an empty list.
in_vault() { # <what to say when it is not known>
  only Microsoft.KeyVault/vaults
  ask_all "Microsoft.KeyVault/vaults/$(cat "$WORK/only")/secrets" "$API_VAULT" "$WORK/secrets.json" || unclear "the list of secrets in the vault" "$1"
  jq -r '.value[] | .name | strings // error("no name")' "$WORK/secrets.json" > "$WORK/in-vault" 2> "$WORK/error" || unclear "the list of secrets in the vault" "$1"
}
lies_there() { grep -qxF -- "$1" "$WORK/in-vault"; }
server_there() { there "Microsoft.App/containerApps/$APP" "$API_APP" "the server" "Whether one runs is not known, so nothing new was started"; }
only() { # the name of the one resource of this type, into $WORK/only
  local names
  names=$(az resource list --resource-group "$GROUP" --resource-type "$1" --query "[?!starts_with(name, 'purser-kek-')].name" -o tsv 2> "$WORK/error") || unclear "${1#*/}" "Nothing was changed"
  [ "$(wc -w <<< "$names")" = 1 ] || stop "there must be one ${1#*/} in $GROUP, and there are $(wc -w <<< "$names")"
  hide "$names"
  echo "$names" > "$WORK/only"
}

sign_in() {
  local name token groups
  for name in CLIENT TENANT SUBSCRIPTION; do
    [[ "${!name:-}" =~ ^[0-9a-fA-F-]{36}$ ]] || stop "AZURE_${name}_ID is missing in the environment azure, or is not an identifier"
  done
  token=$(curl -sSf -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=api%3A%2F%2FAzureADTokenExchange" | jq -er .value)
  hide "$token"
  # A second sign-in would otherwise keep the first one's token, and with it its end: the run dies about an hour after it began.
  az account clear > /dev/null 2>&1 || true
  az login --service-principal --username "$CLIENT" --tenant "$TENANT" --federated-token "$token" > /dev/null 2> "$WORK/error" || stop "Azure did not let this repository in ($(codes))"
  az account set --subscription "$SUBSCRIPTION" > /dev/null 2> "$WORK/error" || stop "the subscription is not one it may use ($(codes))"
  # The registry takes a token of its own, and GitHub's is good for five minutes. Asked for now it is kept; asked for after the
  # foundation, which takes longer, it is refused (AADSTS700024, azure-cli issue 28708).
  az account get-access-token --resource https://containerregistry.azure.net -o none > /dev/null 2> "$WORK/error" || echo "::warning::no token for the registry yet ($(codes))"
  # So does the workspace with the logs, which is asked only when a job failed, long after GitHub's token.
  az account get-access-token --resource "$LOGS" -o none > /dev/null 2> "$WORK/error" || echo "::warning::no token for the logs yet ($(codes))"
  groups=$(az group list --query "[].name" -o tsv 2> "$WORK/error") || stop "Azure did not say which groups it reaches ($(codes))"
  # Container Apps keeps the address and the balancer of the environment in a group of its own, whose name begins so.
  [ "$(grep -v '^ME_' <<< "$groups" || true)" = "$GROUP" ] || stop "it must reach the resource group $GROUP and no other. A role on the whole subscription that reads groups, such as Security Admin, makes it reach more: take that one away from purser-github (infra/azure/services/mail.md, Switching it on, has the one it needs)"
}

# ---- The parts: what is on beside the server (parts.json, parts.bicep; docs/azure.md, The parts).

# Reads AZURE_PARTS (names) and AZURE_PARTS_VALUES (JSON, what each has to be told) into files for the steps after this one.
# Everything wrong with them is said at once, by name; no value is ever repeated.
parts_read() {
  local problems given line
  given=${PARTS_VALUES:-}
  [ -n "$given" ] || given='{}'
  jq -e 'type == "object"' <<< "$given" > "$WORK/said" 2>&1 || stop "AZURE_PARTS_VALUES is not a JSON object: { \"<part>\": { ... } }"
  # What tells who somebody is or where something stands is not shown in the public log, whatever prints it.
  while IFS= read -r line; do hide "$line"; done < <(jq -r '.. | strings | select(test("@|^[0-9a-fA-F-]{36}$|^[0-9.]{7,}|^[0-9a-f]{64}$"))' <<< "$given")
  # An empty value is none, for the templates and the server as well.
  jq -n --arg names "${PARTS:-}" --argjson values "$given" --slurpfile list "$PARTS_LIST" '
    def none: . == null or . == "" or . == [];
    # "teams@global": Teams with its bot outside the regions, for a subscription that may make none in West Europe (services/teams.md). No value has to be given anew for it.
    [$names | splits("[\\s,]+") | select(. != "")] as $said | ($said | map(if . == "teams@global" then "teams" else . end)
      # One word for all of it: what Defender raises is made an incident by Microsoft Sentinel, so that part comes along.
      | if index("defence") and (index("sentinel") == null) then . + ["sentinel"] else . end) as $asked | ($list[0].parts | map(.name)) as $known
    | ($values | if ($said | index("teams@global")) and ((.teams // {}) | type == "object") then .teams = ((.teams // {}) + { where: "global" }) else . end) as $values
    | { on: [$known[] | select(. as $n | $asked | index($n))], values: ($values | map_values(if type == "object" then with_entries(select(.value | none | not)) else . end)), unknown: ($asked - $known), twice: (($asked | length) != ($asked | unique | length)) }' > "$WORK/on.json"
  problems=$(jq -r --slurpfile list "$PARTS_LIST" --arg ranges "${ALLOWED_RANGES:-}" '
    # The same as the server and the templates ask, no looser: once the new server refuses, the old one is stopped.
    def line($r): type == "string" and test($r.like // ".") and (test("[\r\n]") or ($r.not and test($r.not)) | not);
    def between($min; $max; $whole): type == "number" and . >= $min and . <= $max and (($whole | not) or . == floor);
    def price: between(0; 10000; false) and . > 0;
    def right($r; $mine):
      if $r.is == "text" then line($r) elif $r.is == "list" then type == "array" and all(.[]; line($r)) and length <= ($r.most // 100) and length == (unique | length)
        elif $r.is == "number" then between($r.min // 0; $r.max // 1000000; $r.whole) and (($r.even | not) or . % 2 == 0) elif $r.is == "switch" then type == "boolean"
        else type == "object" and (.model | line({ like: "^[a-z0-9][a-z0-9.-]{0,60}$" })) and (.version | line({ like: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" })) and (.reasoning | type) == "boolean" and (.input_usd_per_million | price) and (.output_usd_per_million | price)
          and ((has("max_output_tokens") | not) or (.max_output_tokens | between(500; 64000; true))) and (keys - ["model", "version", "reasoning", "input_usd_per_million", "output_usd_per_million", "max_output_tokens"] == [])
          and (($r.unlike | not) or ([.model, .version] != ($mine[$r.unlike] | if type == "object" then [.model, .version] else [] end))) end;
    .on as $on | .values as $v | $list[0].parts as $parts
    | (.unknown[] | "AZURE_PARTS names a part that there is not (\($parts | map(.name) | join(", ")))"),
      (if .twice then "AZURE_PARTS names a part twice" else empty end),
      # Its questions and its sign-in come from the servers of Microsoft, whose addresses nobody promises: they would all be refused, and nothing here would say so.
      (if ($on | index("copilot")) and ($ranges | test("[^\\s,]")) then "copilot is on and AZURE_ALLOWED_RANGES lets only some addresses in: Copilot asks from Microsoft\u0027s own, so it would never get an answer. Take one of the two away" else empty end),
      ($v | keys[] | select(. != "companies" and (. as $k | $parts | map(.name) | index($k) == null)) | "AZURE_PARTS_VALUES has values for a part that there is not"),
      ($parts[] | select(.not_yet) | select(.name as $n | $on | index($n)) | "\(.name) cannot be switched on yet: \(.not_yet)"),
      # The sandbox takes an invoice in for no other company, and the lab would write down every night that the door was closed.
      (if ($on | index("fraudlab")) and ([$v.fraudlab | objects | .company | strings] as $c | $c != [] and ($c - [$v.companies | arrays | .[]]) != []) then "the company of fraudlab is not in companies (AZURE_PARTS_VALUES): the sandbox would take no invoice from it" else empty end),
      # The same for the company that gets what a visitor of the page sends. Never the one of the lab: its invoices would be put aside with those of the page.
      (if ($on | index("live")) and ([$v.live | objects | .company | strings] as $c | $c != [] and ($c - [$v.companies | arrays | .[]]) != []) then "the company of live is not in companies (AZURE_PARTS_VALUES): the server would not start with it" else empty end),
      (if ($on | index("live")) and ($on | index("fraudlab")) and ([$v.live | objects | .company | strings] as $c | $c != [] and $c == [$v.fraudlab | objects | .company | strings]) then "live and fraudlab have the same company: each needs one of its own" else empty end),
      # And for the company that gets invoices by the clock: nothing of it is ever put aside, so neither of the two others can be it.
      (if ($on | index("openCompany")) and ([$v.openCompany | objects | .company | strings] as $c | $c != [] and ($c - [$v.companies | arrays | .[]]) != []) then "the company of openCompany is not in companies (AZURE_PARTS_VALUES): the server would not start with it" else empty end),
      (if ($on | index("openCompany")) and ([$v.openCompany | objects | .company | strings] as $c | $c != [] and ($c - [(if $on | index("live") then $v.live else null end), (if $on | index("fraudlab") then $v.fraudlab else null end) | objects | .company | strings]) != $c) then "openCompany has the company of live or of fraudlab: each needs one of its own" else empty end),
      (if ($v | has("companies")) and ($v.companies | right({ is: "list", like: "^[a-z0-9][a-z0-9-]{1,40}$" }; {}) | not) then "companies in AZURE_PARTS_VALUES is not a list of short names" else empty end),
      ($parts[] | . as $p | ($v[$p.name] // {}) as $mine | select($on | index($p.name))
        | ($p.needs[] | select(. as $n | $on | index($n) == null) | "\($p.name) is on and needs \(.), which is not"),
          (if ($mine | type) != "object" then "\($p.name) in AZURE_PARTS_VALUES is not an object" else
            ($mine | keys[] | select(. as $k | $p.values | has($k) | not) | "\($p.name) was given a value that it does not know"),
            ($p.values | to_entries[] | .key as $k | .value as $r | if $mine | has($k) then (if ($mine[$k] | right($r; $mine)) then empty else "\($p.name).\($k) in AZURE_PARTS_VALUES is not right" end) elif $r.must then "\($p.name) is on and was not given \($k) (AZURE_PARTS_VALUES)" else empty end) end))' "$WORK/on.json") || stop "the list of parts could not be read; nothing was changed"
  [ -z "$problems" ] || { while IFS= read -r line; do echo "::error::$line"; done < <(sort -u <<< "$problems"); stop "the parts are not right, so nothing was changed. infra/azure/parts.json says what each needs"; }
  parameters foundation "$(jq -c '{ wrappingKeys: { value: (if .on | index("vault") then .values.vault.keys // ["settings-1"] else [] end) },
    outsideCopy: { value: ((.on | index("defence")) != null and (.on | index("backup")) != null and .values.defence.outside != false) } }' "$WORK/on.json")"
  parts_parameters
  if has_job; then setup_image "$(not_pushed)"; fi
}
# The copy of the backups at Azure Backup (services/defence-outside.bicep) ends by hand, and before the word that asks for it goes. With one still there the foundation is refused
# halfway: a store that copies elsewhere cannot be told that it may not. And a server without that word tells each company that its data is gone sooner than it is.
copy_apart() {
  local vault store left back=0
  jq -e '.parameters.outsideCopy.value == false' "$WORK/foundation.parameters.json" > /dev/null || return 0
  # Ours, by its name: another vault in the group is none of this.
  vault=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.DataProtection/backupVaults --query "[?name=='purser-outside'].name" -o tsv 2> "$WORK/error") || unclear "the copy of the backups" "Nothing was changed"
  echo 0 > "$WORK/apart"
  if [ -n "$vault" ]; then
    apart_of backupInstances
    left=$(cat "$WORK/apart")
    apart_of deletedBackupInstances
    back=$(cat "$WORK/apart")
  else left=0; fi
  store=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.Storage/storageAccounts --query "[?starts_with(name, 'purserblobs')].name" -o tsv 2> "$WORK/error") || unclear "the store of the backups" "Nothing was changed"
  hide "$store"
  if [ -n "$store" ]; then ask_all "Microsoft.Storage/storageAccounts/$store/objectReplicationPolicies" 2025-06-01 "$WORK/apart.json" || unclear "the store of the backups" "Nothing was changed"; left=$((left + $(jq '.value | length' "$WORK/apart.json"))); fi
  [ "$left" = 0 ] || stop "there is still a copy of the backups at Azure Backup, and \`defence\` with its copy is not on in this run. Nothing was changed. Put it back in AZURE_PARTS, or end the copy first, in the portal and in this order: the vault purser-outside, Properties, Immutable vault, off; there, Backup instances, the-backups, Stop backup, with its data deleted; the storage account purserblobs..., Object replication, delete the rule that is left. Then run this again (infra/azure/services/defence.md, Switching it off)"
  # Of a server with both words each company hears the longer time, so that one may run without a new copy until then.
  [ "$back" = 0 ] || { is_on defence && is_on backup; } || stop "the copy of the backups was deleted less than 14 days ago, and until then it can be brought back. A server without \`defence\` and \`backup\` would tell each company that its data is gone sooner than it is. Nothing was changed. Keep both words until then, with \"defence\": { \"outside\": false } in AZURE_PARTS_VALUES: so no new copy is made, and a new version can be run (infra/azure/services/defence.md, Switching it off)"
}
# How many of these the vault has, into $WORK/apart. A vault that is on the list and not there, as right after it was deleted, has none; any other answer is not known.
apart_of() { # <which>
  local code=0
  ask_all "Microsoft.DataProtection/backupVaults/purser-outside/$1" 2025-07-01 "$WORK/apart.json" || code=$?
  if [ "$code" = 0 ]; then jq '.value | length' "$WORK/apart.json" > "$WORK/apart"
  elif [ "$code" = 4 ] || grep -qE '"code" *: *"((Parent)?Resource|[A-Za-z]*Vault)NotFound"' "$WORK/error"; then echo 0 > "$WORK/apart"
  else unclear "the copy of the backups" "Nothing was changed"; fi
}
# What parts.bicep is given, for the parts that are on.
parts_parameters() {
  # Who gets the e-mails is a parameter of its own, which no deployment shows. While nobody does it is still an address: the template asks for one.
  parameters parts "$(jq -c --argjson open "$([ -n "${ALLOWED_RANGES:-}" ] && echo false || echo true)" '. as $p | { on: { value: (.on - ["vault"]) }, open: { value: $open }, tell: { value: (if .on | index("monitor") then .values.monitor.tell else "nobody@mail.invalid" end) },
    values: { value: (.values | with_entries(select(.key as $k | $k == "companies" or ($p.on | index($k)))) | del(.vault, .monitor.tell)) } }' "$WORK/on.json")"
}
# Four parts have a job of their own, whose program is in the setup image.
has_job() { is_on fraudlab || is_on auditCopy || is_on backup || is_on defence; }
# That image, for the jobs among the parts: known only once it is in the registry.
setup_image() {
  jq --arg image "$1" '.parameters.setupImage = { value: $image }' "$WORK/parts.parameters.json" > "$WORK/parts.parameters.new"
  mv "$WORK/parts.parameters.new" "$WORK/parts.parameters.json"
}
parameters() { # <template> <parameters as JSON>
  jq -n --argjson p "$2" '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0", parameters: $p }' > "$WORK/$1.parameters.json"
}
is_on() { jq -e --arg n "$1" '.on | index($n) != null' "$WORK/on.json" > /dev/null; }
# One word for all of it, which says nothing about it: the subscription's own identifier is in it.
parts_sum() { group; { cat "$WORK/group"; jq -cS '[.on, .values]' "$WORK/on.json"; } | sha256sum | cut -c1-64; }

# What is on, and what that costs a month, for the page that is read before the second approval.
parts_shown() {
  local left
  say "### What is on, and what it costs a month"
  say ""
  jq -r --slurpfile p "$WORK/on.json" '
    def money: if .[0] == .[1] then "\(.[0])" else "\(.[0]) to \(.[1])" end;
    $p[0].on as $on | "| | Part | What it is for | Euro a month |", "|---|---|---|---|", "| on | the server itself | docs/azure.md | \(.server.euro | money) |",
    (.parts[] | "| \(if .name as $n | $on | index($n) then "**on**" else "off" end) | `\(.name)` | \(.what) | \(.euro | money)\(if .and then ", and \(.and)" else "" end) |"),
    "", "Together, for what is on: about \([.server.euro, (.parts[] | select(.name as $n | $on | index($n)) | .euro)] | [(map(.[0]) | add), (map(.[1]) | add)] | map(ceil) | money) euro a month before VAT, at the list prices of \(.read_on) (\(.source)). Not in it: what stands after \"and\"."' "$PARTS_LIST" | tee -a "$GITHUB_STEP_SUMMARY"
  say ""
  # Azure leaves what a template does not name any more: switched off is not taken away.
  left=$(az resource list --resource-group "$GROUP" --query "[?tags.part].tags.part" -o tsv 2> "$WORK/error") || unclear "what is left of parts that are off" "Nothing was changed"
  while IFS= read -r left; do
    [ -n "$left" ] || continue
    if is_on "$left"; then continue; fi
    if [ "$left" = vault ]; then say "- \`vault\` is off, and its key is still there and paid for. **The server's keys may still be wrapped by it: delete nothing before infra/azure/services/vault.md, To switch it off**"
    elif [ "$left" = evidence ]; then say "- \`evidence\` is off, and its ledger is still there and paid for, more than four times any other part. **Deleting it deletes every proof in it for good: infra/azure/services/evidence.md, Switching it off, comes first**"
    else say "- \`$left\` is off, and pieces of it are still there and paid for. How to take them away: docs/azure.md, Switching a part off"; fi
  done < <(sort -u <<< "$left")
  copy_moves
  if { is_on mail || is_on m365; } && ! jq -e '.values.companies // [] | length > 0' "$WORK/on.json" > /dev/null; then
    say "- \`mail\` or \`m365\` is on, and no company is named as made up (\`companies\` in AZURE_PARTS_VALUES): no invoice will be taken in"
  fi
  say ""
}

# The copy of the audit logs in another place than the server there is now has it: said before it is approved, since the new one knows nothing.
copy_moves() {
  local to=AZURE_AUDIT_COPY_HOST
  is_on auditCopy && server_there || return 0
  if copy_in_files; then to=AZURE_AUDIT_COPY_BLOBS; fi
  if ! jq -e '[.properties.template.containers[]?.env[]?.name] | any(.[]; . == "AZURE_AUDIT_COPY_HOST" or . == "AZURE_AUDIT_COPY_BLOBS")' "$WORK/there.json" > /dev/null; then
    say "- **\`auditCopy\` is new for the server that runs: it begins with nothing, and takes each ledger as it is now for the newest.** Was the disk put back to an earlier day, or was the copy on before and switched off? Then compare with the bank first (infra/azure/services/auditCopy.md, Moving it)"
    return 0
  fi
  jq -e --arg to "$to" '[.properties.template.containers[]?.env[]?.name] | any(.[]; . == "AZURE_AUDIT_COPY_HOST" or . == "AZURE_AUDIT_COPY_BLOBS") and (index($to) == null)' "$WORK/there.json" > /dev/null || return 0
  say "- **\`auditCopy\` moves to another place, and begins there with nothing.** A ledger that is an older one at that moment is then taken for the newest. Read infra/azure/services/auditCopy.md, Moving it, before you approve"
}

# In the job that changes things, before it does: what is in GitHub now is what was shown and approved.
parts_same() {
  parts_read
  [ -n "${SHOWN:-}" ] && [ "$(parts_sum)" = "$SHOWN" ] || stop "AZURE_PARTS or AZURE_PARTS_VALUES is not what the what-if showed: it was changed after that. Nothing was changed at Azure. Start again, and read the new what-if"
}

# A secret is put in the vault by hand. One that is not there is said here, by its name, and not by a code of Azure's.
part_secrets() {
  local name
  copy_role
  in_vault "The server that runs was not touched"
  while IFS= read -r name; do
    lies_there "$name" || stop "the secret $name is not in the vault, and a part that is on needs it. Its page in infra/azure/services/ says how to put it there. The server that runs was not touched"
  done < <(secret_names)
}
# auditCopy keeps its files with a role of its own. Only an owner of the subscription can make one, so it is looked for here, and
# said by its name. In the list, as with the secrets: how Azure says that there is no such role is not relied on.
copy_in_files() { is_on auditCopy && jq -e '(.values.auditCopy.store // "file") == "file"' "$WORK/on.json" > /dev/null; }
copy_role() {
  copy_in_files || is_on defence || return 0
  group
  ask_at get "$ARM$(cat "$WORK/group")/providers/Microsoft.Authorization/roleDefinitions?api-version=$API_ROLES&\$filter=type%20eq%20'CustomRole'" "$WORK/own-roles.json" && jq -e '.value | type == "array"' "$WORK/own-roles.json" > /dev/null || unclear "the roles that were made here" "The server that runs was not touched"
  ! is_on defence || jq -e --slurpfile list "$PARTS_LIST" '($list[0].parts[] | select(.name == "defence") | .role) as $r | any(.value[]; .name == $r)' "$WORK/own-roles.json" > /dev/null || stop "defence is switched on by the owner of the subscription first, and that was not done. In the Cloud Shell: bash owner.sh defence (infra/azure/services/defence.md). The server that runs was not touched"
  copy_in_files || return 0
  jq -e --arg r "$ADDS_ROLE" 'any(.value[]; .name == $r)' "$WORK/own-roles.json" > /dev/null || stop "auditCopy needs a role that only the owner of the subscription can make, and it is not there. In the Cloud Shell: bash owner.sh ready (docs/azure.md, Switching a part on). The server that runs was not touched"
}
# The secrets that the parts that are on need: of the two with a proof of who they are, only where that is a secret.
secret_names() { jq -r --slurpfile p "$WORK/on.json" '$p[0] as $p | .parts[] | select(.secret) | select(.name as $n | $p.on | index($n)) | select(($p.values[.name].proof // "secret") == "secret") | .secret' "$PARTS_LIST"; }

# Makes what is on, while the server that runs still does, and keeps what the new one has to be given.
parts() {
  local n round=1 name=parts
  [ -s "$WORK/on.json" ] || stop "which parts are on was not read"
  no_parts
  if jq -e '(.on - ["vault"] | length) == 0 and (.values.companies // [] | length) == 0' "$WORK/on.json" > /dev/null; then say "- No part is on beside the server"; return 0; fi
  part_secrets
  if has_job; then
    # A first start has pushed it already.
    [ -s "$WORK/setup.image" ] || push_setup
    setup_image "$(cat "$WORK/setup.image")"
  fi
  while ! deploy_seen parts "$WORK/parts.parameters.json" "$name"; do
    leave_out "$name" || stop "a part was not made. The server that runs was not touched. Repair it, or take the part out of AZURE_PARTS, and start this again"
    if jq -e '.on - ["vault"] | length == 0' "$WORK/on.json" > /dev/null; then say "- No part is on beside the server"; return 0; fi
    round=$((round + 1)) name="parts-$round"
  done
  for ((n = 1; n <= TRIES; n++)); do
    if az deployment group show --resource-group "$GROUP" --name "purser-$name-$RUN" --query properties.outputs -o json > "$WORK/outputs.json" 2> "$WORK/error" && jq -e '(.settings.value | type) == "array" and (.secrets.value | type) == "array"' "$WORK/outputs.json" > /dev/null; then
      jq '{ settings: .settings.value, secrets: .secrets.value }' "$WORK/outputs.json" > "$WORK/made.json"
      say "- Parts in place: $(jq -r '.on - ["vault"] | join(", ")' "$WORK/on.json")"
      # A server that is given this copy pays nothing while its tables are not there, so they are made before it. Made already: nothing changes.
      if is_on auditCopy; then run_job purser-audit-copy 900 "The copy of the audit logs is not set up, and a server that asks it would pay nothing. The server that runs was not touched"; fi
      return 0
    fi
    sleep "$POLL"
  done
  unclear "the parts that were made" "The server that runs was not touched"
}
# One that Azure did not make keeps the others off no longer: it is left out, with those that need it, and the run goes on and ends
# red. Never one that is on in the server there is now: that server may be guarded by it, and it would be gone without a word. And
# only when Azure names the parts that failed; anything else that failed stops the run, as does a second failure of the same.
leave_out() { # <the deployment's name>
  local out used why
  why=$(codes)
  az deployment operation group list --resource-group "$GROUP" --name "purser-$1-$RUN" --query "[?properties.provisioningState=='Failed'].properties.targetResource.resourceName" -o tsv > "$WORK/failed" 2> "$WORK/error" || return 1
  out=$(jq -ncR --slurpfile p "$WORK/on.json" --slurpfile list "$PARTS_LIST" '
    [inputs | select(. != "")] as $failed | $list[0].parts as $parts | $p[0].on as $on
    | [$failed[] | . as $f | [$parts[].name | select("part-" + (gsub("(?<c>[A-Z])"; "-" + .c) | ascii_downcase) == $f)][0]] as $named
    | if $failed == [] or any($named[]; . == null) then empty else
        [$named | recurse(. as $o | ([$parts[] | select(.needs - $o != .needs) | .name] - $o) as $more | if $more == [] then empty else $o + $more end)] | last | unique | map(select(. as $n | $on | index($n))) end' < "$WORK/failed") || return 1
  [ -n "$out" ] && [ "$out" != "[]" ] || return 1
  used='[]'
  if server_there; then used=$(jq -c --argjson out "$out" --slurpfile list "$PARTS_LIST" '[.properties.template.containers[]?.env[]?.name] as $env | [$list[0].parts[] | select(.name as $n | $out | index($n)) | select(.told as $t | $env | index($t)) | .name]' "$WORK/there.json") || return 1; fi
  if [ "$used" != "[]" ]; then echo "$(jq -r 'join(", ")' <<< "$used") is on in the server there is now, so the run does not go on without it"; return 1; fi
  jq --argjson out "$out" '.on -= $out' "$WORK/on.json" > "$WORK/on.new" && mv "$WORK/on.new" "$WORK/on.json" || return 1
  jq -r 'join(", ")' <<< "$out" >> "$WORK/left-out"
  say "- **Not made, and left out: $(jq -r 'join(", ")' <<< "$out")** ($why). The whole answer: portal, $GROUP, Deployments, purser-$1-$RUN. The others go on"
  parts_parameters || return 1
  if has_job; then setup_image "$(cat "$WORK/setup.image")" || return 1; fi
}
no_parts() { echo '{ "settings": [], "secrets": [] }' > "$WORK/made.json"; }

# The server's identity has the rights of the parts that are on. Azure takes none away by itself, so this does, for the ones that
# are off, once the new server is healthy: it does not use them any more. Not for the vault: the keys may still be wrapped by it.
rights() {
  local who id left
  [ -s "$WORK/on.json" ] || stop "which parts are on was not read"
  ask get Microsoft.ManagedIdentity/userAssignedIdentities/purser-server 2024-11-30 "$WORK/identity.json" || unclear "the server's identity" "The server runs; its rights were not looked at"
  who=$(jq -er '.properties.principalId | select(test("^[0-9a-fA-F-]{36}$"))' "$WORK/identity.json") || stop "the server's identity has no principal; the server runs, and its rights were not looked at"
  ask_all Microsoft.Authorization/roleAssignments "$API_ROLES" "$WORK/roles.json" || unclear "who has which rights" "The server runs; the rights of parts that are off may still be there"
  while IFS=$'\t' read -r left id; do
    take_right "$left" "$id"
    say "- A right for \`$left\`, which is off, was taken from the server"
  done < <(jq -r --arg who "$who" --slurpfile p "$WORK/on.json" --slurpfile list "$PARTS_LIST" '
    .value[] | select(.properties.principalId == $who) | . as $r | $list[0].parts[] | select(.right) | select(.name as $n | $p[0].on | index($n) == null)
    | select(.right as $re | $r.properties.scope | test($re)) | "\(.name)\t\($r.id)"' "$WORK/roles.json")
  if ! is_on fraudlab; then lab_ends; fi
  # The last thing of the run: it is not green when something that was asked for is not there.
  [ ! -s "$WORK/left-out" ] || stop "the server runs, without what Azure did not make: $(paste -sd ',' "$WORK/left-out" | sed 's/,\([^ ]\)/, \1/g'). Repair that, or take it out of AZURE_PARTS, and run a new version"
}
take_right() { # <the part> <the right's own address>: only what is in this group
  [[ "$2" == "$(cat "$WORK/group")"/*/providers/Microsoft.Authorization/roleAssignments/* ]] || stop "a right has an address that is not in $GROUP; the server runs, and that right was not taken away"
  ask_at delete "$ARM$2?api-version=$API_ROLES" "$WORK/deleted.json" || [ $? = 4 ] || stop "a right for $1, which is off, could not be taken away ($(codes)). The server runs. Start this again, or remove it in the portal"
}
# The lab is the one part that does something by itself: left there, its job would attack this sandbox every night after it was
# switched off. So the job is taken away, and what its own identity may do. Its records stay.
lab_ends() {
  local code=0 who id
  if there Microsoft.App/jobs/purser-fraud-lab "$API_APP" "the fraud lab's job" "The server runs; the lab may still attack it every night"; then
    ask delete Microsoft.App/jobs/purser-fraud-lab "$API_APP" "$WORK/deleted.json" || [ $? = 4 ] || stop "the job of \`fraudlab\`, which is off, could not be taken away ($(codes)), so it still attacks this sandbox every night. The server runs. Start this again, or delete purser-fraud-lab in the portal"
    say "- The nightly job of \`fraudlab\`, which is off, was taken away"
  fi
  ask get Microsoft.ManagedIdentity/userAssignedIdentities/purser-fraud-lab 2024-11-30 "$WORK/identity.json" || code=$?
  [ "$code" != 4 ] || return 0
  [ "$code" = 0 ] || unclear "the fraud lab's identity" "The server runs; what the lab may do was not looked at"
  who=$(jq -er '.properties.principalId | select(test("^[0-9a-fA-F-]{36}$"))' "$WORK/identity.json") || stop "the fraud lab's identity has no principal; the server runs, and what the lab may do was not looked at"
  while IFS= read -r id; do
    take_right fraudlab "$id"
    say "- A right of the lab's own, which is off, was taken away"
  done < <(jq -r --arg who "$who" '.value[] | select(.properties.principalId == $who) | .id' "$WORK/roles.json")
}

# What a deployment would change: the kind of change, the type, and which properties. No name's tail and no value.
changes() { # <template> <parameters or nothing> <title>
  local more=()
  [ -z "$2" ] || more=(--parameters "@$2")
  az deployment group what-if --resource-group "$GROUP" --template-file "$BUNDLE/$1.json" "${more[@]}" --no-pretty-print -o json > "$WORK/what-if.json" 2> "$WORK/error" || stop "the what-if of $1 failed ($(codes))"
  say "### $3"
  say ""
  jq -r '
    [.changes[] | select(.changeType != "Ignore" and .changeType != "NoChange")] as $c
    | if ($c | length) == 0 then "Nothing changes." else
        "| | What | Which properties |", "|---|---|---|",
        ($c[] | "| \(.changeType) | \(.resourceId | split("/providers/") | last | split("/") | [.[0]] + [.[1:] | to_entries[] | select(.key % 2 == 0) | .value] | join("/")) | \([.delta // [] | .[].path] | unique | join(", ")) |")
      end' "$WORK/what-if.json" | tee -a "$GITHUB_STEP_SUMMARY"
  say ""
  if jq -e 'any(.changes[]; .changeType == "Delete")' "$WORK/what-if.json" > /dev/null; then stop "it would delete something: nothing here is meant to"; fi
}
# Azure can only compare what stands on something that is there. Before that: what the template makes, from the template.
planned() { # <template> <title> <the modules in it that are on, as JSON>
  say "### $2"
  say ""
  say "Cannot be compared yet: what it stands on is not there. It makes:"
  say ""
  jq -r --argjson on "$3" '
    def each: .resources | if type == "object" then to_entries[] else .[] | { key: "", value: . } end | select(.value.existing != true);
    # All of a module that is on, with the modules inside it; what stands under a condition of its own may not be made.
    def made: each | if .value.type == "Microsoft.Resources/deployments" then .value.properties.template | made else .value.type + (if .value.condition then " (not always)" else "" end) end;
    [each | if .value.type == "Microsoft.Resources/deployments" then select(.key as $k | $on | index($k)) | .value.properties.template | made else .value.type end] | group_by(.) | .[] | "- \(length) × \(.[0])"' "$BUNDLE/$1.json" | tee -a "$GITHUB_STEP_SUMMARY"
  say ""
}

# A name for an image that is not in the registry yet: it always shows as a change.
not_pushed() { echo "not.pushed.yet/purser@sha256:$(printf '0%.0s' {1..64})"; }

what_if() {
  local line
  parts_read
  echo "parts=$(parts_sum)" >> "$GITHUB_OUTPUT"
  no_parts
  if [ "$WHAT" != "check the share" ]; then parts_shown; copy_apart; changes foundation "$WORK/foundation.parameters.json" "The foundation: network, storage, vault, registry, logs, identities, environment"; fi
  if [ "$WHAT" != "new version" ]; then
    if [ "$WHAT" = "first start" ]; then keys_fit; fi
    if there "Microsoft.App/managedEnvironments/purser" "$API_APP" "the environment" "Nothing was changed"; then
      not_pushed > "$WORK/setup.image"
      jobs_parameters
      changes jobs "$WORK/jobs.parameters.json" "The setup jobs"
    else
      planned jobs "The setup jobs" "$(is_on vault && echo '["wrapping"]' || echo '[]')"
    fi
  fi
  if [ "$WHAT" = "check the share" ]; then return 0; fi
  if jq -e '.on - ["vault"] | length > 0' "$WORK/on.json" > /dev/null; then
    if there "Microsoft.App/managedEnvironments/purser" "$API_APP" "the environment" "Nothing was changed"; then
      part_secrets
      while IFS= read -r line; do say "- **Something is in the vault under \`$line\`; whether it is right cannot be seen from here.** $([ "$line" = fraud-lab-key ] && echo "The lab looks at it first, at night, and its page then says what was wrong" || { [ "$line" = load-test-key ] && echo "The load looks at it first, when you start one"; } || echo "The new server looks at its form before the old one is stopped, and nobody but Microsoft can say whether it is still good"): see that it is the secret itself, and not its id"; done < <(secret_names)
      say ""
      changes parts "$WORK/parts.parameters.json" "The parts"
    else
      [ -z "$(secret_names)" ] || stop "a part that is on needs a secret that is put in the vault by hand ($(secret_names | paste -sd ' ' -)), and there is no vault before the first start. Take that part out of AZURE_PARTS for now"
      copy_role
      planned parts "The parts" "$(jq -c .on "$WORK/on.json")"
    fi
    say "The server below is shown without the settings of these parts: they are known once the parts are made."
    say ""
  fi
  if server_there; then
    key_versions
    app_parameters "$(not_pushed)"
    changes app "$WORK/app.parameters.json" "The server"
  else
    planned app "The server" "[]"
  fi
}

foundation() {
  [ -s "$WORK/on.json" ] || stop "which parts are on was not read"
  copy_apart
  local n
  for ((n = 1; ; n++)); do
    deploy foundation "$WORK/foundation.parameters.json" && break
    # A vault's fence takes a while to let in who it was just told to let in. Applied again, the template changes nothing else.
    [[ $n -lt 4 && " $(codes) " == *" ForbiddenByFirewall "* ]] || stop "the foundation was not made; what is there stays, and the same run can be started again"
    echo "The vault does not let Azure's management in yet: once more in a while"
    sleep "$((POLL * 6))"
  done
  say "- Foundation in place"
}

deploy() { # <template> <parameters or nothing> <another name than the template's, or nothing>
  local more=()
  [ -z "$2" ] || more=(--parameters "@$2")
  az deployment group create --resource-group "$GROUP" --name "purser-${3:-$1}-$RUN" --mode Incremental --template-file "$BUNDLE/$1.json" "${more[@]}" -o none > /dev/null 2> "$WORK/error" && return 0
  echo "Azure refused it: $(codes) (the whole answer: portal, $GROUP, Deployments, purser-${3:-$1}-$RUN)"
  what_failed "purser-${3:-$1}-$RUN"
  return 1
}

# Of what failed: in which part, what kind of thing, and Azure's code for it. No name or id of anything of ours: this log is public.
what_failed() { # <the deployment's name>. Says nothing where Azure does not answer; the run stops for its own reason
  local part said codes='[.properties.statusMessage | .. | objects | .code? | strings | select(test("^[A-Za-z]{3,60}$"))] | unique | map(select(test("^(DeploymentFailed|ResourceDeploymentFailure)$") | not)) | join(" ")'
  operations "$1" "$WORK/of-it.json" || return 0
  jq -r "select(.properties.targetResource.resourceName | test(\"^part-[a-z-]{2,20}\$\")) | [.properties.targetResource.resourceName, ($codes)] | @tsv" "$WORK/of-it.json" | sort -u > "$WORK/failed-parts" || return 0
  while IFS=$'\t' read -r part said; do
    echo "  $part: $said"
    part_failed "$part" "    " "$codes"
  done < "$WORK/failed-parts"
}
# A part has a deployment of its own, unless Azure refused it before it began; and one of ours may have another in it (`auditCopy`).
part_failed() { # <its deployment> <how far in> <the filter for the codes> <how many deeper>
  local inner
  operations "$1" "$WORK/of-$1.json" || return 0
  jq -r "select(.properties.targetResource.resourceType | test(\"^[A-Za-z]+([.][A-Za-z]+)+(/[A-Za-z]+)+\$\")) | \"$2\\(.properties.targetResource.resourceType): \\($3)\"" "$WORK/of-$1.json" | sort -u || true
  [ "${4:-2}" -gt 0 ] || return 0
  jq -r 'select(.properties.targetResource.resourceType == "Microsoft.Resources/deployments") | .properties.targetResource.resourceName | select(test("^(part|purser)-[a-z-]{2,30}$"))' "$WORK/of-$1.json" | sort -u > "$WORK/inner-$1" || return 0
  while read -r inner; do part_failed "$inner" "$2  " "$3" "$((${4:-2} - 1))"; done < "$WORK/inner-$1"
}
operations() { # <a deployment's name> <where to>: its failed operations, one JSON object after the other
  az deployment operation group list --resource-group "$GROUP" --name "$1" --query "[?properties.provisioningState=='Failed']" -o json > "$2.all" 2> /dev/null && jq -c '.[]? | select(.properties.targetResource.resourceName and .properties.targetResource.resourceType)' "$2.all" > "$2" 2> /dev/null
}

# The first time a job or the server is made, Azure may not see its identity yet and says that it cannot read the keys with it
# (azure-container-apps issue 1174: about one in three first times, and never later). Asked again a little later, it can.
# The same for a part whose job is given a secret of the vault by an identity made in that same deployment (`fraudlab`), and for a
# right given to an identity that the directory does not have everywhere yet (PrincipalNotFound). And for two pieces that are asked
# for right after what they stand on: a rule after its table, and the administrator after the database.
deploy_seen() { # <template> <parameters> <another name than the template's, or nothing>
  local n
  for ((n = 1; ; n++)); do
    deploy "$1" "$2" "${3:-}" && return 0
    [ "$n" -lt 4 ] && grep -qE 'Unable to get value using Managed identity|IdentityDoesNotExist|PrincipalNotFound|InvalidOutputTable|AadAuthOperationCannotBePerformedWhenServerIsNotAccessible' "$WORK/error" || return 1
    echo "Azure does not see everything new yet: once more in a while"
    sleep "$((POLL * 3))"
  done
}

# An image of the build job, as it was attested, into the registry; from here on it is known by its digest.
# Before it sends a layer, skopeo asks the registry whether it is there, and the registry may answer a yes with an address of
# Azure's storage, which this job cannot reach. Microsoft documents that for downloads and not for this question, so it is not
# relied on either way: each run's image has a repository of its own, which has nothing yet, and a memory of its own of where
# layers are, so skopeo does not look for them in the run's other repository.
push() { # <image>
  local registry token digest
  only Microsoft.ContainerRegistry/registries
  registry=$(cat "$WORK/only")
  token=$(az acr login --name "$registry" --expose-token --query accessToken -o tsv 2> "$WORK/error") || stop "the registry did not let this identity in ($(codes))"
  hide "$token"
  skopeo login "$registry.azurecr.io" --username 00000000-0000-0000-0000-000000000000 --password-stdin <<< "$token" > /dev/null 2> "$WORK/error" || stop "the registry did not take the sign-in"
  XDG_DATA_HOME="$WORK/skopeo-$1" skopeo copy --quiet --retry-times 3 --digestfile "$WORK/$1.digest" "docker-archive:$IMAGES/$1.tar" "docker://$registry.azurecr.io/purser-$1-r$RUN:$COMMIT" > /dev/null 2> "$WORK/error" || stop "the image $1 did not get into the registry"
  digest=$(cat "$WORK/$1.digest")
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || stop "the registry gave no digest for the image $1"
  echo "$registry.azurecr.io/purser-$1-r$RUN@$digest" > "$WORK/$1.image"
  say "- Image \`$1\`: \`$digest\`"
  skopeo logout "$registry.azurecr.io" > /dev/null
}
push_server() { push server; }
push_setup() { push setup; }

# The last few images of each kind stay, and any that a version or a job still names. The server is healthy by now: whatever
# goes wrong here is a warning, and with any doubt nothing is removed.
tidy() {
  (
    stop() { echo "::warning::$*"; exit 1; }
    remove_old_images
  ) || echo "::warning::the old images were not, or not all, removed; the server is not touched by that"
}
remove_old_images() {
  local registry repos kind repo path code
  only Microsoft.ContainerRegistry/registries
  registry=$(cat "$WORK/only")
  : > "$WORK/used"
  for path in "containerApps/$APP" "containerApps/$APP/revisions" jobs/purser-keys jobs/purser-share-check jobs/purser-first-start jobs/purser-settings-check jobs/purser-fraud-lab jobs/purser-audit-copy jobs/purser-backup-drill jobs/purser-defence-look; do
    code=0
    case "$path" in
      */revisions) ask_all "Microsoft.App/$path" "$API_APP" "$WORK/uses.json" || code=$? ;;
      *) ask get "Microsoft.App/$path" "$API_APP" "$WORK/uses.json" || code=$? ;;
    esac
    [ "$code" != 4 ] || continue
    [ "$code" = 0 ] || stop "which images are in use is not known, so none was removed"
    jq -r '.. | objects | .image? // empty | strings' "$WORK/uses.json" >> "$WORK/used" || stop "which images are in use could not be read, so none was removed"
  done
  repos=$(az acr repository list --name "$registry" -o tsv 2> "$WORK/error") || stop "the registry's list could not be read, so no image was removed"
  for kind in server setup; do
    while IFS= read -r repo; do
      [ -n "$repo" ] || continue
      if grep -qF "/$repo@" "$WORK/used"; then continue; fi
      if az acr repository delete --name "$registry" --repository "$repo" --yes > /dev/null 2> "$WORK/error"; then say "- Old image removed: \`$repo\`"; else echo "::warning::$repo could not be removed"; fi
    done < <({ grep -E "^purser-$kind-r[0-9]+-[0-9]+$" <<< "$repos" || true; } | sed 's/^\(.*-r\)\([0-9]*\)-\([0-9]*\)$/\2 \3 &/' | sort -k1,1nr -k2,2nr | tail -n "+$((KEEP_IMAGES + 1))" | cut -d' ' -f3)
  done
}

# ---- The first start, and the check that comes before it.

# The key in the HSM is known from the newest foundation that was made, in this run or an earlier one.
jobs_parameters() {
  az deployment group list --resource-group "$GROUP" --query "sort_by([?starts_with(name, 'purser-foundation-') && properties.provisioningState == 'Succeeded'], &properties.timestamp)[-1].properties.outputs" -o json > "$WORK/foundation.json" 2> "$WORK/error" || unclear "the foundation that was made" "The jobs were not changed"
  # Nothing at all: no foundation yet.
  [ -s "$WORK/foundation.json" ] || echo null > "$WORK/foundation.json"
  jq -n --arg image "$(cat "$WORK/setup.image")" --slurpfile made "$WORK/foundation.json" '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0", parameters: { image: { value: $image }, vaultKey: { value: ($made[0].vaultKey.value // "") }, previousVaultKey: { value: ($made[0].previousVaultKey.value // "") } } }' > "$WORK/jobs.parameters.json"
}
jobs_ready() {
  local vault
  jobs_parameters
  # Without this, the first start would put the keys in plain when the list of what was made is behind.
  vault=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.KeyVault/vaults --query "[?starts_with(name, 'purser-kek-')].name" -o tsv 2> "$WORK/error") || unclear "the vaults" "The jobs were not changed"
  if [ -n "$vault" ] && ! jq -e '.parameters.vaultKey.value != ""' "$WORK/jobs.parameters.json" > /dev/null; then
    # Off on purpose, the foundation names none: right when nothing is wrapped by it, and never to be got past by starting again when something is.
    if is_on vault; then stop "there is a key in the HSM, and the newest foundation does not name it: the keys would be made in plain. Start this again; nothing was made"; fi
    keys_fit
  fi
  deploy jobs "$WORK/jobs.parameters.json" || stop "the setup jobs were not made"
}

runs_of() { # <job>; 4: there is no such job
  local code=0
  ask_all "Microsoft.App/jobs/$1/executions" "$API_APP" "$WORK/executions.json" || code=$?
  [ "$code" != 5 ] || unclear "the job $1" "Look in the portal whether it still runs"
  return "$code"
}
# Why a job failed, in its own words, so that nobody has to look for them in the portal. Only the lines our own programs write as
# JSON, and of those only the fields named here: this log is public, so an address or an identifier in them is taken out. Whatever
# goes wrong here changes nothing: the job failed already, and the run says so.
said() { # <JobName or ContainerAppName> <its name> <since>
  local id n line same=0 before=""
  ask get Microsoft.OperationalInsights/workspaces/purser-logs "$API_LOGS" "$WORK/workspace.json" || { echo "The workspace with the logs did not answer ($(codes))"; return 0; }
  id=$(jq -r '.properties.customerId // ""' "$WORK/workspace.json")
  [[ "$id" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "The workspace with the logs has no identifier to ask with"; return 0; }
  hide "$id"
  jq -n --arg what "$1" --arg name "$2" --arg since "$3" '{ query: "ContainerAppConsoleLogs | where \($what) == \"\($name)\" and TimeGenerated >= datetime(\($since)) | order by TimeGenerated asc | project Log | take 500" }' > "$WORK/question.json"
  echo "Its own words reach the log some minutes later: waiting for them"
  for ((n = 1; n <= LOG_TRIES; n++)); do
    if az rest --method post --url "$LOGS/v1/workspaces/$id/query" --resource "$LOGS" --headers Content-Type=application/json --body "@$WORK/question.json" -o json > "$WORK/answer.json" 2> "$WORK/error"; then
      jq -r '
        def clean: tostring | gsub("[[:cntrl:]]+"; " ") | gsub("https?://[^ \"\u0027]+"; "<address>")
          | gsub("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"; "<id>") | gsub("[A-Za-z0-9.-]+\\.(windows\\.net|azure\\.net|azure\\.com|azurecr\\.io|azurecontainerapps\\.io)[^ ]*"; "<address>")
          | gsub("([0-9]{1,3}\\.){3}[0-9]{1,3}"; "<address>") | .[0:300];
        [.tables[0].rows[]?[0] | fromjson? | objects | select(.event | type == "string")
          | [to_entries[] | select(.key | IN("event", "part", "ok", "passed", "by", "machines", "type", "options", "killed", "commits", "frozen", "opened_after_ms", "taken_over_after_ms", "why", "error", "at", "code", "bytes", "bytes_on_share", "bytes_by_header", "empty_pages", "waited_ms")) | "\(.key): \(.value | clean)"] | "- " + join(", ")] | .[-40:][]' "$WORK/answer.json" > "$WORK/said" 2> "$WORK/error" || : > "$WORK/said"
      # They come in parts, and the last one says why (run 7, 30 Dec 2026, stopped at the first part): when nothing was added for a while.
      if [ -s "$WORK/said" ] && [ "$(cat "$WORK/said")" = "$before" ]; then same=$((same + 1)); else same=0; fi
      before=$(cat "$WORK/said")
      if [ "$same" -ge "$LOG_QUIET" ] || { [ -n "$before" ] && [ "$n" = "$LOG_TRIES" ]; }; then
        say "What \`$2\` said:"
        say ""
        while IFS= read -r line; do say "$line"; done < "$WORK/said"
        say ""
        return 0
      fi
    elif refused; then
      echo "The logs may not be read from here ($(codes))"
      return 0
    fi
    sleep "$POLL"
  done
  echo "Nothing came in time. In the first hour and a half after the logs were set up Azure may keep none: then the check has to run again"
}
run_job() { # <job> <seconds> <what to say when it did not succeed, or nothing>
  local before execution="" status="not started" by since
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  runs_of "$1" || stop "the job $1 is not there"
  before=$(jq -c '[.value[].name]' "$WORK/executions.json")
  # The answer may come without the run's name, or not at all, so the new one is found on the list.
  ask post "Microsoft.App/jobs/$1/start" "$API_APP" "$WORK/started.json" || {
    ! refused || stop "Azure refused to start the job $1 ($(codes)); it did not run"
    echo "Azure did not confirm the start of $1; its list of runs is looked at"
  }
  by=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$by" ]; do
    runs_of "$1" || stop "the job $1 is not there"
    read -r execution status < <(jq -r --argjson before "$before" '[.value[] | select(.name as $n | $before | index($n) | not)] | first | if . == null then "none none" else "\(.name) \(.properties.status // .status // "Unknown")" end' "$WORK/executions.json")
    case "$status" in
      Succeeded) say "- \`$1\`: succeeded"; return 0 ;;
      Failed | Stopped | Degraded) break ;;
    esac
    sleep "$POLL"
  done
  [ "$status" != Failed ] || said JobName "$1" "$since"
  echo "All that $execution said is in the workspace purser-logs: ContainerAppConsoleLogs | where JobName == '$1' | order by TimeGenerated desc"
  stop "the job $1 did not succeed ($status)${3:+. $3}"
}
# Was the data folder made? Only the job that makes it can say so from here.
data_made() { runs_of purser-first-start && jq -e 'any(.value[]; (.properties.status // .status) == "Succeeded")' "$WORK/executions.json" > /dev/null; }

# The Container App is there and never had a version: Azure refused the first one. Asked right after server_there. Nothing was
# ever served from it, so it is in nobody's way, and it has no keys to keep.
never_ran() {
  [ -z "$(jq -r '.properties.latestRevisionName // ""' "$WORK/there.json")" ] || return 1
  revisions || unclear "the versions of the server" "Nothing was changed"
  [ "$(jq '.value | length' "$WORK/revisions.json")" = 0 ]
}

no_server_yet() {
  if server_there; then stop "the server is there already: a first start is once. Choose \"new version\""; fi
}

# How the six keys that are there already lie in the vault: "plain", "wrapped" or both, into keys-lie. Nothing while there is no vault, or none of them.
how_keys_lie() {
  local vaults key
  : > "$WORK/keys-lie"
  vaults=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.KeyVault/vaults --query "[?!starts_with(name, 'purser-kek-')].name" -o tsv 2> "$WORK/error") || unclear "the vaults" "Nothing was made"
  [ -n "$vaults" ] || return 0
  # A first start that stopped before 30 Dec 2026 left the vault shut for Azure's management too. The foundation opens it, and
  # make_keys looks again before any key is made; the what-if, which comes before both, cannot look and says so.
  if [ "${WHAT:-}" = "first start" ]; then
    only Microsoft.KeyVault/vaults
    ask get "Microsoft.KeyVault/vaults/$(cat "$WORK/only")" "$API_VAULT" "$WORK/vault.json" || unclear "the vault" "Nothing was made"
    if [ "$(jq -r '.properties.networkAcls.bypass // ""' "$WORK/vault.json")" = None ]; then
      say "- The vault is still shut for Azure's own management. The foundation opens it, and what lies in it is looked at before a key is made"
      return 0
    fi
  fi
  in_vault "Nothing was made"
  for key in "${KEYS[@]}"; do
    lies_there "$key" || continue
    # Its tag comes from the key itself: Microsoft's example of the list shows none, and a tag left out would read as "plain".
    ask get "Microsoft.KeyVault/vaults/$(cat "$WORK/only")/secrets/$key" "$API_VAULT" "$WORK/key.json" || unclear "the key $key" "Nothing was made"
    jq -r 'if (.tags["wrapped-by"] // "") == "" then "plain" else "wrapped" end' "$WORK/key.json" >> "$WORK/keys-lie"
  done
}
# A first start that broke off after the keys were made, and `vault` was added or taken out since: the job makes no key anew, so
# each repeat would end at a server that is given keys it refuses. Asked in the what-if, so that nothing of it is made first.
keys_fit() {
  [ -s "$WORK/on.json" ] || stop "which parts are on was not read"
  how_keys_lie
  if is_on vault; then
    ! grep -q plain "$WORK/keys-lie" || stop "vault is on, and an earlier start made the server's keys in plain: they are never made anew. Take vault out of AZURE_PARTS and start this again; once the server runs, infra/azure/services/vault.md, Rotation, has the way in for such keys. Nothing was made or changed"
  else
    ! grep -q wrapped "$WORK/keys-lie" || stop "vault is off, and an earlier start made the server's keys wrapped by the key in the HSM: nothing opens them without it. Put vault back in AZURE_PARTS and start this again. Nothing was made or changed"
  fi
}
make_keys() { keys_fit; run_job purser-keys 900; }
check_share() { run_job purser-share-check 3000; }
# The job looks at the folder itself: one that is made already stays as it is (setup/firstStart.ts). An earlier run on the list
# says nothing about the share that is there now.
first_start() { run_job purser-first-start 1200; }

# ---- The server.

# Each key's address with its version, from Azure's management, which gives no value. A server that runs keeps the versions it
# was given: a value put in the vault since then would not open what is written, so it is not used, and that is said.
key_versions() {
  local key found="{}" by="{}" had now
  in_vault "The server that runs was not touched"
  for key in "${KEYS[@]}"; do
    lies_there "$key" || stop "the key $key is not in the vault. Never made: do the first start. Was there: bring it back, do not make a new one"
    ask get "Microsoft.KeyVault/vaults/$(cat "$WORK/only")/secrets/$key" "$API_VAULT" "$WORK/key.json" || unclear "the key $key" "The server that runs was not touched"
    found=$(jq -c --arg key "$key" --slurpfile a "$WORK/key.json" '.[$key] = ($a[0].properties.secretUriWithVersion // error("no version"))' <<< "$found")
    by=$(jq -c --arg key "$key" --slurpfile a "$WORK/key.json" '.[$key] = { same: (($a[0].tags["same-key-as"] // "") | split(",")), wrapped: ($a[0].tags["wrapped-by"] // "") }' <<< "$by")
  done
  if server_there && ! never_ran; then
    for key in "${KEYS[@]}"; do
      had=$(jq -r --arg key "$key" '[.properties.configuration.secrets[]? | select(.name == $key) | .keyVaultUrl] | first // ""' "$WORK/there.json")
      now=$(jq -r --arg key "$key" '.[$key]' <<< "$found")
      [ -n "$had" ] || stop "the server that runs has no key $key: it was not started by this workflow"
      # The same key, wrapped again (cloud/node-host/azure/vaultSecrets.ts): the new version is used.
      if [ "$had" != "$now" ] && jq -e --arg key "$key" --arg had "${had##*/}" '.[$key].same | index($had) != null' <<< "$by" > /dev/null; then say "- The key \`$key\` was wrapped again; the new version of it is used"; continue; fi
      # Not the same: the server keeps the one it has, and with it the key that wrapped that one.
      [ "$had" = "$now" ] || by=$(jq -c --arg key "$key" --slurpfile app "$WORK/there.json" '.[$key].wrapped = ([$app[0].properties.template.containers[0].env[]? | select(.name == "PURSER_AZURE_VAULT_KEY") | .value | split("/") | last] | first // "")' <<< "$by")
      [ "$had" = "$now" ] || echo "::warning::the key $key was given another value in the vault. It is NOT used: the server keeps the one its data was written with. Find out who did that (docs/azure.md, Keys)"
      found=$(jq -c --arg key "$key" --arg had "$had" '.[$key] = $had' <<< "$found")
    done
  fi
  echo "$found" > "$WORK/keys.json"
  wrapping_key "$(jq -r '[.[].wrapped] | unique | join(" ")' <<< "$by")"
}

# The key in the HSM that wrapped the six, by its address with its version: the server is given exactly that one and opens
# nothing with another. Everything that cannot be so is refused here, while the old server still runs.
wrapping_key() { # <what the six say wrapped them>
  local vault name
  : > "$WORK/vault-key"
  vault=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.KeyVault/vaults --query "[?starts_with(name, 'purser-kek-')].name" -o tsv 2> "$WORK/error") || unclear "the vaults" "The server that runs was not touched"
  if [ -z "$1" ]; then
    [ -z "$vault" ] || echo "::warning::there is a key in the HSM, and the six keys of the server lie in plain: start the job purser-wrap-keys (infra/azure/services/vault.md)"
    return 0
  fi
  [[ "$1" =~ ^[0-9a-f]{32}$ ]] || stop "the six keys are not all wrapped by one version of the key in the HSM. Start the job purser-wrap-keys again, or find out who put another one there. The server that runs was not touched"
  [ "$(wc -w <<< "$vault")" = 1 ] || stop "the six keys are wrapped, and the vault with the key that opens them is not there. Bring it back (az keyvault recover). The server that runs was not touched"
  hide "$vault"
  ask_all "Microsoft.KeyVault/vaults/$vault/keys" "$API_VAULT" "$WORK/wrapping-keys.json" || stop "the keys in the HSM could not be listed"
  while IFS= read -r name; do
    # During a change of the key there are two, and the version is one of either: the list again, as in in_vault.
    ask_all "Microsoft.KeyVault/vaults/$vault/keys/$name/versions" "$API_VAULT" "$WORK/wrapping-versions.json" || unclear "the key in the HSM" "The server that runs was not touched"
    jq -e --arg version "$1" 'any(.value[]; .name == $version)' "$WORK/wrapping-versions.json" > /dev/null || continue
    ask get "Microsoft.KeyVault/vaults/$vault/keys/$name/versions/$1" "$API_VAULT" "$WORK/wrapping-key.json" || unclear "the key in the HSM" "The server that runs was not touched"
    [ "$(jq -r '.properties.attributes.enabled' "$WORK/wrapping-key.json")" = true ] || stop "the version of the key in the HSM that wrapped the six is disabled: a new server could not start. The server that runs was not touched"
    # As Azure writes it, with :443 or without: the server and the jobs read both (cloud/node-host/azure/vault.ts).
    jq -er '.properties.keyUriWithVersion' "$WORK/wrapping-key.json" > "$WORK/vault-key" && return 0
  done < <(jq -r '.value[].name' "$WORK/wrapping-keys.json")
  stop "the version of the key that wrapped the six is not in the HSM's vault. The server that runs was not touched"
}

app_parameters() { # <image by digest>
  local ranges
  ranges=$(jq -cn --arg list "${ALLOWED_RANGES:-}" '[$list | splits("[\\s,]+") | select(. != "")]')
  jq -e 'all(.[]; test("^[0-9.]{7,15}/[0-9]{1,2}$"))' <<< "$ranges" > /dev/null || stop "AZURE_ALLOWED_RANGES is not a list of ranges like 203.0.113.0/24"
  if [ -n "${ADMIN_KEYS:-}" ]; then
    # Hashes only. A key itself (pak_...) put here by mistake is refused, unsaid.
    grep -qE 'serial:[1-9]' <<< "$ADMIN_KEYS" && ! grep -q 'pak_' <<< "$ADMIN_KEYS" || stop "AZURE_ADMIN_KEYS must hold the entries that npm run cloud:admin-key prints, with serial:<n>, and never a key"
  else
    echo "::warning::AZURE_ADMIN_KEYS is not set in the environment azure: nobody can make a company"
  fi
  jq -n --arg image "$1" --arg commit "$COMMIT" --arg suffix "r$RUN" --arg admins "${ADMIN_KEYS:-}" --argjson allowed "$ranges" --slurpfile keys "$WORK/keys.json" --arg vaultKey "$(cat "$WORK/vault-key")" --slurpfile made "$WORK/made.json" \
    '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0",
       parameters: { image: { value: $image }, commit: { value: $commit }, suffix: { value: $suffix }, adminKeys: { value: $admins }, allowed: { value: $allowed }, keyUrls: { value: $keys[0] }, vaultKey: { value: $vaultKey }, partSettings: { value: $made[0].settings }, partSecrets: { value: $made[0].secrets } } }' > "$WORK/app.parameters.json"
}

# Everything that can be known beforehand is, while the old server still runs: whether Azure would take the new one, and whether the
# new one would take its settings, its keys and what lies in the vault for its parts. The last is asked of the new server itself:
# a job with exactly its image, settings and identity looks at them and ends (app.bicep, check).
app_valid() {
  if { ! server_there || never_ran; } && ! data_made; then stop "there is no server and no data folder yet: choose \"first start\""; fi
  key_versions
  app_parameters "$(cat "$WORK/server.image")"
  az deployment group validate --resource-group "$GROUP" --template-file "$BUNDLE/app.json" --parameters "@$WORK/app.parameters.json" -o none > /dev/null 2> "$WORK/error" || stop "Azure would refuse the new server ($(codes)). The one that runs was not touched"
  jq '.parameters.serve = { value: false }' "$WORK/app.parameters.json" > "$WORK/check.parameters.json"
  deploy_seen app "$WORK/check.parameters.json" settings-check || stop "the look at the new server's settings could not be made. The one that runs was not touched"
  run_job purser-settings-check 900 "The new server would not start with these settings, or could not be tried. The one that runs was not touched"
}

revisions() { ask_all "Microsoft.App/containerApps/$APP/revisions" "$API_APP" "$WORK/revisions.json"; } # its versions

# Deployments of the server that Azure has not finished. A run that is cancelled here goes on there, and makes its server.
in_the_making() { # their names into making; not 0: not known
  ask_all Microsoft.Resources/deployments "$API_DEPLOYMENTS" "$WORK/deployments.json" || return 5
  jq -r '.value[] | select(.name | startswith("purser-app-")) | select(.properties.provisioningState as $s | ["Succeeded", "Failed", "Canceled"] | index($s) | not) | .name' "$WORK/deployments.json" > "$WORK/making"
}

# Two servers on one set of ledgers is the worst that can happen, so the old one is gone, with every container of it, before
# there is a new one. The lease is behind this; it is not relied on. What is not clear counts as "still there".
# Each round asks in this order: is one being made (then that is cancelled), is there one, which versions, which containers. So
# what a deployment still made before it ended is seen by the questions after it.
stop_old() {
  local revision name by left code others ran="" why
  by=$((SECONDS + ${STOP_WITHIN:-600}))
  while true; do
    left=0 why=""
    if in_the_making; then
      while IFS= read -r name; do
        left=$((left + 1)) why="Azure is still making one ($name)"
        # It may have ended just now; the next round says.
        ask post "Microsoft.Resources/deployments/$name/cancel" "$API_DEPLOYMENTS" "$WORK/cancelled.json" || true
      done < "$WORK/making"
    else left=1 why="whether Azure is making one is not known"; fi

    if server_there; then
      # Cancelling a deployment does not take back what it had asked for already: the app itself says when that is over.
      if ! jq -e '.properties.provisioningState as $s | ["Succeeded", "Failed", "Canceled"] | index($s)' "$WORK/there.json" > /dev/null; then left=$((left + 1)) why="Azure is still changing it"; fi
      if ! revisions; then left=$((left + 1)) why="its versions could not be read"
      elif [ "$(jq '.value | length' "$WORK/revisions.json")" = 0 ]; then
        [ -z "$(jq -r '.properties.latestRevisionName // ""' "$WORK/there.json")" ] || { left=$((left + 1)) why="it names a version that is not on its list"; }
      else
        ran=yes
        while IFS= read -r revision; do
          left=$((left + 1)) why="$revision is still active"
          ask post "Microsoft.App/containerApps/$APP/revisions/$revision/deactivate" "$API_APP" "$WORK/deactivated.json" || why="$revision did not take the order to stop"
        done < <(jq -r '.value[] | select(.properties.active != false) | .name' "$WORK/revisions.json")
        while IFS= read -r revision; do
          code=0
          ask_all "Microsoft.App/containerApps/$APP/revisions/$revision/replicas" "$API_APP" "$WORK/replicas.json" || code=$?
          if [ "$code" = 0 ] && [ "$(jq '.value | length' "$WORK/replicas.json")" = 0 ]; then continue; fi
          # No list at all is believed only when the version itself says that it has none.
          if [ "$code" = 4 ] && jq -e --arg r "$revision" '.value[] | select(.name == $r) | .properties.replicas == 0' "$WORK/revisions.json" > /dev/null; then continue; fi
          left=$((left + 1)) why="a container of $revision is still there, or it is not known"
        done < <(jq -r '.value[].name' "$WORK/revisions.json")
      fi
    else
      # Said twice, by two different questions, before anything is started on it.
      others=$(az resource list --resource-group "$GROUP" --resource-type Microsoft.App/containerApps --query "length(@)" -o tsv 2> "$WORK/error") || others=unknown
      [ "$others" = 0 ] || { left=$((left + 1)) why="Azure says that there is no server, and a list of servers has $others"; }
    fi

    if [ "$left" = 0 ]; then break; fi
    [ "$SECONDS" -lt "$by" ] || stop "it is not certain that no server runs: $why. Nothing new was started. It may serve nobody now. Start this again, or look in the portal"
    sleep "$POLL"
  done
  if [ -n "$ran" ]; then say "- The server that ran is stopped, and no container of it is left"; else say "- No server runs"; fi
  if [ "${WHAT:-}" = "stop the server" ]; then say "- First cancel the other runs of azure-deploy, then stop: one that was not cancelled can still start a server after this. If one was under way or waiting, cancel it now and stop once more"; fi
}

app() {
  deploy_seen app "$WORK/app.parameters.json" || stop "the new server was not made, and the one before it is stopped: nothing serves now, and nothing is lost. Repair it and start this again"
}

healthy() {
  local by state="" host body="" since
  # Its first words came with the step before this one.
  since=$(date -u -d "-5 minutes" +%Y-%m-%dT%H:%M:%SZ)
  by=$((SECONDS + ${HEALTHY_WITHIN:-600}))
  while [ "$SECONDS" -lt "$by" ]; do
    # Not there yet, or no answer: asked again until the time is over.
    if ask get "Microsoft.App/containerApps/$APP/revisions/$APP--r$RUN" "$API_APP" "$WORK/revision.json"; then
      state=$(jq -r '"\(.properties.healthState // "unknown"), \(.properties.runningState // "unknown")"' "$WORK/revision.json" 2> /dev/null || echo unknown)
      if [[ "$state" =~ ^Healthy,\ Running ]]; then break; fi
    fi
    sleep "$POLL"
  done
  [[ "$state" =~ ^Healthy,\ Running ]] || said ContainerAppName "$APP" "$since"
  [[ "$state" =~ ^Healthy,\ Running ]] || stop "the new server is not healthy ($state). The one before it is stopped and stays stopped. What it says: workspace purser-logs, ContainerAppConsoleLogs (docs/azure.md, When it is not healthy)"
  revisions || unclear "the versions of the server" "The new one is healthy; look in the portal that no other is active"
  [ "$(jq '[.value[] | select(.properties.active != false)] | length' "$WORK/revisions.json")" = 1 ] || stop "not exactly one version of the server is active: see in the portal that only the newest is"
  if [ -n "${ALLOWED_RANGES:-}" ]; then say "- Healthy by Azure's own checks. Not asked from here: only the allowed ranges reach it"; return 0; fi
  server_there || stop "the server is not there"
  host=$(jq -er '.properties.configuration.ingress.fqdn' "$WORK/there.json")
  hide "$host"
  for _ in 1 2 3 4 5 6; do
    body=$(curl -sS --max-time 20 --proto '=https' "https://$host/-/ready" 2> /dev/null || true)
    [ "$body" != '{"state":"ready"}' ] || break
    sleep "$POLL"
  done
  [ "$body" = '{"state":"ready"}' ] || stop "Azure calls the new server healthy, and it does not answer over https"
  curl -sS --max-time 20 --proto '=https' "https://$host/v1/health" 2> /dev/null | grep -qF "$COMMIT" || stop "the server that answers is not the one of this commit"
  say "- Ready over https, and it is this commit. Its address: portal, $GROUP, Container App $APP, Application Url"
}

case "${1:-}" in
  sign_in | what_if | parts_same | foundation | push_server | push_setup | jobs_ready | no_server_yet | make_keys | check_share | first_start | parts | app_valid | stop_old | app | healthy | tidy | rights) "$1" ;;
  *) stop "no such step" ;;
esac
