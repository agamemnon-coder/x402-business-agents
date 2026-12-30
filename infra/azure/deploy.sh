#!/usr/bin/env bash
# The steps of .github/workflows/azure-deploy.yml: the sandbox of Purser Cloud on Azure, test money only. Each is one word:
#   bash infra/azure/deploy.sh <step>
# It runs only in that workflow, from a checkout of the commit, after its sign-in, with the templates in $BUNDLE and the images
# in $IMAGES. The public log gets words, codes and names of this repository, never an identifier of the subscription, an address
# of the sandbox or a value: what Azure's tools say themselves goes to a file that is removed at the end.
#
# What Azure did not say is never taken for "there is none". Only the answer 404 with the code ResourceNotFound is; anything
# else is asked a few times more, and then stops the run (or, where the question is asked in a loop, is no yes).
set -euo pipefail
umask 077

GROUP=purser-azure
APP=purser
ARM=https://management.azure.com
API_APP=2025-07-01
API_VAULT=2024-11-01
API_DEPLOYMENTS=2021-04-01
KEYS=(session-secret oauth-token-key purser-dek-pq-key purser-cloud-checkpoint-key purser-cloud-checkpoint-pq-key purser-enrolment-seal-key)
POLL=${POLL_SECONDS:-10}
TRIES=4
KEEP_IMAGES=5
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
server_there() { there "Microsoft.App/containerApps/$APP" "$API_APP" "the server" "Whether one runs is not known, so nothing new was started"; }
only() { # the name of the one resource of this type, into $WORK/only
  local names
  names=$(az resource list --resource-group "$GROUP" --resource-type "$1" --query "[].name" -o tsv 2> "$WORK/error") || unclear "${1#*/}" "Nothing was changed"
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
  az login --service-principal --username "$CLIENT" --tenant "$TENANT" --federated-token "$token" > /dev/null 2> "$WORK/error" || stop "Azure did not let this repository in ($(codes))"
  az account set --subscription "$SUBSCRIPTION" > /dev/null 2> "$WORK/error" || stop "the subscription is not one it may use ($(codes))"
  groups=$(az group list --query "[].name" -o tsv 2> "$WORK/error") || stop "Azure did not say which groups it reaches ($(codes))"
  # Container Apps keeps the address and the balancer of the environment in a group of its own, whose name begins so.
  [ "$(grep -v '^ME_' <<< "$groups" || true)" = "$GROUP" ] || stop "it must reach the resource group $GROUP and no other"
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
planned() { # <template> <title>
  say "### $2"
  say ""
  say "Cannot be compared yet: what it stands on is not there. It makes:"
  say ""
  jq -r '.resources | (if type == "object" then [.[]] else . end) | map(select(.existing != true) | .type) | group_by(.) | .[] | "- \(length) × \(.[0])"' "$BUNDLE/$1.json" | tee -a "$GITHUB_STEP_SUMMARY"
  say ""
}

# A name for an image that is not in the registry yet: it always shows as a change.
not_pushed() { echo "not.pushed.yet/purser@sha256:$(printf '0%.0s' {1..64})"; }

what_if() {
  if [ "$WHAT" != "check the share" ]; then changes foundation "" "The foundation: network, storage, vault, registry, logs, identities, environment"; fi
  if [ "$WHAT" != "new version" ]; then
    if there "Microsoft.App/managedEnvironments/purser" "$API_APP" "the environment" "Nothing was changed"; then
      not_pushed > "$WORK/setup.image"
      jobs_parameters
      changes jobs "$WORK/jobs.parameters.json" "The setup jobs"
    else
      planned jobs "The setup jobs"
    fi
  fi
  if [ "$WHAT" = "check the share" ]; then return 0; fi
  if server_there; then
    key_versions
    app_parameters "$(not_pushed)"
    changes app "$WORK/app.parameters.json" "The server"
  else
    planned app "The server"
  fi
}

foundation() {
  deploy foundation "" || stop "the foundation was not made; what is there stays, and the same run can be started again"
  say "- Foundation in place"
}

deploy() { # <template> <parameters or nothing>
  local more=()
  [ -z "$2" ] || more=(--parameters "@$2")
  az deployment group create --resource-group "$GROUP" --name "purser-$1-$RUN" --mode Incremental --template-file "$BUNDLE/$1.json" "${more[@]}" -o none > /dev/null 2> "$WORK/error" && return 0
  echo "Azure refused it: $(codes) (the whole answer: portal, $GROUP, Deployments, purser-$1-$RUN)"
  return 1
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
  for path in "containerApps/$APP" "containerApps/$APP/revisions" jobs/purser-keys jobs/purser-share-check jobs/purser-first-start; do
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

jobs_parameters() {
  jq -n --arg image "$(cat "$WORK/setup.image")" '{ "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion: "1.0.0.0", parameters: { image: { value: $image } } }' > "$WORK/jobs.parameters.json"
}
jobs_ready() {
  jobs_parameters
  deploy jobs "$WORK/jobs.parameters.json" || stop "the setup jobs were not made"
}

runs_of() { # <job>; 4: there is no such job
  local code=0
  ask_all "Microsoft.App/jobs/$1/executions" "$API_APP" "$WORK/executions.json" || code=$?
  [ "$code" != 5 ] || unclear "the job $1" "Look in the portal whether it still runs"
  return "$code"
}
run_job() { # <job> <seconds>
  local before execution="" status="not started" by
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
  echo "What $execution said is in the workspace purser-logs some minutes later: ContainerAppConsoleLogs | where JobName == '$1' | order by TimeGenerated desc"
  stop "the job $1 did not succeed ($status)"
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

make_keys() { run_job purser-keys 900; }
check_share() { run_job purser-share-check 3000; }
# The job looks at the folder itself: one that is made already stays as it is (setup/firstStart.ts). An earlier run on the list
# says nothing about the share that is there now.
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
    [ "$code" != 5 ] || unclear "the key $key" "The server that runs was not touched"
    [ "$code" = 0 ] || stop "the key $key is not in the vault. Never made: do the first start. Was there: bring it back, do not make a new one"
    found=$(jq -c --arg key "$key" --slurpfile a "$WORK/key.json" '.[$key] = ($a[0].properties.secretUriWithVersion // error("no version"))' <<< "$found")
  done
  if server_there && ! never_ran; then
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
  if { ! server_there || never_ran; } && ! data_made; then stop "there is no server and no data folder yet: choose \"first start\""; fi
  key_versions
  app_parameters "$(cat "$WORK/server.image")"
  az deployment group validate --resource-group "$GROUP" --template-file "$BUNDLE/app.json" --parameters "@$WORK/app.parameters.json" -o none > /dev/null 2> "$WORK/error" || stop "Azure would refuse the new server ($(codes)). The one that runs was not touched"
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
  deploy app "$WORK/app.parameters.json" || stop "the new server was not made, and the one before it is stopped: nothing serves now, and nothing is lost. Repair it and start this again"
}

healthy() {
  local by state="" host body=""
  by=$((SECONDS + ${HEALTHY_WITHIN:-600}))
  while [ "$SECONDS" -lt "$by" ]; do
    # Not there yet, or no answer: asked again until the time is over.
    if ask get "Microsoft.App/containerApps/$APP/revisions/$APP--r$RUN" "$API_APP" "$WORK/revision.json"; then
      state=$(jq -r '"\(.properties.healthState // "unknown"), \(.properties.runningState // "unknown")"' "$WORK/revision.json" 2> /dev/null || echo unknown)
      if [[ "$state" =~ ^Healthy,\ Running ]]; then break; fi
    fi
    sleep "$POLL"
  done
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
  sign_in | what_if | foundation | push_server | push_setup | jobs_ready | no_server_yet | make_keys | check_share | first_start | app_valid | stop_old | app | healthy | tidy) "$1" ;;
  *) stop "no such step" ;;
esac
