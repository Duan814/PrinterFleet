$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20 or newer is required. Install Node.js, then run this script again."
}

$serverPath = Join-Path $PSScriptRoot "server.mjs"
$serverArgument = '"' + $serverPath + '"'
$server = Start-Process -FilePath (Get-Command node).Source -ArgumentList $serverArgument -WorkingDirectory $PSScriptRoot -PassThru -NoNewWindow
try {
    Start-Sleep -Milliseconds 800
    Start-Process "http://127.0.0.1:8765"
    Wait-Process -Id $server.Id
}
finally {
    if (Get-Process -Id $server.Id -ErrorAction SilentlyContinue) {
        Stop-Process -Id $server.Id -Force
    }
}
