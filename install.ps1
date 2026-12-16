# Installs kitdeck into Herdr on Windows, as install.sh does on macOS and Linux: the kitdeck CLI
# (the panel's data), the Herdr mods, the themes and the "kitdeck" layout, and Claude Code's devkit plugin.
# Run again to update; it overwrites the kitdeck mods, themes and layout in Herdr's folder.
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# Keep this file ASCII: Windows PowerShell 5.1 reads a script without a BOM in the ANSI code page.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$herdr = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME ".config\herdr-app" }

if (-not (Test-Path $herdr)) { Write-Host "Herdr's folder $herdr is missing: install Herdr and open it once."; exit 1 }
Write-Host "1/3 kitdeck CLI"
if (Get-Command cargo -ErrorAction SilentlyContinue) {
  cargo install --locked --force --path (Join-Path $here "cli")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "cargo not found: skipped. The kitdeck panel offers to download the CLI."
}

Write-Host "2/3 Herdr mods, themes, layout"
foreach ($d in "mods", "themes", "layouts") { New-Item -ItemType Directory -Force -Path (Join-Path $herdr $d) | Out-Null }
foreach ($mod in "kitdeck", "kitdeck-side", "kitdeck-tabs", "kitdeck-status") {
  $dst = Join-Path $herdr "mods\$mod"
  if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
  Copy-Item -Recurse (Join-Path $here "herdr\mods\$mod") $dst
}
Copy-Item (Join-Path $here "herdr\themes\*.json") (Join-Path $herdr "themes")
Copy-Item (Join-Path $here "herdr\layouts\kitdeck.json") (Join-Path $herdr "layouts")

# Ctrl+Alt+B folds the devkit panel in the kitdeck layout (added to keys.json, other keys kept).
# Not Win+Alt+B as on macOS's Cmd+Alt+B: Windows 11 uses that for HDR.
$keysPath = Join-Path $herdr "keys.json"
$keys = if (Test-Path $keysPath) { [IO.File]::ReadAllText($keysPath) | ConvertFrom-Json } else { [pscustomobject]@{} }
if (-not $keys.PSObject.Properties["layout:kitdeck"]) { $keys | Add-Member -NotePropertyName "layout:kitdeck" -NotePropertyValue ([pscustomobject]@{}) }
$fold = [pscustomobject]@{ command = "layout.toggle"; args = [pscustomobject]@{ id = "kitdeck-card" } }
$keys."layout:kitdeck" | Add-Member -NotePropertyName "ctrl-alt-b" -NotePropertyValue $fold -Force
# UTF-8 without a BOM (Set-Content -Encoding UTF8 in PowerShell 5.1 writes one).
[IO.File]::WriteAllText($keysPath, ($keys | ConvertTo-Json -Depth 32), (New-Object Text.UTF8Encoding $false))

Write-Host "3/3 devkit plugin"
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Host "Claude Code is missing. After installing it run: claude plugin install devkit --marketplace JQ-WCoding/devkit"
} elseif ($(try { claude plugin list 2>$null } catch { "" }) | Select-String -SimpleMatch "devkit@") {
  Write-Host "devkit is already installed (the panel's Setup tab offers an update when it is old)"
} else {
  claude plugin install devkit --marketplace JQ-WCoding/devkit
}

# 2>&1 on a native command turns its stderr into errors, which Stop would throw on PowerShell 5.1.
if (Get-Command herdr-app -ErrorAction SilentlyContinue) { try { herdr-app do layout.switch --name kitdeck 2>&1 | Out-Null } catch { } }
Write-Host "Done. In Herdr, switch to the kitdeck layout from the layout switcher."
