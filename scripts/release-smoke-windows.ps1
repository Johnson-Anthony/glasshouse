# Smoke-tests the Windows installers the way users get them: release.yml runs
# it on each Windows build before the release is published (a failure keeps
# the release a draft), and ci.yml's installers job runs it on the debug
# installers of every push.
#
# For the NSIS setup, then the MSI, it:
#   1. takes a snapshot of every place an install writes: the install
#      folders, Start menus and desktops (names with "glasshouse" in them),
#      the uninstall entries, HKCU/HKLM\Software\<publisher>, the 0.2.0
#      publisher key, and HKCU\Software\Classes\Directory and \Drive, where
#      "Open folders with glasshouse" puts its verb (task 30);
#   2. installs silently, checks the exe is where it should be and the
#      uninstall entry names this version;
#   3. runs the release smoke flow (e2e/release-smoke.test.mjs) on the
#      installed exe, through tauri-driver and msedgedriver, unelevated;
#   4. turns "Open folders with glasshouse" on with the installed exe;
#   5. uninstalls silently (the NSIS uninstaller as Windows runs it, so it
#      removes its own folder), and compares with the first snapshot.
# Anything new or gone fails the run, except the app's own data folders
# (%LOCALAPPDATA% and %APPDATA%\<identifier>: settings, logs, caches), which
# an uninstall leaves, as most do.
#
#   pwsh ./scripts/release-smoke-windows.ps1 -Bundle src-tauri\target\release\bundle -Version 0.2.0
#
# It needs node, tauri-driver 2.1.0 (in ~/.cargo/bin) and E2E_NATIVE_DRIVER
# from e2e/edgedriver.ps1. Run it elevated (the MSI installs per machine) on
# a throwaway machine: it installs and uninstalls glasshouse, and changes
# HKCU\Software\Classes. Snapshots, the flow's artifacts and the MSI logs go
# to -Artifacts.
#Requires -Version 7
param(
  # The folder with nsis\ and msi\ in it: target\release\bundle, or
  # target\debug\bundle for CI's debug installers.
  [Parameter(Mandatory)][string]$Bundle,
  # The version the installers must be (the tag without its "v").
  [Parameter(Mandatory)][string]$Version,
  [string]$Artifacts = (Join-Path ($env:RUNNER_TEMP ?? $env:TEMP) 'release-smoke')
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-smoke-lib.ps1')

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$conf = Get-Content -Raw (Join-Path $root 'src-tauri\tauri.conf.json') | ConvertFrom-Json
$product = $conf.productName
$publisher = $conf.bundle.publisher
$identifier = $conf.identifier
New-Item -ItemType Directory -Force -Path $Artifacts | Out-Null
$failures = [System.Collections.Generic.List[string]]::new()

function Add-Failure([string]$Round, [string]$Text) {
  $line = "${Round}: $Text"
  Write-Host "::error::$line"
  $script:failures.Add($line)
}

function Invoke-Checked($File, [string[]]$Arguments) {
  $p = Start-Process $File -ArgumentList $Arguments -Wait -PassThru -NoNewWindow
  # 3010: done, a restart is needed to finish.
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) {
    throw "$File $Arguments exited $($p.ExitCode)"
  }
}

$uninstallKeys = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
$fileRoots = @(
  @{ Path = $env:LOCALAPPDATA },
  @{ Path = $env:APPDATA },
  @{ Path = $env:ProgramFiles },
  @{ Path = ${env:ProgramFiles(x86)} },
  @{ Path = $env:ProgramData },
  @{ Path = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu'); Recurse = $true },
  @{ Path = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu'); Recurse = $true },
  @{ Path = [Environment]::GetFolderPath('Desktop') },
  @{ Path = [Environment]::GetFolderPath('CommonDesktopDirectory') }
)
$registryRoots = @(
  @{ Path = 'HKCU:\Software'; Filter = $true },
  @{ Path = 'HKLM:\SOFTWARE'; Filter = $true },
  @{ Path = "HKCU:\Software\$publisher"; Recurse = $true },
  @{ Path = "HKLM:\SOFTWARE\$publisher"; Recurse = $true },
  # 0.2.0's installers were built with "glasshouse" as the publisher.
  @{ Path = 'HKCU:\Software\glasshouse'; Recurse = $true },
  @{ Path = 'HKCU:\Software\Classes'; Filter = $true },
  @{ Path = 'HKLM:\SOFTWARE\Classes'; Filter = $true },
  @{ Path = 'HKCU:\Software\Classes\Directory'; Recurse = $true },
  @{ Path = 'HKCU:\Software\Classes\Drive'; Recurse = $true },
  @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths'; Recurse = $true; Filter = $true },
  @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths'; Recurse = $true; Filter = $true },
  @{ Path = 'HKLM:\SOFTWARE\Classes\Installer\Products'; Recurse = $true; Filter = $true },
  @{ Path = 'HKCU:\Software\Microsoft\Installer\Products'; Recurse = $true; Filter = $true }
) + @($uninstallKeys | ForEach-Object { @{ Path = $_; Recurse = $true; Filter = $true } })
# The app's own data: an uninstall leaves it, so a reinstall keeps settings.
$allowed = @($env:LOCALAPPDATA, $env:APPDATA) | ForEach-Object { '^file:' + [regex]::Escape((Join-Path $_ $identifier)) + '$' }
# An empty key that was there before may go: turning "Open folders with
# glasshouse" off removes Directory, Drive and their shell keys once nothing
# is left in them (hooks.nsh, integration_win.rs), and an empty key holds
# nothing of anyone's. A key with anything in it must stay.
$harmlessGone = @('^reg:[^|]* \(empty\)$')

# The snapshot's lines, also written to the artifacts (an empty file when
# there are none). PowerShell turns an empty array returned from a function
# into $null, so callers wrap the call in @(); on a clean machine the first
# snapshot is empty.
function Get-Snapshot([string]$Name) {
  [string[]]$lines = @(Get-FileSnapshot -Roots $fileRoots) + @(Get-RegistrySnapshot -Roots $registryRoots)
  [System.IO.File]::WriteAllLines((Join-Path $Artifacts "snapshot-$Name.txt"), $lines)
  return $lines
}

function Get-DefaultVerb($Key) {
  if (Test-Path $Key) { (Get-Item $Key).GetValue('') } else { $null }
}

# The uninstall entry whose DisplayName is the product's, under one root.
function Get-UninstallEntry($Under) {
  if (-not (Test-Path $Under)) { return $null }
  Get-ChildItem $Under | ForEach-Object { Get-ItemProperty $_.PSPath } |
    Where-Object { $_.DisplayName -eq $product } | Select-Object -First 1
}

# glasshouse processes running from $Dir: stopped, with a warning. An
# installer that starts the app, or a process the flow left, would keep the
# uninstaller from removing the exe.
function Stop-AppProcess([string]$Round, [string]$Dir, [string]$When) {
  $running = @(Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($Dir, [StringComparison]::OrdinalIgnoreCase) })
  if ($running.Count -eq 0) { return }
  Write-Host "::warning::${Round}: $($running.Count) process(es) from $Dir were running $When; stopping them: $(($running | ForEach-Object { "$($_.Id) $($_.Path)" }) -join ', ')"
  $running | Stop-Process -Force
  $running | ForEach-Object { $_.WaitForExit(10000) | Out-Null }
}

function Invoke-Flow([string]$Round, [string]$Exe) {
  $out = Join-Path $Artifacts "flow-$Round"
  $env:E2E_APP = $Exe
  $env:E2E_EXPECT_VERSION = $Version
  $env:E2E_ARTIFACTS = $out
  try {
    & node --test --test-concurrency=1 --test-reporter=spec (Join-Path $root 'e2e\release-smoke.test.mjs')
    if ($LASTEXITCODE -ne 0) { Add-Failure $Round "the release smoke flow failed on $Exe (exit $LASTEXITCODE); its artifacts are in $out" }
  } finally {
    Remove-Item Env:E2E_APP, Env:E2E_EXPECT_VERSION, Env:E2E_ARTIFACTS -ErrorAction SilentlyContinue
  }
}

function Invoke-Round {
  param([string]$Round, [string]$Installer, [scriptblock]$Install, [string]$Exe, [string]$UninstallRoot, [scriptblock]$Uninstall)
  Write-Host "::group::$Round ($Installer): install"
  $before = @(Get-Snapshot "$Round-before")
  # A folder from an earlier install would be taken for this one's, and its
  # removal for a loss. (installers-check.ps1 uninstalls in place, with _?=,
  # which leaves the NSIS folder: run it after this script.)
  $installDir = Split-Path $Exe
  if (Test-Path $installDir) {
    Write-Host '::endgroup::'
    Add-Failure $Round "$installDir is already there before installing ($((Get-ChildItem -Force $installDir).Name -join ', ')), so this round can't tell what the install adds and leaves; start from a machine without glasshouse"
    return
  }
  try {
    & $Install
  } catch {
    Write-Host '::endgroup::'
    Add-Failure $Round "installing failed: $_"
    return
  }
  $installed = @(Get-Snapshot "$Round-installed")
  Write-Host 'The install added:'
  (Compare-Snapshot -Before $before -After $installed).Left | ForEach-Object { Write-Host "  + $_" }
  Write-Host '::endgroup::'
  if (-not (Test-Path $Exe)) {
    Add-Failure $Round "$Exe isn't there after installing"
    return
  }
  $entry = Get-UninstallEntry $UninstallRoot
  if (-not $entry) {
    Add-Failure $Round "no uninstall entry named $product under $UninstallRoot"
  } elseif ($entry.DisplayVersion -notmatch "^$([regex]::Escape($Version))(\.0)?$") {
    Add-Failure $Round "the uninstall entry says version $($entry.DisplayVersion), not $Version"
  }
  Stop-AppProcess $Round (Split-Path $Exe) 'after installing'

  Write-Host "::group::${Round}: the release smoke flow on $Exe"
  Invoke-Flow $Round $Exe
  Write-Host '::endgroup::'
  Stop-AppProcess $Round (Split-Path $Exe) 'after the flow'

  Write-Host "::group::${Round}: Open folders with glasshouse"
  try {
    Invoke-Checked $Exe @('--integration-on', 'folders')
    foreach ($k in 'HKCU:\Software\Classes\Directory\shell', 'HKCU:\Software\Classes\Drive\shell') {
      $v = Get-DefaultVerb $k
      if ($v -ne 'glasshouse') { Add-Failure $Round "$k's default verb is '$v' after turning it on, not glasshouse" }
    }
  } catch {
    Add-Failure $Round "turning on Open folders with glasshouse failed: $_"
  }
  Write-Host '::endgroup::'
  Stop-AppProcess $Round (Split-Path $Exe) 'before uninstalling'

  Write-Host "::group::${Round}: uninstall"
  try {
    & $Uninstall
  } catch {
    Add-Failure $Round "uninstalling failed: $_"
  }
  $after = @(Get-Snapshot "$Round-uninstalled")
  Write-Host '::endgroup::'
  $diff = Compare-Snapshot -Before $before -After $after -Allowed $allowed -HarmlessGone $harmlessGone
  foreach ($line in $diff.Kept) { Write-Host "${Round}: kept, the app's own data: $line" }
  foreach ($line in $diff.Cleared) { Write-Host "${Round}: removed, but it was an empty key: $line" }
  foreach ($line in $diff.Left) { Add-Failure $Round "left after uninstalling: $line" }
  foreach ($line in $diff.Removed) { Add-Failure $Round "gone after uninstalling, though it was there before installing: $line" }
  if ($diff.Left.Count -eq 0 -and $diff.Removed.Count -eq 0) { Write-Host "${Round}: nothing left behind" }
}

$setup = Get-ChildItem (Join-Path $Bundle 'nsis\*-setup.exe') | Select-Object -First 1
$msi = Get-ChildItem (Join-Path $Bundle 'msi\*.msi') | Select-Object -First 1
if (-not $setup -or -not $msi) { throw "No NSIS setup or MSI under $Bundle (nsis\*-setup.exe, msi\*.msi)" }
Write-Host "Installers: $($setup.Name), $($msi.Name); version $Version"

# NSIS: per user, into %LOCALAPPDATA%\<product>. Its uninstaller copies
# itself to %TEMP% and returns at once; the copy removes the folder, so wait
# for that. (installers-check.ps1 runs it in place with _?=, which can't
# remove its own folder.)
$userDir = Join-Path $env:LOCALAPPDATA $product
Invoke-Round -Round 'NSIS' -Installer $setup.Name `
  -Install { Invoke-Checked $setup.FullName @('/S') } `
  -Exe (Join-Path $userDir "$product.exe") `
  -UninstallRoot $uninstallKeys[0] `
  -Uninstall {
    Invoke-Checked (Join-Path $userDir 'uninstall.exe') @('/S')
    # The copy runs from %TEMP%\~nsu*.tmp\ (Au_.exe or Un_A.exe, by NSIS
    # version). Done when the folder is gone, or when no copy runs any more.
    $deadline = (Get-Date).AddSeconds(120)
    Start-Sleep -Seconds 2
    while ((Test-Path $userDir) -and (Get-Date) -lt $deadline) {
      $busy = @(Get-Process | Where-Object { $_.Path -match '\\~nsu[^\\]*\\' })
      if ($busy.Count -eq 0) { break }
      Start-Sleep -Seconds 1
    }
    if (Test-Path $userDir) { Write-Host "$userDir still holds: $((Get-ChildItem -Force $userDir).Name -join ', ')" }
  }

# MSI: per machine, into %ProgramFiles%\<product>.
Invoke-Round -Round 'MSI' -Installer $msi.Name `
  -Install { Invoke-Checked 'msiexec.exe' @('/i', "`"$($msi.FullName)`"", '/qn', '/l*v', "`"$Artifacts\msi-install.log`"") } `
  -Exe (Join-Path $env:ProgramFiles "$product\$product.exe") `
  -UninstallRoot $uninstallKeys[1] `
  -Uninstall { Invoke-Checked 'msiexec.exe' @('/x', "`"$($msi.FullName)`"", '/qn', '/l*v', "`"$Artifacts\msi-uninstall.log`"") }

if ($failures.Count -gt 0) {
  Write-Host "release smoke (Windows installers): FAILED, $($failures.Count) problem(s):"
  $failures | ForEach-Object { Write-Host "  - $_" }
  Write-Host "Snapshots, the flow's artifacts and the MSI logs are in $Artifacts."
  exit 1
}
Write-Host "release smoke (Windows installers): ok, $($setup.Name) and $($msi.Name)"
