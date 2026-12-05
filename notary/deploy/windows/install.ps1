# Purser approval notary: install or update on Windows Server (docs/security/approval-notary.md, "Windows").
#
# Run in an elevated PowerShell 5.1+ on the notary's own machine, from a checkout of this repository:
#   powershell -ExecutionPolicy Bypass -File .\notary\deploy\windows\install.ps1 -Domain notary.example.com -AdminIp 203.0.113.7
#
# What it does, every step idempotent (run it again to update; nothing is downloaded twice, nothing silently changes):
#   1. downloads Node.js, WinSW and Caddy at exact versions and refuses each unless its SHA-256 is the one pinned below;
#   2. builds the notary from this checkout with the pinned Node (npm ci: every dependency checked against the
#      lockfile's integrity hashes), keeps production dependencies only;
#   3. installs two Windows services with WinSW, each under its own virtual service account (NT SERVICE\<name>: no
#      password exists, it cannot log on interactively, and it is not an administrator), started automatically and
#      restarted on failure: PurserNotary (node, listening on 127.0.0.1:8787 only) and PurserCaddy (HTTPS on 443);
#   4. sets NTFS ACLs: the data folder (the key files, the store) with inheritance removed and access for only the
#      notary's service account and Administrators; the same for each service's logs and Caddy's certificates;
#   5. opens Windows Defender Firewall for TCP 443 only, blocks other inbound traffic by default and, with -AdminIp,
#      allows Remote Desktop from that address alone;
#   6. starts the services, checks the notary's health on 127.0.0.1, and prints its public keys (not secret) to pin.
# It never asks for or writes a secret: the notary makes its own key pair on first start, inside the data folder.
#
# With -LinkPeerN2 <N2's key_sha256> (64 hex, printed by the ThinkPad's notary-n2 --init), the notary is also the hub
# of the notary link (notary/src/dialout.ts): it accepts N2's outbound connection on TCP -LinkPort (default 7443; TLS 1.3,
# X25519MLKEM768 only, N2 proven by that pinned key) and serves N2's routes at https://<Domain>/peer/n2/. The firewall
# then also opens that port. N2's pins of this hub, printed at the end: its key_sha256 (node dist\cli.js dialout-key)
# and its link TLS certificate (node dist\cli.js hub-cert), which is also written to <DataRoot>\link\hub_cert.b64 to
# copy to the ThinkPad (notary-n2 --configure-link <IP> <port> <key_sha256> @hub_cert.b64).
#
# The laptop's attestation on the link (docs/security/purser-os-hardening.md, 7; notary/src/linkAttestConfig.ts): with
# -LinkDevicePolicy <file> (N2's purser.device-attestation-policy/v1, pinned at its enrolment), -AttestVerifier <file>
# (src/attest/linkAttestation.ts bundled with esbuild) with -AttestVerifierSha256 <its SHA-256>, and -Company <company
# id>, the hub relays nothing to N2 until N2's TPM quote passes, again every few minutes. The verifier (code the notary
# runs) and the policy go under <InstallDir>\link, read-only for the notary's account; the module's hash is checked
# here and again by the notary at every start (NOTARY_ATTEST_VERIFIER_SHA256). Only the company's revocations file
# (starts as "[]") and lost-laptop notices (<DataRoot>\link\lost) are writable. -LinkPeerN2 without attestation is
# refused unless -AllowUnattestedLink is given (then a warning says the link is not attested).

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9.-]+$')][string]$Domain,
  [ValidatePattern('^[0-9a-fA-F.:/]+$')][string]$AdminIp = "",
  [string]$InstallDir = "C:\Program Files\PurserNotary",
  [string]$DataRoot = "C:\ProgramData\PurserNotary",
  [ValidatePattern('^([0-9a-f]{64})?$')][string]$LinkPeerN2 = "",
  [ValidateRange(1, 65535)][int]$LinkPort = 7443,
  [string]$LinkDevicePolicy = "",
  [string]$AttestVerifier = "",
  [ValidatePattern('^([0-9a-fA-F]{64})?$')][string]$AttestVerifierSha256 = "",
  [switch]$AllowUnattestedLink,
  [ValidatePattern('^([A-Za-z0-9_-]{1,80})?$')][string]$Company = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$LinkPeerN2 = $LinkPeerN2.ToLowerInvariant()
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ---- Pinned downloads: exact versions and their SHA-256 (checked 4 Dec 2026 against each publisher's own release:
# Node's SHASUMS256.txt; Caddy's caddy_2.11.4_checksums.txt (SHA-512, also checked); WinSW's v2.12.0 release asset).
$Pinned = @{
  Node  = @{ Url = "https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip"; Sha256 = "e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7"; Inner = "node-v26.13.1-win-x64" }
  WinSW = @{ Url = "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe"; Sha256 = "05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da" }
  Caddy = @{ Url = "https://github.com/caddyserver/caddy/releases/download/v2.11.4/caddy_2.11.4_windows_amd64.zip"; Sha256 = "1708333f79e274c7697285afe6d592ab39314e0b131e9ec6bea08ad27df62ebf" }
}

$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$Downloads = Join-Path $DataRoot "downloads"
$DataDir = Join-Path $DataRoot "data"
$NotaryLogs = Join-Path $DataRoot "logs\notary"
$CaddyLogs = Join-Path $DataRoot "logs\caddy"
$CaddyData = Join-Path $DataRoot "caddy"
$NodeDir = Join-Path $InstallDir "node"
$AppDir = Join-Path $InstallDir "app"
$ServiceDir = Join-Path $InstallDir "service"
$CaddyDir = Join-Path $InstallDir "caddy"
$NotaryAccount = "NT SERVICE\PurserNotary"
$CaddyAccount = "NT SERVICE\PurserCaddy"

function Assert-Admin {
  $id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in an elevated PowerShell (as Administrator)." }
}

# A file at its pinned SHA-256, downloaded only if missing or different; a mismatch is deleted and stops the install.
function Get-Pinned([hashtable]$Item, [string]$OutFile) {
  if ((Test-Path $OutFile) -and ((Get-FileHash -Algorithm SHA256 $OutFile).Hash -eq $Item.Sha256)) { return }
  Invoke-WebRequest -UseBasicParsing -Uri $Item.Url -OutFile $OutFile
  $actual = (Get-FileHash -Algorithm SHA256 $OutFile).Hash
  if ($actual -ne $Item.Sha256) {
    Remove-Item -Force $OutFile
    throw "SHA-256 mismatch for $($Item.Url): expected $($Item.Sha256), got $actual. Nothing was installed from it."
  }
}

# Inheritance removed; full control for Administrators, and $Rights for $Account; nothing else.
function Set-PrivateAcl([string]$Path, [string]$Account, [string]$Rights) {
  New-Item -ItemType Directory -Force -Path $Path | Out-Null
  & icacls.exe $Path /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "${Account}:(OI)(CI)$Rights" /T /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls failed on $Path" }
  # Remove any other explicit entry an earlier run or a person left (SYSTEM, Users, CREATOR OWNER...), by SID.
  foreach ($sid in (Get-OtherSids $Path $Account)) { & icacls.exe $Path /remove:g "*$sid" /T /C /Q | Out-Null }
  Assert-PrivateAcl $Path $Account
}

# The SIDs $Path's ACL grants anything to, other than Administrators (S-1-5-32-544) and $Account. By SID, not by name:
# a French Windows names Administrators "Administrateurs".
function Get-OtherSids([string]$Path, [string]$Account) {
  $own = (New-Object Security.Principal.NTAccount($Account)).Translate([Security.Principal.SecurityIdentifier]).Value
  $rules = (Get-Acl $Path).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  return @($rules | ForEach-Object { $_.IdentityReference.Value } | Where-Object { $_ -ne "S-1-5-32-544" -and $_ -ne $own } | Select-Object -Unique)
}

# Throws unless $Path's ACL is protected (no inheritance) and grants only Administrators and $Account.
function Assert-PrivateAcl([string]$Path, [string]$Account) {
  if (-not (Get-Acl $Path).AreAccessRulesProtected) { throw "$Path still inherits permissions" }
  $others = @(Get-OtherSids $Path $Account)
  if ($others.Count -gt 0) { throw "$Path grants access to $($others -join ', ')" }
}

# UTF-8 without a byte order mark (Caddy and WinSW read the files as they are).
function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}

function Install-Service([string]$Name, [string]$Xml, [string]$Account) {
  $exe = Join-Path $ServiceDir "$Name.exe"
  Copy-Item -Force (Join-Path $Downloads "WinSW-x64.exe") $exe
  Write-Utf8 (Join-Path $ServiceDir "$Name.xml") $Xml
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    Stop-Service -Name $Name -ErrorAction SilentlyContinue
  } else {
    & $exe install | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "WinSW could not install $Name" }
  }
  # Its own virtual account (no password; the service control manager grants it the right to log on as a service).
  & sc.exe config $Name obj= "$Account" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "sc.exe could not set $Name's account" }
  # Restarted by Windows too if WinSW itself stops: 10 s, 30 s, 60 s; the count resets after an hour.
  & sc.exe failure $Name reset= 3600 actions= restart/10000/restart/30000/restart/60000 | Out-Null
}

Assert-Admin
foreach ($d in @($InstallDir, $Downloads, $ServiceDir)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }

# 1. Pinned downloads.
Get-Pinned $Pinned.Node (Join-Path $Downloads "node.zip")
Get-Pinned $Pinned.WinSW (Join-Path $Downloads "WinSW-x64.exe")
Get-Pinned $Pinned.Caddy (Join-Path $Downloads "caddy.zip")
foreach ($svc in @("PurserNotary", "PurserCaddy")) { if (Get-Service -Name $svc -ErrorAction SilentlyContinue) { Stop-Service -Name $svc -ErrorAction SilentlyContinue } }
if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
Expand-Archive -Force -Path (Join-Path $Downloads "node.zip") -DestinationPath $InstallDir
Rename-Item -Path (Join-Path $InstallDir $Pinned.Node.Inner) -NewName "node"
Expand-Archive -Force -Path (Join-Path $Downloads "caddy.zip") -DestinationPath $CaddyDir
$Node = Join-Path $NodeDir "node.exe"
$Npm = Join-Path $NodeDir "node_modules\npm\bin\npm-cli.js"

# 2. The notary, built from this checkout with the pinned Node; production dependencies only afterwards.
if (Test-Path $AppDir) { Remove-Item -Recurse -Force $AppDir }
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
foreach ($f in @("package.json", "package-lock.json", "tsconfig.json")) { Copy-Item (Join-Path $Repo "notary\$f") $AppDir }
Copy-Item -Recurse (Join-Path $Repo "notary\src") (Join-Path $AppDir "src")
Push-Location $AppDir
try {
  & $Node $Npm ci --no-audit --no-fund --ignore-scripts
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
  # TypeScript through the pinned node.exe itself (npm's tsc.cmd shim would look for a node on the PATH).
  & $Node (Join-Path $AppDir "node_modules\typescript\bin\tsc") -p tsconfig.json
  if ($LASTEXITCODE -ne 0) { throw "the notary's build failed" }
  & $Node $Npm prune --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm prune failed" }
} finally { Pop-Location }

# 3. The services (WinSW 2: one executable per service, its XML beside it; logs rolled by size, 10 files of 10 MB).
$linkEnv = ""
$LinkDir = Join-Path $DataRoot "link"          # writable by the notary: revocations, lost-laptop notices
$LinkCodeDir = Join-Path $InstallDir "link"    # read-only for the notary: the verifier module and the policy
$attested = $false
if ($LinkPeerN2) {
  $linkEnv = "<env name=""NOTARY_DIALOUT_LISTEN"" value=""0.0.0.0:$LinkPort"" />`r`n  <env name=""NOTARY_DIALOUT_PEERS"" value=""n2=$LinkPeerN2"" />"
  $given = @($LinkDevicePolicy, $AttestVerifier, $AttestVerifierSha256, $Company) | Where-Object { $_ -ne "" }
  if ($given.Count -gt 0 -and $given.Count -lt 4) { throw "-LinkDevicePolicy, -AttestVerifier, -AttestVerifierSha256 and -Company go together (the link's attestation needs all four)" }
  if ($given.Count -eq 0 -and -not $AllowUnattestedLink) { throw "-LinkPeerN2 needs the link's attestation (-LinkDevicePolicy, -AttestVerifier, -AttestVerifierSha256, -Company), or -AllowUnattestedLink to accept an unattested link knowingly" }
  if ($given.Count -eq 4) {
    foreach ($f in @($LinkDevicePolicy, $AttestVerifier)) { if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "$f is not a file" } }
    $policy = Get-Content -Raw -LiteralPath $LinkDevicePolicy | ConvertFrom-Json
    if ($policy.schema -ne "purser.device-attestation-policy/v1") { throw "$LinkDevicePolicy is not a purser.device-attestation-policy/v1" }
    $pin = $AttestVerifierSha256.ToLowerInvariant()
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $AttestVerifier).Hash.ToLowerInvariant()
    if ($hash -ne $pin) { throw "$AttestVerifier has SHA-256 $hash, not the pinned $pin`: refused" }
    New-Item -ItemType Directory -Force -Path $LinkDir, (Join-Path $LinkDir "lost"), $LinkCodeDir | Out-Null
    # The hub reads { <peer>: <policy> }: this one policy, for the peer n2. Code and policy: read-only for the notary.
    Write-Utf8 (Join-Path $LinkCodeDir "device-policies.json") ((@{ n2 = $policy } | ConvertTo-Json -Depth 20 -Compress))
    Copy-Item -LiteralPath $AttestVerifier -Destination (Join-Path $LinkCodeDir "link-attestation.mjs") -Force
    $copied = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $LinkCodeDir "link-attestation.mjs")).Hash.ToLowerInvariant()
    if ($copied -ne $pin) { throw "the installed verifier's SHA-256 is $copied, not the pinned $pin`: refused" }
    $revocations = Join-Path $LinkDir "revocations.json"
    if (-not (Test-Path -LiteralPath $revocations)) { Write-Utf8 $revocations "[]" }
    $linkEnv += "`r`n  <env name=""NOTARY_DIALOUT_DEVICE_PEERS"" value=""n2"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_DIALOUT_DEVICE_POLICIES"" value=""$(Join-Path $LinkCodeDir 'device-policies.json')"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_ATTEST_VERIFIER"" value=""$(Join-Path $LinkCodeDir 'link-attestation.mjs')"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_ATTEST_VERIFIER_SHA256"" value=""$pin"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_COMPANY"" value=""$Company"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_REVOCATIONS_FILE"" value=""$revocations"" />"
    $linkEnv += "`r`n  <env name=""NOTARY_LOST_NOTICES_DIR"" value=""$(Join-Path $LinkDir 'lost')"" />"
    $attested = $true
  } else {
    Write-Warning "N2's link is NOT attested (-AllowUnattestedLink): give -LinkDevicePolicy, -AttestVerifier, -AttestVerifierSha256 and -Company once N2's TPM is enrolled (purser-os-hardening.md, 7)."
  }
}
$notaryXml = @"
<service>
  <id>PurserNotary</id>
  <name>Purser approval notary</name>
  <description>Co-signs Purser payments above the company's notary threshold (docs/security/approval-notary.md).</description>
  <executable>$Node</executable>
  <arguments>"$AppDir\dist\main.js"</arguments>
  <workingdirectory>$AppDir</workingdirectory>
  <env name="NOTARY_DATA_DIR" value="$DataDir" />
  <env name="NOTARY_HOST" value="127.0.0.1" />
  <env name="NOTARY_PORT" value="8787" />
  <env name="NOTARY_TRUST_PROXY" value="1" />
  $linkEnv
  <startmode>Automatic</startmode>
  <stoptimeout>15 sec</stoptimeout>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="30 sec" />
  <onfailure action="restart" delay="60 sec" />
  <resetfailure>1 hour</resetfailure>
  <logpath>$NotaryLogs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>10</keepFiles></log>
</service>
"@
$caddyXml = @"
<service>
  <id>PurserCaddy</id>
  <name>Purser notary HTTPS (Caddy)</name>
  <description>TLS in front of the Purser approval notary on 127.0.0.1:8787.</description>
  <executable>$CaddyDir\caddy.exe</executable>
  <arguments>run --config "$CaddyDir\Caddyfile" --adapter caddyfile</arguments>
  <workingdirectory>$CaddyDir</workingdirectory>
  <env name="XDG_DATA_HOME" value="$CaddyData" />
  <env name="XDG_CONFIG_HOME" value="$CaddyData" />
  <startmode>Automatic</startmode>
  <stoptimeout>15 sec</stoptimeout>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="30 sec" />
  <resetfailure>1 hour</resetfailure>
  <logpath>$CaddyLogs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>10</keepFiles></log>
</service>
"@
$caddyfile = (Get-Content -Raw (Join-Path $Repo "notary\deploy\Caddyfile")).Replace("notary.example.com", $Domain)
Write-Utf8 (Join-Path $CaddyDir "Caddyfile") $caddyfile
Install-Service "PurserNotary" $notaryXml $NotaryAccount
Install-Service "PurserCaddy" $caddyXml $CaddyAccount

# 4. NTFS ACLs: only each service's own account and Administrators. The key files are made inside $DataDir by the
# notary itself on first start, and inherit its ACL.
Set-PrivateAcl $DataDir $NotaryAccount "M"
Set-PrivateAcl $NotaryLogs $NotaryAccount "M"
Set-PrivateAcl $CaddyData $CaddyAccount "M"
Set-PrivateAcl $CaddyLogs $CaddyAccount "M"
if ($attested) {
  # Writable for the notary: only the revocations and the lost-laptop notices. The verifier and the policy: read only.
  Set-PrivateAcl $LinkDir $NotaryAccount "M"
  Set-PrivateAcl $LinkCodeDir $NotaryAccount "RX"
}

# 5. Windows Defender Firewall: inbound blocked by default; TCP 443 open; Remote Desktop from -AdminIp only.
Set-NetFirewallProfile -Profile Domain, Private, Public -Enabled True -DefaultInboundAction Block -DefaultOutboundAction Allow
Get-NetFirewallRule -Group "Purser notary" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Group "Purser notary" -DisplayName "Purser notary HTTPS (TCP 443)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 443 -Profile Any | Out-Null
if ($LinkPeerN2) {
  # N2 dials from a home connection whose address changes: the port is open to all, and the notary accepts only N2's
  # pinned hybrid key on it (anything else is dropped after the handshake).
  New-NetFirewallRule -Group "Purser notary" -DisplayName "Purser notary link from N2 (TCP $LinkPort)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $LinkPort -Profile Any | Out-Null
}
if ($AdminIp -ne "") {
  # Windows' own Remote Desktop rules, by their group's resource id (the display name is translated on a French system).
  Get-NetFirewallRule -Group "@FirewallAPI.dll,-28752" -ErrorAction SilentlyContinue | Disable-NetFirewallRule
  New-NetFirewallRule -Group "Purser notary" -DisplayName "Remote Desktop from the owner only" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3389 -RemoteAddress $AdminIp -Profile Any | Out-Null
} else {
  Write-Warning "No -AdminIp given: the Remote Desktop rules were left as they are. Restrict them to your own address (docs/security/approval-notary.md)."
}

# 6. Start, check, print the public keys to pin.
Start-Service PurserNotary
Start-Service PurserCaddy
$health = $null
foreach ($i in 1..30) {
  try { $health = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:8787/healthz" -TimeoutSec 2; break } catch { Start-Sleep -Seconds 1 }
}
if (-not $health -or -not $health.ok) { throw "The notary did not answer on 127.0.0.1:8787; see $NotaryLogs" }
Assert-PrivateAcl $DataDir $NotaryAccount
Write-Host "The notary is running (key id $($health.key_id)). Its public keys, to pin in Purser (not secret):"
$env:NOTARY_DATA_DIR = $DataDir
& $Node (Join-Path $AppDir "dist\cli.js") keys
if ($LinkPeerN2) {
  Write-Host "Notary link hub on TCP $LinkPort for N2 ($($LinkPeerN2.Substring(0, 16))...). N2 pins this hub's key_sha256:"
  & $Node (Join-Path $AppDir "dist\cli.js") dialout-key
  # The hub's TLS certificate (public), which N2 pins: printed and written to a file to carry to the ThinkPad.
  New-Item -ItemType Directory -Force -Path $LinkDir | Out-Null
  $hubCertFile = Join-Path $LinkDir "hub_cert.b64"
  Write-Host "N2 pins this hub's TLS certificate (hub_cert; also in $hubCertFile):"
  & $Node (Join-Path $AppDir "dist\cli.js") hub-cert --out $hubCertFile
  if ($LASTEXITCODE -ne 0) { throw "could not read the hub's TLS certificate" }
  Write-Host "On the ThinkPad: run0 notary-n2 --configure-link <this VPS's IP> $LinkPort <key_sha256 above> @<copy of hub_cert.b64>"
  if ($attested) { Write-Host "The link is attested: N2's quotes are checked against $LinkDevicePolicy on every link." }
}
Write-Host "Next: back the key files up (docs/security/approval-notary.md, key backup), then enrol the company on this console."
