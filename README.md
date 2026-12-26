# PrinterFleet

PrinterFleet is a local web app for monitoring and controlling multiple 3D printers. The first connector targets an OctoPrint instance. The initial screen is read-only; uploading and starting prints are planned next.

## Run on Windows

Requires Node.js 20 or newer. From PowerShell in this folder:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\run.ps1
```

The script asks for an OctoPrint API key with hidden input, passes it only to the local backend process, then clears it from the PowerShell environment when the app exits. The key is not stored in the browser or project files. Prefer an app-specific key from OctoPrint's Application Keys plugin.

Open `http://127.0.0.1:8765`. Stop the app with `Ctrl+C` in the PowerShell window.

The local server binds only to `127.0.0.1`. At launch, enter the OctoPrint base URL and an app-specific API key. The URL and key are held only by the local backend process and are not saved to the project.

## Current scope

- Read OctoPrint printer state and temperatures.
- Read current job name and progress.
- Refresh automatically every five seconds.
- Keep the OctoPrint API key on the Windows backend; never return it to the UI.
- No printer commands are sent by this first version.

OctoPrint's API must be reachable from the Windows workstation. If OctoPrint is bound only to loopback on its host, provide a secure reverse-proxy or other narrowly scoped access path that preserves the `X-Api-Key` header. Avoid exposing the API publicly or placing its key in browser code.
