# PrinterFleet

PrinterFleet is a Windows-hosted local web app for monitoring and managing multiple 3D printers. OctoPrint is the first supported printer system; other systems can be added through separate adapters.

## Install on Windows

The first version requires Windows PowerShell 5.1 and Node.js 20 or newer.

1. Download or clone this repository to the workstation.
2. Open PowerShell in the downloaded project folder.
3. Run `Set-ExecutionPolicy -Scope Process Bypass` for this PowerShell session if scripts are blocked.
4. Run `./install.ps1`.

The installer copies PrinterFleet to `%LOCALAPPDATA%\Programs\PrinterFleet`, adds Start Menu and desktop shortcuts, and launches the app. On first launch, PrinterFleet opens the setup wizard for the first printer. Later, use **Add printer** to add more.

Enter an OctoPrint display name, URL, and app-specific API key. PrinterFleet checks the API connection before saving. API keys are encrypted using Windows DPAPI for the current Windows user and stored under `%LOCALAPPDATA%\PrinterFleet`; they are not sent back to the browser or written into the app folder. A saved key can only be decrypted by the same Windows user on that computer.

On first use of **File library**, enter one Windows folder path for STL models and another for G-code. The file browser stays inside those folders. Use **New folder**, **Copy to**, and **Move to** to organize files. Double-click a G-code file to queue it for the selected printer.

The app binds to `127.0.0.1` and opens at `http://127.0.0.1:8765`. It checks GitHub Releases at startup. Use **Check now** for a manual check; **Install update** becomes available when a newer release exists and PrinterFleet was installed with `install.ps1`.

## Current scope

- First-run setup and adding/removing multiple OctoPrint printers.
- A dashboard for every printer with idle, offline, and printing states, current G-code file, and remaining print percentage; printer cards also show nozzle and bed temperatures and print controls.
- Separate, user-configured Windows folders for STL models and G-code, browsed inside PrinterFleet.
- File management for creating folders, copying or moving supported files, and searching recursively within each configured folder.
- Double-click a G-code file in the browser to add it to the queue for the selected printer. STL models must be sliced in an external slicer first.
- Persistent print queue, with a separate confirmation before a queued G-code file is uploaded and started.
- Startup and manual GitHub Release checks, with a separate update action.
- Pause, resume, and print history are planned.
## Network and security

The OctoPrint API must be reachable from the Windows workstation. If OctoPrint listens only on loopback on its host, configure a secure, narrowly scoped reverse-proxy or other access path that preserves the `X-Api-Key` header. Avoid exposing OctoPrint or PrinterFleet to the public internet.

PrinterFleet keeps API keys in the local backend and encrypts them with the current user's Windows DPAPI key. The local browser UI never receives stored keys. Source files and release archives contain no printer addresses or credentials.

## Releases

Pushing a version tag such as `v0.2.0` starts the GitHub Actions release workflow. PrinterFleet checks the latest published release and downloads only a versioned source archive from this repository. Updates replace app files under the install folder; printer settings stay in the separate local data folder.
