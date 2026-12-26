param(
    [Parameter(Mandatory = $true)][string]$ArchiveUrl,
    [Parameter(Mandatory = $true)][string]$InstallPath,
    [Parameter(Mandatory = $true)][int]$ParentPid
)

$ErrorActionPreference = "Stop"
$expectedPath = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs\PrinterFleet")).TrimEnd("\")
$actualPath = [IO.Path]::GetFullPath($InstallPath).TrimEnd("\")
if (-not [string]::Equals($expectedPath, $actualPath, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Update target does not match the current-user PrinterFleet installation."
}

$archiveUri = [Uri]$ArchiveUrl
if ($archiveUri.Scheme -ne "https" -or $archiveUri.Host -ne "api.github.com" -or $archiveUri.AbsolutePath -notmatch '^/repos/Duan814/PrinterFleet/zipball/') {
    throw "Update archive URL is not an approved PrinterFleet release URL."
}

while (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) {
    Start-Sleep -Milliseconds 400
}

$workPath = Join-Path $env:TEMP ("PrinterFleet-update-" + [Guid]::NewGuid().ToString("N"))
$extractPath = Join-Path $workPath "extract"
$archivePath = Join-Path $workPath "release.zip"
New-Item -ItemType Directory -Path $extractPath -Force | Out-Null
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $ArchiveUrl -OutFile $archivePath -UseBasicParsing
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractPath -Force
    $releaseRoot = Get-ChildItem -LiteralPath $extractPath -Directory | Select-Object -First 1
    if (-not $releaseRoot -or -not (Test-Path -LiteralPath (Join-Path $releaseRoot.FullName "server.mjs"))) {
        throw "Downloaded release did not contain a PrinterFleet app."
    }

    $backupPath = Join-Path $workPath "old-app"
    New-Item -ItemType Directory -Path $backupPath -Force | Out-Null
    foreach ($item in Get-ChildItem -LiteralPath $expectedPath -Force) {
        Copy-Item -LiteralPath $item.FullName -Destination $backupPath -Recurse -Force
    }
    try {
        foreach ($item in Get-ChildItem -LiteralPath $releaseRoot.FullName -Force) {
            Copy-Item -LiteralPath $item.FullName -Destination $expectedPath -Recurse -Force
        }
    } catch {
        foreach ($item in Get-ChildItem -LiteralPath $backupPath -Force) {
            Copy-Item -LiteralPath $item.FullName -Destination $expectedPath -Recurse -Force
        }
        throw
    }

    try {
        $desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::Desktop)
        if ($desktopDirectory) {
            New-Item -ItemType Directory -Path $desktopDirectory -Force | Out-Null
            $shell = New-Object -ComObject WScript.Shell
            $desktopShortcut = $shell.CreateShortcut((Join-Path $desktopDirectory "PrinterFleet.lnk"))
            $desktopShortcut.TargetPath = (Get-Command powershell.exe).Source
            $desktopShortcut.Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $expectedPath 'run.ps1')`""
            $desktopShortcut.WorkingDirectory = $expectedPath
            $desktopShortcut.Description = "Start PrinterFleet local web app"
            $desktopShortcut.Save()
        }
    } catch {
        Write-Warning "Could not create the PrinterFleet desktop shortcut: $($_.Exception.Message)"
    }

    $runPath = Join-Path $expectedPath "run.ps1"
    Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$runPath`"" -WorkingDirectory $expectedPath -WindowStyle Hidden
} finally {
    $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd("\") + "\"
    $resolvedWork = [IO.Path]::GetFullPath($workPath)
    if ($resolvedWork.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedWork)) {
        Remove-Item -LiteralPath $resolvedWork -Recurse -Force -ErrorAction SilentlyContinue
    }
}
