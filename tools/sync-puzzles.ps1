# Checks puzzles.json for mistakes, prints every gap, and rebuilds puzzles-offline.js.
# Run after every edit to puzzles.json:
#   powershell -ExecutionPolicy Bypass -File tools\sync-puzzles.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$json = [IO.File]::ReadAllText("$root\puzzles.json", [Text.Encoding]::UTF8)
$pairs = $json | ConvertFrom-Json
$errors = @()

if ($pairs.Count -lt 5 -or $pairs.Count % 5) { $errors += "Need a multiple of 5 pairs, found $($pairs.Count)" }

for ($i = 0; $i -lt $pairs.Count; $i++) {
  $p = $pairs[$i]
  $name = "Pair $($i + 1)"
  foreach ($field in 'eventA', 'eventB', 'fact', 'source') {
    if ([string]::IsNullOrWhiteSpace($p.$field)) { $errors += "${name}: missing $field" }
  }
  foreach ($field in 'yearA', 'yearB') {
    if ($p.$field -isnot [int] -or $p.$field -eq 0) { $errors += "${name}: $field must be a whole number and not 0 (there was no year 0)" }
  }
  $gap = [Math]::Abs($p.yearA - $p.yearB)
  if (($p.yearA -lt 0) -ne ($p.yearB -lt 0)) { $gap-- }
  if ($gap -gt 15000) { $errors += "${name}: gap $gap is past the end of the slider (15,000)" }
  '{0,2}. Day {1}  {2,6} years  {3} / {4}' -f ($i + 1), ([Math]::Floor($i / 5) + 1), $gap, $p.eventA, $p.eventB
}

if ($errors) { $errors | ForEach-Object { Write-Host "ERROR  $_" }; exit 1 }

$out = "// Generated from puzzles.json by tools/sync-puzzles.ps1. Do not edit.`nwindow.OFFLINE_PUZZLES = $($json.Trim());`n"
[IO.File]::WriteAllText("$root\puzzles-offline.js", $out, (New-Object Text.UTF8Encoding $false))
"OK: $($pairs.Count) pairs checked, puzzles-offline.js rebuilt."
