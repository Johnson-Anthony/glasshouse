# Snapshot and compare helpers for scripts/release-smoke-windows.ps1. A
# snapshot is a list of lines, one per file, folder, registry key or registry
# value, so two of them compare as plain text. Dot-source this file:
#   . ./scripts/release-smoke-lib.ps1
# Get-FileSnapshot and Compare-Snapshot also run on Linux (pwsh), which is how
# scripts/release-smoke.test.mjs tests them; Get-RegistrySnapshot needs Windows.

# Files and folders under each root whose name matches $Match: a root's own
# entries, or with Recurse every entry below it. A root that isn't there
# gives nothing. One line per entry: "file:<full path>".
function Get-FileSnapshot {
  param(
    # Each: @{ Path = '...'; Recurse = $true|$false }
    [object[]]$Roots,
    [string]$Match = 'glasshouse'
  )
  $lines = foreach ($root in $Roots) {
    if (-not $root.Path -or -not (Test-Path -LiteralPath $root.Path)) { continue }
    Get-ChildItem -LiteralPath $root.Path -Force -Recurse:([bool]$root.Recurse) -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match $Match } |
      ForEach-Object { "file:$($_.FullName)" }
  }
  return @($lines | Sort-Object -Unique)
}

# Registry keys and values under each root. One line per key ("reg:<key>",
# or "reg:<key> (empty)" for a key with no subkeys and no values) and per
# value ("reg:<key>|<name>=<data>", the default value's name is empty). With Filter, only lines that match $Match; with Recurse, every key
# below the root too, else the root and its direct subkeys' names only.
function Get-RegistrySnapshot {
  param(
    # Each: @{ Path = 'HKCU:\...'; Recurse = $true|$false; Filter = $true|$false }
    [object[]]$Roots,
    [string]$Match = 'glasshouse|Anthony Johnson'
  )
  $lines = foreach ($root in $Roots) {
    if (-not (Test-Path -LiteralPath $root.Path)) { continue }
    $rootKey = Get-Item -LiteralPath $root.Path
    $keys = @($rootKey)
    if ($root.Recurse) {
      $keys += @(Get-ChildItem -LiteralPath $root.Path -Recurse -ErrorAction SilentlyContinue)
    } else {
      $keys += @(Get-ChildItem -LiteralPath $root.Path -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ Name = $_.Name; NameOnly = $true } })
    }
    $found = foreach ($key in $keys) {
      if ($key.PSObject.Properties['NameOnly']) { "reg:$($key.Name)"; continue }
      if ($key.SubKeyCount -eq 0 -and $key.ValueCount -eq 0) { "reg:$($key.Name) (empty)"; continue }
      "reg:$($key.Name)"
      foreach ($name in $key.GetValueNames()) {
        $data = $key.GetValue($name, $null, 'DoNotExpandEnvironmentNames')
        if ($data -is [array]) { $data = $data -join ',' }
        "reg:$($key.Name)|$name=$data"
      }
    }
    if ($root.Filter) { $found | Where-Object { $_ -match $Match } } else { $found }
  }
  return @($lines | Sort-Object -Unique)
}

# What changed from $Before to $After. Added lines that match one of the
# $Allowed patterns are Kept (the app's own data, which an uninstall leaves);
# every other added line is Left. Lines that went and match one of the
# $HarmlessGone patterns are Cleared (an empty key, which held nothing of
# anyone's); every other line that went is Removed. Comparison ignores case,
# as Windows paths and registry keys do.
function Compare-Snapshot {
  param(
    [AllowEmptyCollection()][string[]]$Before = @(),
    [AllowEmptyCollection()][string[]]$After = @(),
    [string[]]$Allowed = @(),
    [string[]]$HarmlessGone = @()
  )
  $cmp = [System.StringComparer]::OrdinalIgnoreCase
  # A function that outputs nothing gives $null, not an empty array, and
  # @($null) has one element: on a clean machine the first snapshot is
  # empty, and that $null came out as a blank "gone" line (CI's second run).
  # Blank lines are never part of a snapshot.
  $was = [System.Collections.Generic.HashSet[string]]::new($cmp)
  $now = [System.Collections.Generic.HashSet[string]]::new($cmp)
  foreach ($line in $Before) { if (-not [string]::IsNullOrWhiteSpace($line)) { [void]$was.Add($line) } }
  foreach ($line in $After) { if (-not [string]::IsNullOrWhiteSpace($line)) { [void]$now.Add($line) } }
  $kept = [System.Collections.Generic.List[string]]::new()
  $left = [System.Collections.Generic.List[string]]::new()
  $removed = [System.Collections.Generic.List[string]]::new()
  $cleared = [System.Collections.Generic.List[string]]::new()
  foreach ($line in $now) {
    if ($was.Contains($line)) { continue }
    $ok = $false
    foreach ($pattern in $Allowed) { if ($line -match $pattern) { $ok = $true; break } }
    if ($ok) { $kept.Add($line) } else { $left.Add($line) }
  }
  foreach ($line in $was) {
    if ($now.Contains($line)) { continue }
    $ok = $false
    foreach ($pattern in $HarmlessGone) { if ($line -match $pattern) { $ok = $true; break } }
    if ($ok) { $cleared.Add($line) } else { $removed.Add($line) }
  }
  return [pscustomobject]@{
    Kept = @($kept | Sort-Object)
    Left = @($left | Sort-Object)
    Removed = @($removed | Sort-Object)
    Cleared = @($cleared | Sort-Object)
  }
}
