#!/usr/bin/env bash
# The steps of .github/workflows/azure-deploy.yml: the sandbox of Purser Cloud on Azure, test money only. Each is one word:
#   bash infra/azure/deploy.sh <step>
# It runs only in that workflow, after its sign-in, with the files the build job made and attested in $BUNDLE. The public log
# gets words and names, never an identifier of the subscription, an address of the sandbox or a value.
set -euo pipefail
umask 077

GROUP=purser-azure
APP=purser
ARM=https://management.azure.com
API_APP=2025-07-01
API_VAULT=2024-11-01
KEYS=(session-secret oauth-token-key purser-dek-pq-key purser-cloud-checkpoint-key purser-cloud-checkpoint-pq-key purser-enrolment-seal-key)
POLL=${POLL_SECONDS:-10}
WORK=${RUNNER_TEMP:?}/azure
mkdir -p "$WORK"

say() { echo "$*" | tee -a "$GITHUB_STEP_SUMMARY"; }
stop() { echo "::error::$*"; exit 1; }
hide() { [ -z "$1" ] || echo "::add-mask::$1"; }

group_id() { az group show --name "$GROUP" --query id -o tsv; }
# Asks Azure's own management; the answer goes to a file, never to the log. 0: it is there, 4: it is not, else it stops.
ask() { # <method> <path under the group> <api version> <file>
  local id
  id=$(group_id)
  if az rest --method "$1" --url "$ARM$id/providers/$2?api-version=$3" -o json > "$4" 2> "$WORK/error"; then return 0; fi
  if grep -qE "NotFound|Not Found" "$WORK/error"; then return 4; fi
  stop "Azure did not answer as expected ($1 ${2%%/*})"
}
there() { local code=0; ask get "$1" "$2" "$WORK/there.json" || code=$?; [ "$code" = 0 ]; }
only() { # the name of the one resource of this type
  local names
  names=$(az resource list --resource-group "$GROUP" --resource-type "$1" --query "[].name" -o tsv)
  [ "$(wc -w <<< "$names")" = 1 ] || stop "there must be one ${1#*/} in $GROUP, and there are $(wc -w <<< "$names")"
  hide "$names"
  echo "$names" > "$WORK/only"
}

sign_in() {
  local name token
  for name in CLIENT TENANT SUBSCRIPTION; do
    [[ "${!name:-}" =~ ^[0-9a-fA-F-]{36}$ ]] || stop "AZURE_${name}_ID is missing in the environment azure, or is not an identifier"
  done
  token=$(curl -sSf -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=api%3A%2F%2FAzureADTokenExchange" | jq -er .value)
  hide "$token"
  az login --service-principal --username "$CLIENT" --tenant "$TENANT" --federated-token "$token"
  az account set --subscription "$SUBSCRIPTION"
  # Container Apps keeps the address and the balancer of the environment in a group of its own, whose name begins so.
  [ "$(az group list --query "[?!starts_with(name, 'ME_')].name" -o tsv)" = "$GROUP" ] || stop "it must reach the resource group $GROUP and no other"
}

# What a deployment would change: the kind of change, the type, and which properties. No name's tail and no value.
changes() { # <template> <parameters or nothing> <title>
  local more=()
  [ -z "$2" ] || more=(--parameters "@$2")
  az deployment group what-if --resource-group "$GROUP" --template-file "$BUNDLE/$1.json" "${more[@]}" --no-pretty-print -o json > "$WORK/what-if.json" 2> "$WORK/error" || stop "the what-if of $1 failed: $(grep -oE '"?code"?: *"?[A-Za-z]+' "$WORK/error" | sort -u | head -5 | tr '\n' ' ')"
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

what_if() {
  changes foundation "" "The foundation: network, storage, vault, registry, logs, identities, environment"
  if there "Microsoft.App/containerApps/$APP" "$API_APP"; then
    key_versions
    # The image is not in the registry yet, so its digest here is made up: it always shows as a change.
    app_parameters "not.pushed.yet/purser@sha256:$(printf '0%.0s' {1..64})"
    changes app "$WORK/app.parameters.json" "The server"
  else
    say "The server is not there yet, so only its foundation could be compared."
  fi
}

foundation() {
  deploy foundation "" || stop "the foundation was not made; what is there stays, and the same run can be started again"
  say "- Foundation in place"
}

deploy() { # <template> <parameters or nothing>
  local more=()
  [ -z "$2" ] || more=(--parameters "@$2")
  az deployment group create --resource-group "$GROUP" --name "purser-$1-$RUN" --mode Incremental --template-file "$BUNDLE/$1.json" "${more[@]}" -o none 2> "$WORK/error" && return 0
  echo "Azure refused it: $(grep -oE '"?code"?: *"?[A-Za-z]+' "$WORK/error" | sort -u | head -8 | tr '\n' ' ')(the whole answer: portal, $GROUP, Deployments, purser-$1-$RUN)"
  return 1
}

# The two images of the build job, as they were attested, into the registry; from here on they are known by their digests.
push_images() {
  local registry token image digest
  only Microsoft.ContainerRegistry/registries
  registry=$(cat "$WORK/only")
  token=$(az acr login --name "$registry" --expose-token --query accessToken -o tsv 2> /dev/null) || stop "the registry did not let this identity in"
  hide "$token"
  skopeo login "$registry.azurecr.io" --username 00000000-0000-0000-0000-000000000000 --password-stdin <<< "$token" > /dev/null
  for image in server setup; do
    skopeo copy --quiet --retry-times 3 --digestfile "$WORK/$image.digest" "docker-archive:$BUNDLE/$image.tar" "docker://$registry.azurecr.io/purser-$image:$COMMIT-$RUN"
    digest=$(cat "$WORK/$image.digest")
    [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || stop "the registry gave no digest for the image $image"
    echo "$registry.azurecr.io/purser-$image@$digest" > "$WORK/$image.image"
    say "- Image \`$image\`: \`$digest\`"
  done
  skopeo logout "$registry.azurecr.io" > /dev/null
}

# ---- The first start, and the check that comes before it.

jobs_ready() {
  jq -n --arg image "$(cat "$WORK/setup.image")" '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0", parameters: { image: { value: $image } } }' > "$WORK/jobs.parameters.json"
  deploy jobs "$WORK/jobs.parameters.json" || stop "the setup jobs were not made"
}

runs_of() { ask get "Microsoft.App/jobs/$1/executions" "$API_APP" "$WORK/executions.json" || stop "the job $1 is not there"; }
run_job() { # <job> <seconds>
  local before execution="" status="not started" by
  runs_of "$1"
  before=$(jq -c '[.value[].name]' "$WORK/executions.json")
  # The answer may come without the run's name, so the new one is found on the list.
  ask post "Microsoft.App/jobs/$1/start" "$API_APP" "$WORK/started.json" || stop "the job $1 is not there"
  by=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$by" ]; do
    runs_of "$1"
    read -r execution status < <(jq -r --argjson before "$before" '[.value[] | select(.name as $n | $before | index($n) | not)] | first | if . == null then "none none" else "\(.name) \(.properties.status // .status // "Unknown")" end' "$WORK/executions.json")
    case "$status" in
      Succeeded) say "- \`$1\`: succeeded"; return 0 ;;
      Failed | Stopped | Degraded) break ;;
    esac
    sleep "$POLL"
  done
  echo "What $execution said is in the workspace purser-logs some minutes later: ContainerAppConsoleLogs | where JobName == '$1' | order by TimeGenerated desc"
  stop "the job $1 did not succeed ($status)"
}

no_server_yet() {
  if there "Microsoft.App/containerApps/$APP" "$API_APP"; then stop "the server is there already: a first start is once. Choose \"new version\""; fi
}

make_keys() { run_job purser-keys 900; }
check_share() { run_job purser-share-check 3000; }
first_start() { run_job purser-first-start 1200; }

# ---- The server.

# Each key's address with its version, from Azure's management, which gives no value. A server that runs keeps the versions it
# was given: a value put in the vault since then would not open what is written, so it is not used, and that is said.
key_versions() {
  local key code found="{}" had now
  only Microsoft.KeyVault/vaults
  for key in "${KEYS[@]}"; do
    code=0
    ask get "Microsoft.KeyVault/vaults/$(cat "$WORK/only")/secrets/$key" "$API_VAULT" "$WORK/key.json" || code=$?
    [ "$code" = 0 ] || stop "the key $key is not in the vault. Never made: do the first start. Was there: bring it back, do not make a new one"
    found=$(jq -c --arg key "$key" --slurpfile a "$WORK/key.json" '.[$key] = ($a[0].properties.secretUriWithVersion // error("no version"))' <<< "$found")
  done
  if there "Microsoft.App/containerApps/$APP" "$API_APP"; then
    for key in "${KEYS[@]}"; do
      had=$(jq -r --arg key "$key" '[.properties.configuration.secrets[]? | select(.name == $key) | .keyVaultUrl] | first // ""' "$WORK/there.json")
      now=$(jq -r --arg key "$key" '.[$key]' <<< "$found")
      [ -n "$had" ] || stop "the server that runs has no key $key: it was not started by this workflow"
      [ "$had" = "$now" ] || echo "::warning::the key $key was given another value in the vault. It is NOT used: the server keeps the one its data was written with. Find out who did that (docs/azure.md, Keys)"
      found=$(jq -c --arg key "$key" --arg had "$had" '.[$key] = $had' <<< "$found")
    done
  fi
  echo "$found" > "$WORK/keys.json"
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
  jq -n --arg image "$1" --arg commit "$COMMIT" --arg suffix "r$RUN" --arg admins "${ADMIN_KEYS:-}" --argjson allowed "$ranges" --slurpfile keys "$WORK/keys.json" \
    '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0",
       parameters: { image: { value: $image }, commit: { value: $commit }, suffix: { value: $suffix }, adminKeys: { value: $admins }, allowed: { value: $allowed }, keyUrls: { value: $keys[0] } } }' > "$WORK/app.parameters.json"
}

# Everything that can be known beforehand is, while the old server still runs.
app_valid() {
  key_versions
  app_parameters "$(cat "$WORK/server.image")"
  az deployment group validate --resource-group "$GROUP" --template-file "$BUNDLE/app.json" --parameters "@$WORK/app.parameters.json" -o none 2> "$WORK/error" || stop "Azure would refuse the new server: $(grep -oE '"?code"?: *"?[A-Za-z]+' "$WORK/error" | sort -u | head -5 | tr '\n' ' '). The one that runs was not touched"
}

# Two servers on one set of ledgers is the worst that can happen, so the old one is gone, with every container of it, before
# there is a new one. The lease is behind this; it is not relied on.
stop_old() {
  local revision by left code
  if ! there "Microsoft.App/containerApps/$APP" "$API_APP"; then say "- No server runs"; return 0; fi
  ask get "Microsoft.App/containerApps/$APP/revisions" "$API_APP" "$WORK/revisions.json" || stop "the versions of the server could not be read; nothing new was started"
  while IFS= read -r revision; do
    ask post "Microsoft.App/containerApps/$APP/revisions/$revision/deactivate" "$API_APP" "$WORK/deactivated.json" || stop "$revision could not be stopped; nothing new was started"
  done < <(jq -r '.value[] | select(.properties.active) | .name' "$WORK/revisions.json")
  by=$((SECONDS + ${STOP_WITHIN:-300}))
  while true; do
    left=0
    ask get "Microsoft.App/containerApps/$APP/revisions" "$API_APP" "$WORK/revisions.json" || stop "the versions of the server could not be read; nothing new was started"
    left=$(jq '[.value[] | select(.properties.active)] | length' "$WORK/revisions.json")
    while IFS= read -r revision; do
      code=0
      ask get "Microsoft.App/containerApps/$APP/revisions/$revision/replicas" "$API_APP" "$WORK/replicas.json" || code=$?
      # No list at all is what a version without a container can answer too.
      [ "$code" = 4 ] || left=$((left + $(jq '.value | length' "$WORK/replicas.json")))
    done < <(jq -r '.value[].name' "$WORK/revisions.json")
    if [ "$left" = 0 ]; then say "- The server that ran is stopped, and no container of it is left"; return 0; fi
    [ "$SECONDS" -lt "$by" ] || stop "the server that ran was told to stop and is not gone; nothing new was started, and nothing serves now. Start this again, or look in the portal"
    sleep "$POLL"
  done
}

app() {
  deploy app "$WORK/app.parameters.json" || stop "the new server was not made, and the one before it is stopped: nothing serves now, and nothing is lost. Repair it and start this again"
}

healthy() {
  local by state="" host body=""
  by=$((SECONDS + ${HEALTHY_WITHIN:-600}))
  while [ "$SECONDS" -lt "$by" ]; do
    ask get "Microsoft.App/containerApps/$APP/revisions/$APP--r$RUN" "$API_APP" "$WORK/revision.json" || true
    state=$(jq -r '"\(.properties.healthState // "unknown"), \(.properties.runningState // "unknown")"' "$WORK/revision.json" 2> /dev/null || echo unknown)
    if [[ "$state" =~ ^Healthy,\ Running ]]; then break; fi
    sleep "$POLL"
  done
  [[ "$state" =~ ^Healthy,\ Running ]] || stop "the new server is not healthy ($state). The one before it is stopped and stays stopped. What it says: workspace purser-logs, ContainerAppConsoleLogs (docs/azure.md, When it is not healthy)"
  ask get "Microsoft.App/containerApps/$APP/revisions" "$API_APP" "$WORK/revisions.json" || stop "the versions of the server could not be read"
  [ "$(jq '[.value[] | select(.properties.active)] | length' "$WORK/revisions.json")" = 1 ] || stop "more than one version of the server is active: stop all but the newest in the portal"
  if [ -n "${ALLOWED_RANGES:-}" ]; then say "- Healthy by Azure's own checks. Not asked from here: only the allowed ranges reach it"; return 0; fi
  there "Microsoft.App/containerApps/$APP" "$API_APP" || stop "the server is not there"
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
  sign_in | what_if | foundation | push_images | jobs_ready | no_server_yet | make_keys | check_share | first_start | app_valid | stop_old | app | healthy) "$1" ;;
  *) stop "no such step" ;;
esac
