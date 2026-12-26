$ErrorActionPreference = "Stop"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    throw "Node.js 20 or newer is required. Install Node.js, then run install.ps1 again."
}
$nodeVersionText = (& $node.Source --version).Trim() -replace "^v", ""
$nodeVersion = [version]$nodeVersionText
if ($nodeVersion.Major -lt 20) {
    throw "Node.js 20 or newer is required. Found $nodeVersion."
}

$sourcePath = $PSScriptRoot
$installPath = Join-Path $env:LOCALAPPDATA "Programs\PrinterFleet"
New-Item -ItemType Directory -Path $installPath -Force | Out-Null
foreach ($item in @("package.json", "server.mjs", "run.ps1", "apply-update.ps1", "public", "src")) {
    $sourceItem = Join-Path $sourcePath $item
    if (Test-Path -LiteralPath $sourceItem -PathType Container) {
        Copy-Item -LiteralPath $sourceItem -Destination $installPath -Recurse -Force
    } elseif (Test-Path -LiteralPath $sourceItem -PathType Leaf) {
        Copy-Item -LiteralPath $sourceItem -Destination $installPath -Force
    } else {
        throw "Required PrinterFleet file is missing: $item"
    }
}

$marker = @{ product = "PrinterFleet"; installedAt = (Get-Date).ToUniversalTime().ToString("o") }
$markerJson = $marker | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path $installPath ".printerfleet-installed.json"), $markerJson, [Text.UTF8Encoding]::new($false))

$shortcutDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null
$shortcutPath = Join-Path $shortcutDirectory "PrinterFleet.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = (Get-Command powershell.exe).Source
$shortcut.Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $installPath 'run.ps1')`""
$shortcut.WorkingDirectory = $installPath
$shortcut.Description = "Start PrinterFleet local web app"
$shortcut.Save()

$desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::Desktop)
if ($desktopDirectory) {
    New-Item -ItemType Directory -Path $desktopDirectory -Force | Out-Null
    $desktopShortcutPath = Join-Path $desktopDirectory "PrinterFleet.lnk"
    $desktopShortcut = $shell.CreateShortcut($desktopShortcutPath)
    $desktopShortcut.TargetPath = (Get-Command powershell.exe).Source
    $desktopShortcut.Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $installPath 'run.ps1')`""
    $desktopShortcut.WorkingDirectory = $installPath
    $desktopShortcut.Description = "Start PrinterFleet local web app"
    $desktopShortcut.Save()
}

Write-Host "PrinterFleet installed to $installPath"
Write-Host "Starting the local app and first-run printer setup."
$runPath = Join-Path $installPath "run.ps1"
Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$runPath`"" -WorkingDirectory $installPath
