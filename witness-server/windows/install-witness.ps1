#Requires -RunAsAdministrator
#Requires -Version 5.1
<#
.SYNOPSIS
  Installs (or updates) Purser's checkpoint-head witness on a Windows server, as a Windows service behind Caddy.

.DESCRIPTION
  docs/security/witness-vps.md is the owner's guide; this script does its steps, in order:
    1. downloads Node.js, WinSW and (unless Caddy is there already) Caddy at pinned versions, and refuses any file whose
       SHA-256 is not the pinned one;
    2. installs the service's code under Program Files and its npm dependency from the committed package-lock.json
       (npm ci: every package checked against the lockfile's integrity hash);
    3. registers the service "PurserWitness" with WinSW, running as its own virtual account NT SERVICE\PurserWitness
       (no password exists for it, so none is typed or stored), with no privileges beyond SeChangeNotifyPrivilege;
    4. gives the data directory (key, state, logs) an ACL with inheritance removed: that account (modify) and SYSTEM only;
    5. writes Caddy's site block for /witness/* unless a Caddyfile is there already (the approval notary on the same server
       may have written it: then the block to add is printed, nothing is overwritten), and registers Caddy as its own
       service under NT SERVICE\PurserCaddy;
    6. opens inbound TCP 443 for caddy.exe in Windows Defender Firewall, and blocks inbound to the witness's own port;
    7. starts both services and prints the witness's public key (its vkey), to pin in Purser's verifier.
  The witness's private key is made by the service itself at its first start, inside the data directory. This script
  never reads, prints or copies it. Nothing here asks for a secret.

.EXAMPLE
  .\install-witness.ps1 -WitnessName witness.example.fr/purser -Domain witness.example.fr -LogVkey 'kit11.max-31b.workers.dev/checkpoint-heads+1a2b3c4d+AQ...'
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[^\s+]{1,255}$')][string]$WitnessName,
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9.-]{1,253}$')][string]$Domain,
  [Parameter(Mandatory = $true)][ValidatePattern('^[^\s+]+\+[0-9a-f]{8}\+[A-Za-z0-9+/=]+$')][string]$LogVkey,
  [string]$InstallDir = (Join-Path $env:ProgramFiles 'PurserWitness'),
  [string]$DataDir = (Join-Path $env:ProgramData 'PurserWitness'),
  [string]$CaddyDir = (Join-Path $env:ProgramFiles 'Caddy'),
  [string]$CaddyDataDir = (Join-Path $env:ProgramData 'Caddy'),
  [ValidateSet('ml-dsa-44', 'ed25519')][string]$KeyAlg = 'ml-dsa-44',
  [ValidateSet('file', 'dpapi')][string]$KeyProtection = 'file',
  [ValidateRange(1024, 65535)][int]$Port = 8441,
  # The one Caddy service both Purser services on this server share (the notary's installer uses the same name).
  [ValidatePattern('^[A-Za-z0-9]{1,64}$')][string]$CaddyService = 'PurserCaddy'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Pinned on 4 Dec 2026. Node: SHASUMS256.txt of the release. Caddy: its zip hashed here (its own checksums file, SHA-512,
# matched too). WinSW: v2.12.0, the latest stable release, hashed here. To move a pin: change the URL and the SHA-256
# together, from the publisher's checksums, in a reviewed pull request.
$Pins = @{
  Node  = @{ Url = 'https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip'; Sha256 = '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'; Folder = 'node-v24.23.0-win-x64' }
  WinSW = @{ Url = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe'; Sha256 = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da' }
  Caddy = @{ Url = 'https://github.com/caddyserver/caddy/releases/download/v2.11.2/caddy_2.11.2_windows_amd64.zip'; Sha256 = '2902d2a278597e4983d70ed6d694fcab36b29b0b7d109771c59d7da7147afad8' }
}

$Service = 'PurserWitness'
$Account = "NT SERVICE\$Service"
$CaddyAccount = "NT SERVICE\$CaddyService"
$Source = Split-Path -Parent $PSScriptRoot   # witness-server/
$Work = Join-Path $env:TEMP ("purser-witness-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Work | Out-Null

function Get-Pinned([hashtable]$Pin, [string]$Out) {
  Invoke-WebRequest -Uri $Pin.Url -OutFile $Out -UseBasicParsing
  $h = (Get-FileHash -Algorithm SHA256 -LiteralPath $Out).Hash.ToLowerInvariant()
  if ($h -ne $Pin.Sha256) { Remove-Item -LiteralPath $Out -Force; throw "SHA-256 mismatch for $($Pin.Url): refused" }
  Write-Host "verified $($Pin.Url)"
}

function Set-PrivateAcl([string]$Path, [string]$Who) {
  # Inheritance removed; only the service's own account (modify) and SYSTEM (full). Administrators can still take
  # ownership, as on any Windows machine; that is said in docs/security/witness-vps.md.
  & icacls.exe $Path /inheritance:r /grant:r "${Who}:(OI)(CI)M" "*S-1-5-18:(OI)(CI)F" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls failed on $Path" }
}

function Install-WinSWService([string]$Id, [string]$Dir, [string]$Xml, [string]$Who) {
  $exe = Join-Path $Dir "$Id.exe"
  Copy-Item -LiteralPath (Join-Path $Work 'WinSW-x64.exe') -Destination $exe -Force
  Set-Content -LiteralPath (Join-Path $Dir "$Id.xml") -Value $Xml -Encoding UTF8
  if (-not (Get-Service -Name $Id -ErrorAction SilentlyContinue)) {
    & $exe install | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "WinSW could not install $Id" }
  }
  # Its own virtual account: no password, no interactive logon, a SID of its own for ACLs.
  & sc.exe config $Id obj= $Who | Out-Null
  & sc.exe sidtype $Id unrestricted | Out-Null
  & sc.exe privs $Id SeChangeNotifyPrivilege | Out-Null
  & sc.exe failure $Id reset= 86400 actions= restart/10000/restart/60000// | Out-Null
}

try {
  # 1. Downloads, each checked against its pin.
  Get-Pinned $Pins.Node (Join-Path $Work 'node.zip')
  Get-Pinned $Pins.WinSW (Join-Path $Work 'WinSW-x64.exe')
  $caddyThere = [bool](Get-Service -Name $CaddyService -ErrorAction SilentlyContinue)
  if (-not $caddyThere) { Get-Pinned $Pins.Caddy (Join-Path $Work 'caddy.zip') }

  # 2. Node and the service's code (an update keeps the data directory as it is).
  if (Get-Service -Name $Service -ErrorAction SilentlyContinue) { Stop-Service -Name $Service -Force }
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  Expand-Archive -LiteralPath (Join-Path $Work 'node.zip') -DestinationPath $Work -Force
  $node = Join-Path $InstallDir 'node'
  if (Test-Path -LiteralPath $node) { Remove-Item -LiteralPath $node -Recurse -Force }
  Move-Item -LiteralPath (Join-Path $Work $Pins.Node.Folder) -Destination $node
  $app = Join-Path $InstallDir 'app'
  New-Item -ItemType Directory -Force -Path $app | Out-Null
  foreach ($f in 'server.mjs', 'witness.mjs', 'package.json', 'package-lock.json') { Copy-Item -LiteralPath (Join-Path $Source $f) -Destination $app -Force }
  Push-Location $app
  try {
    & (Join-Path $node 'npm.cmd') ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
  } finally { Pop-Location }

  # 3. The witness service.
  New-Item -ItemType Directory -Force -Path $DataDir, (Join-Path $DataDir 'logs') | Out-Null
  $xml = @"
<service>
  <id>$Service</id>
  <name>Purser witness</name>
  <description>Cosigns Purser's checkpoint-head log (C2SP tlog-witness) with its own key. docs/security/witness-vps.md</description>
  <executable>$node\node.exe</executable>
  <arguments>"$app\server.mjs"</arguments>
  <workingdirectory>$app</workingdirectory>
  <env name="WITNESS_NAME" value="$WitnessName" />
  <env name="WITNESS_LOG_VKEYS" value="$LogVkey" />
  <env name="WITNESS_DATA_DIR" value="$DataDir" />
  <env name="WITNESS_KEY_ALG" value="$KeyAlg" />
  <env name="WITNESS_KEY_PROTECTION" value="$KeyProtection" />
  <env name="WITNESS_HOST" value="127.0.0.1" />
  <env name="WITNESS_PORT" value="$Port" />
  <env name="WITNESS_TRUST_PROXY" value="1" />
  <env name="NODE_ENV" value="production" />
  <logpath>$DataDir\logs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
  <onfailure action="restart" delay="10 sec" />
  <startmode>Automatic</startmode>
</service>
"@
  Install-WinSWService $Service $InstallDir $xml $Account

  # 4. The data directory: the service's account and SYSTEM, nobody else.
  Set-PrivateAcl $DataDir $Account

  # 5. Caddy (shared with the approval notary, if it is on this server too).
  # The Caddyfile sits beside caddy.exe (readable by the services, written by administrators only); Caddy's own state
  # (its certificates and ACME account key) in CaddyDataDir, ACL'd to Caddy's account.
  $caddyfile = Join-Path $CaddyDir 'Caddyfile'
  $block = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Caddyfile.witness') -Raw).Replace('127.0.0.1:8441', "127.0.0.1:$Port")
  if (-not $caddyThere) {
    New-Item -ItemType Directory -Force -Path $CaddyDir, $CaddyDataDir, (Join-Path $CaddyDataDir 'logs') | Out-Null
    Expand-Archive -LiteralPath (Join-Path $Work 'caddy.zip') -DestinationPath $CaddyDir -Force
  }
  if (-not (Test-Path -LiteralPath $caddyfile)) {
    $site = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Caddyfile') -Raw).Replace('witness.example.fr', $Domain).Replace('# {WITNESS_BLOCK}', $block)
    Set-Content -LiteralPath $caddyfile -Value $site -Encoding UTF8
  } elseif (-not (Select-String -LiteralPath $caddyfile -Pattern 'handle_path /witness/\*' -Quiet)) {
    Write-Warning "A Caddyfile is there already ($caddyfile): add this block inside the site block for $Domain, then: Restart-Service $CaddyService"
    Write-Host $block
  }
  if (-not $caddyThere) {
    $cxml = @"
<service>
  <id>$CaddyService</id>
  <name>Purser Caddy (HTTPS)</name>
  <description>HTTPS in front of Purser's witness and notary on this server. docs/security/witness-vps.md</description>
  <executable>$CaddyDir\caddy.exe</executable>
  <arguments>run --config "$caddyfile" --adapter caddyfile</arguments>
  <env name="XDG_DATA_HOME" value="$CaddyDataDir" />
  <env name="XDG_CONFIG_HOME" value="$CaddyDataDir" />
  <logpath>$CaddyDataDir\logs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
  <onfailure action="restart" delay="10 sec" />
  <startmode>Automatic</startmode>
</service>
"@
    Install-WinSWService $CaddyService $CaddyDir $cxml $CaddyAccount
    Set-PrivateAcl $CaddyDataDir $CaddyAccount
  }

  # 6. Firewall: 443 in, for Caddy only; the witness's own port never reachable from outside.
  if (-not (Get-NetFirewallRule -DisplayName 'Purser HTTPS (Caddy)' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName 'Purser HTTPS (Caddy)' -Direction Inbound -Protocol TCP -LocalPort 443 -Program (Join-Path $CaddyDir 'caddy.exe') -Action Allow -Profile Any | Out-Null
  }
  if (-not (Get-NetFirewallRule -DisplayName 'Purser witness: no inbound' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName 'Purser witness: no inbound' -Direction Inbound -Protocol TCP -LocalPort $Port -Action Block -Profile Any | Out-Null
  }

  # 7. Start, and print the public key to pin.
  Start-Service -Name $Service
  if (-not $caddyThere) { Start-Service -Name $CaddyService } else { Restart-Service -Name $CaddyService }
  $health = $null
  for ($i = 0; $i -lt 30 -and -not $health; $i++) {
    Start-Sleep -Seconds 1
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing } catch { $health = $null }
  }
  if (-not $health) { throw "the witness did not answer on 127.0.0.1:${Port}; see $DataDir\logs" }
  Write-Host ''
  Write-Host 'The witness runs. Its PUBLIC key (pin it in Purser: PURSER_WITNESS_VKEYS), also at https://<domain>/witness/vkey:'
  Write-Host $health.vkey
} finally {
  Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
}
