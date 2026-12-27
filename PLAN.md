# PrinterFleet Work Plan

## Goal

Build a local-first app for monitoring and controlling multiple 3D printers through one interface. Start with an OctoPrint-managed printer, then add other printer systems through independent adapters.

## Target platform

- The first release runs from the user's Windows workstation.
- Use a local web UI served by a Windows-hosted process and opened in the user's browser.
- The connector/backend runs on that workstation and communicates with printers over the home network.
- Bind the local web server to `127.0.0.1`; do not expose it to the LAN by default.
- Do not make a Raspberry Pi or cloud service a requirement for the first release.

## First integration

- Start with an existing OctoPrint 1.11.8 instance.
- Run a first-launch setup wizard after Windows installation; collect each printer's display name, OctoPrint URL, and app-specific API key there.
- Support adding further printers after setup, starting with OctoPrint adapters.
- Store printer credentials encrypted with Windows DPAPI for the current Windows user.
- Validate the network path to OctoPrint before changing any printer host configuration.
- Do not expose the OctoPrint API key to the browser UI.

## Installation and updates

- Install under the current user's `%LOCALAPPDATA%\Programs\PrinterFleet` directory without requiring administrator privileges.
- Open the local web UI after installation; show the first-run wizard if no printers have been configured.
- Check the latest GitHub Release on app startup and offer a manual check.
- Apply a newer release through a separate PowerShell updater after the running server exits.
- Updates are available only after a tagged GitHub Release exists; do not pull arbitrary source from the main branch.

## Product principles

- Keep printer-specific communication behind adapters.
- Use a shared capability model so the UI only offers actions supported by a printer.
- Keep credentials server-side and out of browser storage, logs, and source control.
- Make print-start and cancel actions deliberate, with clear target printer and file confirmation.
- Prefer local network operation and do not require a cloud account for core control.

## Phase 1 — Define requirements and network boundary

1. Define Windows installation, startup, configuration, and update expectations.
2. Confirm how the Windows workstation will securely reach the OctoPrint API, given that the current instance binds on loopback on its host.
3. Confirm whether access should be limited to the home network and which Windows user accounts need access.
4. Define the first user journeys: add printer, see status, upload G-code, start, pause, resume, cancel, and inspect history.

**Done when:** Windows packaging, access boundary, and initial user journeys are written down. The Windows-to-OctoPrint API path is verified without exposing its key.

## Phase 2 — Architecture and interface contract

1. Define a normalized printer record: identity, location, adapter type, connection health, and supported capabilities.
2. Define normalized status: operational state, print state, progress, time estimates, temperatures, and active file.
3. Define adapter operations for connect/status/events, file listing/upload, start, pause/resume, cancel, and temperature control where supported.
4. Specify capability discovery and consistent error states for offline, busy, unsupported, and unauthorized printers.
5. Select a small, maintainable web stack and storage approach.

**Done when:** the adapter contract and API/data shapes are documented before UI and vendor-specific behavior become coupled.

## Phase 3 — OctoPrint adapter and read-only MVP

1. Implement a backend OctoPrint connector using REST for snapshots and commands, and WebSocket updates for live status.
2. Add the first OctoPrint printer through the first-run setup wizard and save the secret with Windows DPAPI.
3. Add more OctoPrint printers from the printer list.
4. Build printer cards with connection status, current job, progress, nozzle/bed temperatures, and supported controls.
5. Handle API authentication, timeouts, reconnects, and stale status cleanly.

**Done when:** the app can monitor the first OctoPrint printer reliably without storing secrets in the frontend or repository.

## Phase 4 — File upload and print start

1. List files available on the OctoPrint server and upload G-code.
2. Show file name, size, and available metadata before starting.
3. Require a deliberate start action naming the printer and selected file.
4. Prevent accidental starts when the printer is disconnected, already printing, or not operational.
5. Show clear outcomes if upload or start fails, and update job progress live.

**Done when:** a user can upload a known-good G-code file, review the target, start it intentionally, and monitor the resulting job.

**Implemented in v0.3.0:** PrinterFleet queues G-code against a chosen OctoPrint printer and uploads and starts a job only after a per-job confirmation. STL files require an external slicer.

**v0.3.1:** Corrected the OctoPrint state-flag mapping used by print readiness checks, added visible queue errors, and made workspace navigation scroll to each section.

## Phase 5 — Safe job controls and history

1. Add pause, resume, and cancel with clear confirmation for cancel.
2. Record app-visible job events and outcomes without logging credentials or unnecessary file contents.
3. Make reconnect and app restart behavior recover the current printer/job state from the adapter.
4. Add basic audit history: who initiated an action, which printer/file, when, and whether it succeeded.

**Done when:** controls remain understandable and state stays correct across temporary network or app restarts.

**Implemented in v0.3.2:** PrinterFleet can cancel an active or paused OctoPrint job from the printer card after confirming the printer and file.

**Implemented in v0.4.0:** File library is a separate in-app browser with user-configured STL/G-code roots, folder creation, file copy/move, and double-click G-code queueing. Existing uploaded library files are copied into the selected roots during initial setup.

**v0.4.1:** Added recursive name/path search within the selected file-library root, with matching paths shown in results.

**v0.4.2:** Added Admin controls to restart or shut down the local PrinterFleet server. Cancellation now waits for OctoPrint to confirm a stopped state before marking a queue item cancelled.

**v0.4.3:** Added a Desktop shortcut during installation and updates, and improved spacing for navigation icons.

**v0.4.4:** Added a live dashboard for all configured printers, including idle/offline/printing state, active G-code filename, and remaining print percentage. Added the requested author credit in the bottom-right corner.

**Implemented in v0.4.0:** File library is a separate in-app browser with user-configured STL/G-code roots, folder creation, file copy/move, and double-click G-code queueing. Existing uploaded library files are copied into the selected roots during initial setup.

**v0.4.1:** Added recursive name/path search within the selected file-library root, with matching paths shown in results.

## Phase 6 — Second adapter and multi-printer validation

1. Select the next printer/system only when one is available to test.
2. Implement a separate adapter against that system's supported interface.
3. Map its supported operations into the shared capability model without pretending unsupported controls exist.
4. Validate simultaneous status updates and commands to different printers.

**Done when:** at least two printer systems can be managed from the same UI while preserving their distinct capabilities.

## Phase 7 — Windows install and release updates

1. Install the app into the current user's local Programs folder and create a Start Menu shortcut.
2. Open the first-run wizard automatically after installation.
3. Check the latest GitHub Release on startup and from a manual button.
4. Apply updates only from a validated GitHub Release archive and restart the app after the updater replaces app files.
5. Keep printer configuration outside the app install folder so updates preserve printers and credentials.

**Done when:** a clean Windows install can set up a first printer, add another printer, detect a published release, and apply that release without losing printer configuration.

## Initial acceptance checklist

- The configured printer appears with an accurate online/offline and printer-ready state.
- Job state and temperatures refresh without manual page reloads.
- Credentials are never sent to the browser or committed to Git.
- Upload and start are separate, visible actions; start identifies both printer and file.
- Unsupported features are hidden or clearly marked, not silently emulated.
- Pause/resume/cancel report success or a useful error and reconcile with printer state.
- A failed connector cannot leave the UI displaying stale data as current.

## Open decisions

- Which secure network path should expose the OctoPrint instance to the Windows connector?
- Should access be limited to the LAN, or eventually include authenticated remote access?
- Which printer should be the second adapter when one is available?
- Which slicer or G-code workflow should the first upload flow support?

## Out of scope for the first release

- Slicing models inside the app.
- Sending arbitrary raw G-code from the UI.
- Automatic firmware updates or printer configuration changes.
- Remote internet exposure before an authentication and network-security design is chosen.
