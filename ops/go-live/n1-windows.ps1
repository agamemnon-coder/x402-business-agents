# Notary N1 on the owner's Windows Server VPS, in one command (ops/go-live/README.md, step 3).
#
# Run in an elevated Windows PowerShell 5.1 on the VPS, with PUBLIC values only:
#   powershell -ExecutionPolicy Bypass -File .\n1-windows.ps1 -Tag v1.2.3 -SourceSha256 <sha256 of the release tarball> `
#       -Domain notary1.<domain> -AdminIp <your address> [-LinkPeerN2 <N2's key_sha256>] [-WhatIf]
#
# What it does, each step idempotent (run it again to update to a new -Tag; nothing is downloaded twice):
#   1. downloads the release's source tarball (x402-business-agents-<tag>.tar.gz, made by .github/workflows/release.yml
#      with `git archive`) and refuses it unless its SHA-256 is -SourceSha256, the value in that release's SHA256SUMS
#      (check SHA256SUMS on your own computer first: npm run pq-release-verify, once the release key is set);
#   2. unpacks it with Windows' own tar.exe and warns if this script differs from the release's copy of it;
#   3. runs the repository's installer, notary\deploy\windows\install.ps1, from that release: Node.js, WinSW and Caddy at
#      pinned SHA-256; the notary built with npm ci; the services PurserNotary and PurserCaddy under their own virtual
#      service accounts (NT SERVICE\..., no password exists); the data folder ACL'd to the notary's account and
#      Administrators only; the firewall: inbound blocked, TCP 443 open, Remote Desktop from -AdminIp only;
#   4. if the witness (witness-server\windows\install-witness.ps1) installed the shared PurserCaddy service first, adds
#      the notary's own site block to that Caddyfile (once) and restarts Caddy, so both are served on 443;
#   5. prints N1's PUBLIC keys and endpoint, and the lines to paste into ops/go-live/public-values.json.
#
# The notary makes its own key pair (Ed25519 + ML-DSA-65, notary\src\keys.ts) on its first start, inside the data folder:
# no key is generated, typed, printed or copied by this script. DPAPI and the certificate store are not used because
# the notary's code reads its keys from files (the NTFS ACL is the control; turn BitLocker on). Node.js comes from the
# official zip of nodejs.org, pinned by its SHA-256 in install.ps1 (the same build as the MSI, without a system-wide
# install or a PATH change). Port 443 stays open to all addresses: Caddy's certificate comes from Let's Encrypt over
# TLS-ALPN-01 on 443, whose validation servers have no published addresses, and the notary's callers (the runner today)
# have no fixed address; every request is authenticated by signatures, not by address.

[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+$')][string]$Tag,
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$SourceSha256,
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9.-]+$')][string]$Domain,
  [ValidatePattern('^[0-9a-fA-F.:/]+$')][string]$AdminIp = "",
  [ValidatePattern('^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$')][string]$Repository = "agamemnon-coder/x402-business-agents",
  [string]$WorkRoot = "C:\ProgramData\PurserNotary\release",
  [string]$InstallDir = "C:\Program Files\PurserNotary",
  [string]$DataRoot = "C:\ProgramData\PurserNotary",
  # N2's key_sha256 (the ThinkPad's notary-n2 --init prints it): makes N1 the hub of N2's outbound link (TCP 7443).
  [ValidatePattern('^([0-9a-fA-F]{64})?$')][string]$LinkPeerN2 = "",
  # N2's attestation on the link (install.ps1): its device policy, the verifier module and the company id, together.
  [string]$LinkDevicePolicy = "",
  [string]$AttestVerifier = "",
  [ValidatePattern('^([0-9a-fA-F]{64})?$')][string]$AttestVerifierSha256 = "",
  # Only until N2's TPM is enrolled: the link without attestation, knowingly (install.ps1 refuses it otherwise).
  [switch]$AllowUnattestedLink,
  [ValidatePattern('^([A-Za-z0-9_-]{1,80})?$')][string]$Company = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Name = "x402-business-agents-$Tag"
$Tarball = Join-Path $WorkRoot "$Name.tar.gz"
$Source = Join-Path $WorkRoot $Name
$Marker = Join-Path $Source ".purser-source-sha256"
$Url = "https://github.com/$Repository/releases/download/$Tag/$Name.tar.gz"
$Want = $SourceSha256.ToUpperInvariant()
$SiteMarker = "# purser-notary N1 site (ops/go-live/n1-windows.ps1)"

function Assert-Admin {
  $id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in an elevated PowerShell (as Administrator)." }
}

function Test-Sha256([string]$Path) {
  return (Test-Path -LiteralPath $Path) -and ((Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash -eq $Want)
}

Assert-Admin
if ($PSVersionTable.PSVersion.Major -lt 5) { throw "Windows PowerShell 5.1 or later is needed." }
if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw "tar.exe (Windows Server 2019 and later) is needed to unpack the release." }

# 0. BitLocker: the key files are protected by their ACL; a stolen disk only by BitLocker.
try {
  $bl = Get-BitLockerVolume -MountPoint $env:SystemDrive -ErrorAction Stop
  if ($bl.ProtectionStatus -ne "On") { Write-Warning "BitLocker is not on for $($env:SystemDrive): turn it on (docs/security/approval-notary.md, Windows)." }
} catch { Write-Warning "BitLocker's state could not be read (the BitLocker feature may not be installed): check it by hand." }

# 1. The release tarball, at the pinned SHA-256.
if (-not (Test-Sha256 $Tarball)) {
  if ($PSCmdlet.ShouldProcess($Url, "Download the release source tarball")) {
    New-Item -ItemType Directory -Force -Path $WorkRoot | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Tarball
    if (-not (Test-Sha256 $Tarball)) {
      $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $Tarball).Hash
      Remove-Item -Force -LiteralPath $Tarball
      throw "SHA-256 mismatch for $Url`: expected $Want, got $got. Nothing was installed from it."
    }
  }
}

# 2. Unpacked once per tarball (the marker names the tarball's hash).
$unpacked = (Test-Path -LiteralPath $Marker) -and ((Get-Content -Raw -LiteralPath $Marker).Trim() -eq $Want)
if (-not $unpacked -and $PSCmdlet.ShouldProcess($Source, "Unpack $Name.tar.gz")) {
  if (Test-Path -LiteralPath $Source) { Remove-Item -Recurse -Force -LiteralPath $Source }
  & tar.exe -xzf $Tarball -C $WorkRoot
  if ($LASTEXITCODE -ne 0) { throw "tar.exe could not unpack $Tarball" }
  if (-not (Test-Path -LiteralPath (Join-Path $Source "notary\deploy\windows\install.ps1"))) { throw "$Source holds no notary\deploy\windows\install.ps1: is $Tag a Purser release?" }
  Set-Content -LiteralPath $Marker -Value $Want -Encoding ASCII
}
$Installer = Join-Path $Source "notary\deploy\windows\install.ps1"
$OwnCopy = Join-Path $Source "ops\go-live\n1-windows.ps1"
if ((Test-Path -LiteralPath $OwnCopy) -and $PSCommandPath -and ((Get-FileHash -LiteralPath $OwnCopy).Hash -ne (Get-FileHash -LiteralPath $PSCommandPath).Hash)) {
  Write-Warning "This script differs from the copy in $Tag ($OwnCopy): compare them before going on."
}

# 3. Caddy shared with the witness? Its service then runs another Caddy and another Caddyfile than install.ps1's.
$caddy = Get-CimInstance Win32_Service -Filter "Name='PurserCaddy'" -ErrorAction SilentlyContinue
$shared = $false
$sharedCaddyfile = $null
if ($caddy) {
  $exe = ($caddy.PathName -replace '^"([^"]+)".*$', '$1')
  if (-not $exe.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase)) {
    $shared = $true
    $sharedCaddyfile = Join-Path (Split-Path -Parent $exe) "Caddyfile"
  }
}

# 4. The repository's installer, from the release.
if ($PSCmdlet.ShouldProcess("notary N1 ($Domain)", "Run $Installer")) {
  $args4 = @{ Domain = $Domain; InstallDir = $InstallDir; DataRoot = $DataRoot }
  if ($AdminIp -ne "") { $args4.AdminIp = $AdminIp }
  if ($LinkPeerN2 -ne "") { $args4.LinkPeerN2 = $LinkPeerN2.ToLowerInvariant() }
  if ($LinkDevicePolicy -ne "") { $args4.LinkDevicePolicy = $LinkDevicePolicy }
  if ($AttestVerifier -ne "") { $args4.AttestVerifier = $AttestVerifier }
  if ($AttestVerifierSha256 -ne "") { $args4.AttestVerifierSha256 = $AttestVerifierSha256 }
  if ($AllowUnattestedLink) { $args4.AllowUnattestedLink = $true }
  if ($Company -ne "") { $args4.Company = $Company }
  & $Installer @args4
}

# 5. The notary's site in the shared Caddyfile (added once, never rewritten).
if ($shared) {
  if (-not (Test-Path -LiteralPath $sharedCaddyfile)) { throw "PurserCaddy is another installer's, but $sharedCaddyfile is missing: add the notary's site by hand (notary\deploy\Caddyfile)." }
  $has = Select-String -LiteralPath $sharedCaddyfile -SimpleMatch -Pattern $SiteMarker -Quiet
  if (-not $has -and $PSCmdlet.ShouldProcess($sharedCaddyfile, "Add the site block for $Domain")) {
    $site = (Get-Content -Raw -LiteralPath (Join-Path $Source "notary\deploy\Caddyfile"))
    $site = $site.Substring($site.IndexOf("notary.example.com {")).Replace("notary.example.com", $Domain)
    Add-Content -LiteralPath $sharedCaddyfile -Value "`r`n$SiteMarker`r`n$site" -Encoding UTF8
    Restart-Service -Name PurserCaddy
  }
}

if ($WhatIfPreference) { Write-Host "WhatIf: nothing was changed."; return }

# 6. N1's public keys and endpoint (not secret).
$node = Join-Path $InstallDir "node\node.exe"
$env:NOTARY_DATA_DIR = Join-Path $DataRoot "data"
$keys = (& $node (Join-Path $InstallDir "app\dist\cli.js") keys | Out-String) | ConvertFrom-Json
$endpoint = "https://$Domain"
try {
  $h = Invoke-RestMethod -UseBasicParsing -Uri "$endpoint/healthz" -TimeoutSec 10
  if ($h.key_id -ne $keys.key_id) { Write-Warning "$endpoint/healthz answers key_id $($h.key_id), not $($keys.key_id)" }
} catch { Write-Warning "$endpoint/healthz did not answer from this machine (DNS not pointed yet, or no hairpin route): check it from your own computer." }

Write-Host ""
Write-Host "N1 is installed. Public values (copy them by hand; none is secret):"
Write-Host "  endpoint   $endpoint"
Write-Host "  key_id     $($keys.key_id)"
Write-Host "  ed25519    $($keys.ed25519)"
Write-Host "  ml_dsa_65  $($keys.ml_dsa_65)"
Write-Host ""
Write-Host "ops/go-live/public-values.json, notaries.N1:"
Write-Host ('  "N1": { "url": "' + $endpoint + '", "key_id": "' + $keys.key_id + '" }')
Write-Host "The notary policy's settings file (npm run notary -- enrol), keys.N1: the JSON of 'node dist\cli.js keys' above."
Write-Host "Next: back up notary-ed25519.pem and notary-ml-dsa-65.seed from $($env:NOTARY_DATA_DIR) (approval-notary.md, Key backup)."
