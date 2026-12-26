$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20 or newer is required. Install Node.js, then run this script again."
}

$octoUrl = Read-Host "Enter the OctoPrint base URL (for example http://printer.local)"
if (-not $octoUrl) {
    throw "An OctoPrint base URL is required."
}
$parsedUrl = $null
if (-not [Uri]::TryCreate($octoUrl, [UriKind]::Absolute, [ref]$parsedUrl) -or $parsedUrl.Scheme -notin @("http", "https")) {
    throw "Enter a valid http:// or https:// OctoPrint URL."
}

$secureKey = Read-Host "Enter the OctoPrint API key (input is hidden)" -AsSecureString
$keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)

try {
    $env:OCTOPRINT_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
    $env:OCTOPRINT_URL = $octoUrl.TrimEnd("/")
    node (Join-Path $PSScriptRoot "server.mjs")
}
finally {
    Remove-Item Env:OCTOPRINT_API_KEY -ErrorAction SilentlyContinue
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
    $secureKey.Dispose()
}
