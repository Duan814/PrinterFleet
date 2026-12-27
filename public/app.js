const byId = (id) => document.getElementById(id);
const printerDialog = byId("printer-dialog");
let printerCount = 0;
let configuredPrinters = [];
let folderSettings = null;
let browserKind = "stl";
let browserPath = "";
let browserSearchTimer = null;

const formatDuration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function setAppMessage(text, isError = false) {
  const message = byId("app-message");
  message.hidden = !text;
  message.textContent = text || "";
  message.classList.toggle("error", isError);
}

function metricCard(title, reading, scale, meterClass = "") {
  const card = node("article", "metric");
  card.append(node("div", "metric-label", title));
  const line = node("div", "temp-line");
  line.append(node("strong", "", reading?.actual == null ? "—" : Number(reading.actual).toFixed(1)));
  line.append(node("span", "", "°C"));
  const target = node("span", "target", "");
  target.append("Target ");
  target.append(node("b", "", reading?.target == null ? "—" : String(Math.round(reading.target))));
  target.append("°");
  line.append(target);
  card.append(line);
  const meter = node("div", `meter ${meterClass}`);
  const fill = node("span");
  fill.style.width = `${Math.min(100, Math.max(0, (reading?.actual || 0) / scale * 100))}%`;
  meter.append(fill);
  card.append(meter);
  return card;
}

function createPrinterCard(printer) {
  const card = node("section", "printer-card");
  card.dataset.printerId = printer.id;
  const top = node("div", "card-top");
  const identity = node("div", "printer-identity");
  const glyph = node("div", "printer-glyph");
  glyph.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 3; index += 1) glyph.append(node("span"));
  const labels = node("div");
  labels.append(node("div", "eyebrow", printer.adapter === "octoprint" ? "OCTOPRINT PRINTER" : "PRINTER"));
  labels.append(node("h3", "printer-name", printer.name));
  labels.append(node("p", "printer-address", printer.profile || "Printer profile not reported"));
  identity.append(glyph, labels);
  const pill = node("div", `status-pill ${printer.error ? "offline" : printer.flags?.includes("printing") ? "printing" : ""}`);
  pill.append(node("span"), node("span", "state-text", printer.state || "Unknown"));
  top.append(identity, pill);
  card.append(top);

  const message = node("div", `message${printer.error ? " message-error" : ""}`, printer.error || (printer.flags?.includes("printing") ? "A print job is active. Status refreshes automatically." : "Status refreshes automatically."));
  message.setAttribute("role", "status");
  card.append(message);

  if (!printer.error) {
    const metrics = node("div", "metrics");
    metrics.append(metricCard("NOZZLE", printer.temperatures?.nozzle, 280));
    metrics.append(metricCard("HEATED BED", printer.temperatures?.bed, 120, "bed-meter"));
    card.append(metrics);

    const job = printer.job || {};
    if (job.file || printer.flags?.includes("printing")) {
      const section = node("div", "job-section");
      const heading = node("div", "job-heading");
      const jobName = node("div");
      jobName.append(node("div", "metric-label", "CURRENT JOB"));
      jobName.append(node("strong", "job-name", job.file || "Print in progress"));
      heading.append(jobName, node("strong", "job-percent", job.completion == null ? "—" : `${Math.round(job.completion)}%`));
      const progress = node("div", "progress");
      const progressFill = node("span");
      progressFill.style.width = `${Math.min(100, Math.max(0, job.completion || 0))}%`;
      progress.append(progressFill);
      const times = node("div", "job-times");
      times.append(node("span", "", `Elapsed ${formatDuration(job.elapsedSeconds)}`));
      times.append(node("span", "", `Remaining ${formatDuration(job.remainingSeconds)}`));
      section.append(heading, progress, times);
      const isActive = printer.flags?.includes("printing") || printer.flags?.includes("paused");
      if (isActive) {
        const actions = node("div", "job-actions");
        const cancel = node("button", "cancel-button", "Cancel print");
        cancel.type = "button";
        const feedback = node("span", "queue-feedback");
        cancel.addEventListener("click", async () => {
          if (!window.confirm(`Cancel the active print${job.file ? ` ${job.file}` : ""} on ${printer.name}?`)) return;
          cancel.disabled = true;
          cancel.textContent = "Cancelling...";
          feedback.textContent = "";
          try {
            await apiJson(`/api/printers/${encodeURIComponent(printer.id)}/job/cancel`, { method: "POST" });
            await loadQueue();
            await loadPrinters();
          } catch (error) {
            feedback.textContent = error.message;
            cancel.disabled = false;
            cancel.textContent = "Cancel print";
          }
        });
        actions.append(cancel, feedback);
        section.append(actions);
      }
      card.append(section);
    }
  }

  const footer = node("footer", "card-footer");
  const adapter = node("span");
  adapter.append(node("i", "footer-dot"), `${printer.adapter || "Printer"} adapter`);
  const remove = node("button", "remove-button", "Remove");
  remove.type = "button";
  remove.addEventListener("click", () => removePrinter(printer.id, printer.name));
  footer.append(adapter, remove);
  card.append(footer);
  return card;
}

function renderDashboard(printers, warning = null) {
  const counts = { printing: 0, idle: 0, offline: 0 };
  const cards = printers.map((printer) => {
    const flags = printer.flags || [];
    const status = printer.error || printer.state === "Unavailable" || printer.state === "Authentication failed"
      ? "offline"
      : flags.includes("printing")
        ? "printing"
        : flags.includes("paused")
          ? "paused"
          : "idle";
    if (status === "paused") counts.printing += 1;
    else counts[status] += 1;

    const card = node("article", `dashboard-card dashboard-${status}`);
    const head = node("div", "dashboard-card-head");
    head.append(node("h3", "dashboard-printer-name", printer.name));
    const statusText = status === "printing" ? "Printing" : status === "paused" ? "Paused" : status === "offline" ? "Offline" : "Idle";
    head.append(node("span", `dashboard-status ${status}`, statusText));
    card.append(head);

    if (status === "printing" || status === "paused") {
      const job = printer.job || {};
      card.append(node("div", "dashboard-file", job.file || "Print in progress"));
      const progress = Number.isFinite(job.completion) ? Math.max(0, Math.min(100, job.completion)) : null;
      const details = node("div", "dashboard-progress-label");
      details.append(node("span", "", "Remaining"));
      details.append(node("strong", "", progress == null ? "Unavailable" : `${Math.round(100 - progress)}%`));
      card.append(details);
      const track = node("div", "dashboard-progress");
      const fill = node("span");
      if (progress != null) fill.style.width = `${progress}%`;
      track.append(fill);
      card.append(track);
    } else if (status === "offline") {
      card.append(node("div", "dashboard-file", "Printer is offline or unreachable"));
    } else {
      card.append(node("div", "dashboard-file", "No active print job"));
    }
    return card;
  });

  byId("dashboard-summary").replaceChildren(
    ...[
      ["PRINTING", counts.printing],
      ["IDLE", counts.idle],
      ["OFFLINE", counts.offline],
    ].map(([label, value]) => {
      const item = node("div", "dashboard-count");
      item.append(node("span", "", label), node("strong", "", String(value)));
      return item;
    }),
  );
  const list = byId("dashboard-list");
  if (!cards.length) {
    list.replaceChildren(node("div", "list-empty", warning || "No printers configured yet. Add a printer to see its status here."));
  } else {
    list.replaceChildren(...cards);
  }
}

async function loadPrinters() {
  try {
    const response = await fetch("/api/printers", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Printer list could not be loaded.");
    const list = byId("printer-list");
    list.replaceChildren(...(data.printers || []).map(createPrinterCard));
    renderDashboard(data.printers || [], data.warning);
    printerCount = (data.printers || []).length;
    configuredPrinters = (data.printers || []).map(({ id, name }) => ({ id, name }));
    byId("empty-state").hidden = printerCount > 0;
    byId("last-checked").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    if (data.warning) setAppMessage(data.warning, true);
    else setAppMessage("");
    return printerCount;
  } catch {
    setAppMessage("PrinterFleet could not load its saved printer list.", true);
    byId("dashboard-list").replaceChildren(node("div", "list-empty", "Printer statuses could not be loaded."));
    return printerCount;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isGcode(file) {
  return [".gcode", ".gco", ".gc"].includes(file.extension);
}

async function apiJson(url, options = {}) {
  const response = await fetch(url, options);
  let data;
  try { data = await response.json(); } catch { throw new Error("PrinterFleet returned an unreadable response. Restart the current app server and try again."); }
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function setBrowserMessage(text, isError = false) {
  const message = byId("browser-message");
  message.hidden = !text;
  message.textContent = text || "";
  message.classList.toggle("error", isError);
}

function renderQueueTarget() {
  const select = byId("queue-target");
  if (!select) return;
  const previous = select.value;
  select.replaceChildren();
  for (const printer of configuredPrinters) {
    const option = document.createElement("option");
    option.value = printer.id;
    option.textContent = printer.name;
    select.append(option);
  }
  if (configuredPrinters.some((printer) => printer.id === previous)) select.value = previous;
  select.disabled = configuredPrinters.length === 0;
}

async function loadFileBrowser() {
  if (!folderSettings?.configured) return;
  const kind = browserKind;
  const search = byId("file-search").value.trim();
  const query = new URLSearchParams({ kind, path: browserPath, search });
  try {
    const data = await apiJson(`/api/file-browser?${query}`, { cache: "no-store" });
    const root = kind === "stl" ? folderSettings.stlPath : folderSettings.gcodePath;
    byId("browser-kind-label").textContent = kind === "stl" ? "STL FOLDER" : "G-CODE FOLDER";
    byId("browser-root").textContent = root;
    byId("browser-current").textContent = search ? `Search results across this library: ${search}` : browserPath ? `\\${browserPath.replaceAll("/", "\\")}` : "\\";
    byId("folder-up").disabled = !browserPath || Boolean(search);
    byId("browse-stl").classList.toggle("active", kind === "stl");
    byId("browse-gcode").classList.toggle("active", kind === "gcode");
    byId("browser-hint").textContent = kind === "gcode"
      ? "Double-click a G-code file to add it to the queue."
      : "STL models are stored here; slice them to G-code before printing.";
    const list = byId("file-list");
    if (!data.items.length) {
      list.replaceChildren(node("div", "list-empty", search ? "No matching files found." : "This folder has no supported files yet."));
      return;
    }
    const rows = data.items.map((item) => {
      const row = node("article", `file-row browser-item ${item.type === "folder" ? "folder-row" : ""}`);
      row.tabIndex = 0;
      const icon = node("span", "file-type", item.type === "folder" ? "DIR" : item.extension.slice(1).toUpperCase());
      const info = node("div", "file-info browser-file-info");
      info.append(node("strong", "file-name", item.name));
      const parentPath = item.relativePath.split("/").slice(0, -1).join("\\") || "Library root";
      info.append(node("small", "file-meta", item.type === "folder" ? "Folder" : `${formatBytes(item.size)}${search ? ` · ${parentPath}` : ""}`));
      row.append(icon, info);
      if (item.type === "file") {
        const actions = node("div", "file-actions");
        for (const operation of ["copy", "move"]) {
          const action = node("button", "quiet-button file-action", operation === "copy" ? "Copy to..." : "Move to...");
          action.type = "button";
          action.addEventListener("click", (event) => {
            event.stopPropagation();
            void operateOnFile(operation, item);
          });
          actions.append(action);
        }
        row.append(actions);
      }
      row.addEventListener("dblclick", () => {
        if (item.type === "folder") {
          browserPath = item.relativePath;
          setBrowserMessage("");
          void loadFileBrowser();
        } else if (kind === "gcode") {
          void enqueueBrowserFile(item);
        } else {
          setBrowserMessage("STL models need to be sliced to G-code before they can be queued.");
        }
      });
      return row;
    });
    if (data.truncated) rows.push(node("div", "list-empty", "Showing the first 500 matches. Add more search text to narrow the results."));
    list.replaceChildren(...rows);
  } catch (error) {
    setBrowserMessage(error.message, true);
  }
}

async function loadLibrary() {
  const { stlPath, gcodePath } = byId("folder-form").elements;
  try {
    folderSettings = await apiJson("/api/library/folders", { cache: "no-store" });
    if (folderSettings.configured) {
      stlPath.value = folderSettings.stlPath;
      gcodePath.value = folderSettings.gcodePath;
    }
    const showSetup = !folderSettings.configured;
    byId("folder-setup").hidden = !showSetup;
    byId("file-browser").hidden = showSetup;
    byId("configure-folders").hidden = showSetup;
    byId("configure-folders").textContent = "Folder paths";
    renderQueueTarget();
    if (!showSetup) await loadFileBrowser();
  } catch (error) {
    byId("folder-setup").hidden = true;
    byId("file-browser").hidden = false;
    setBrowserMessage(error.message, true);
  }
}

async function saveFolderPaths(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const button = byId("save-folders");
  const message = byId("folder-form-message");
  button.disabled = true;
  message.hidden = true;
  try {
    folderSettings = await apiJson("/api/library/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stlPath: formData.get("stlPath"), gcodePath: formData.get("gcodePath") }),
    });
    browserPath = "";
    await loadLibrary();
    await loadQueue();
  } catch (error) {
    message.hidden = false;
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function createBrowserFolder() {
  const name = window.prompt("New folder name");
  if (!name) return;
  try {
    await apiJson("/api/file-browser/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: browserKind, path: browserPath, name }),
    });
    setBrowserMessage(`Created folder ${name}.`);
    await loadFileBrowser();
  } catch (error) {
    setBrowserMessage(error.message, true);
  }
}

async function operateOnFile(operation, item) {
  const defaultDestination = item.relativePath.split("/").slice(0, -1).join("/");
  const destinationPath = window.prompt(`Enter a destination folder path relative to the ${browserKind.toUpperCase()} root. Leave blank for the root folder.`, defaultDestination);
  if (destinationPath === null) return;
  try {
    await apiJson("/api/file-browser/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: browserKind, operation, sourcePath: item.relativePath, destinationPath }),
    });
    setBrowserMessage(`${operation === "copy" ? "Copied" : "Moved"} ${item.name}.`);
    await loadFileBrowser();
  } catch (error) {
    setBrowserMessage(error.message, true);
  }
}

async function enqueueBrowserFile(item) {
  const printerId = byId("queue-target").value;
  if (!printerId) return setBrowserMessage("Add a printer before queueing G-code.", true);
  try {
    await apiJson("/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "gcode", relativePath: item.relativePath, printerId }),
    });
    setBrowserMessage(`Added ${item.name} to the queue for ${byId("queue-target").selectedOptions[0].textContent}.`);
    await loadQueue();
  } catch (error) {
    setBrowserMessage(error.message, true);
  }
}
async function loadQueue() {
  const list = byId("queue-list");
  try {
    const { jobs } = await apiJson("/api/queue", { cache: "no-store" });
    if (!jobs.length) { list.replaceChildren(node("div", "list-empty", "No print jobs queued. Add a G-code file from the library.")); return; }
    list.replaceChildren(...jobs.map((job) => {
      const row = node("article", "queue-row");
      const info = node("div", "file-info");
      info.append(node("strong", "file-name", job.fileName), node("small", "file-meta", `${job.printerName} · Added ${new Date(job.addedAt).toLocaleString()}`));
      const stateLabel = job.state === "started" ? "Sent to OctoPrint" : job.state === "cancelled" ? "Cancelled" : "Queued";
      const state = node("span", `queue-state ${job.state === "started" ? "sent" : job.state === "cancelled" ? "cancelled" : ""}`, stateLabel);
      row.append(info, state);
      if (job.state !== "started") {
        const start = node("button", "primary-button", "Start print"); start.type = "button";
        const feedback = node("span", "queue-feedback");
        start.addEventListener("click", async () => {
          if (!window.confirm(`Upload ${job.fileName} to ${job.printerName} and start printing now?`)) return;
          start.disabled = true; start.textContent = "Sending…";
          feedback.textContent = "";
          try { await apiJson(`/api/queue/${encodeURIComponent(job.id)}/start`, { method: "POST" }); await loadQueue(); await loadPrinters(); }
          catch (error) { feedback.textContent = error.message; start.disabled = false; start.textContent = "Start print"; }
        });
        row.append(start, feedback);
      }
      const remove = node("button", "remove-button", "Remove"); remove.type = "button";
      remove.addEventListener("click", async () => { await apiJson(`/api/queue/${encodeURIComponent(job.id)}`, { method: "DELETE" }); await loadQueue(); });
      row.append(remove);
      return row;
    }));
  } catch (error) { list.replaceChildren(node("div", "list-empty", error.message)); }
}

function showSetup() {
  byId("dialog-title").textContent = printerCount === 0 ? "Set up your first printer" : "Add a printer";
  byId("form-message").hidden = true;
  byId("form-message").textContent = "";
  if (!printerDialog.open) printerDialog.showModal();
  byId("printer-form").elements.namedItem("name").focus();
}

async function savePrinter(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const button = byId("save-printer");
  const message = byId("form-message");
  button.disabled = true;
  button.textContent = "Testing connection…";
  message.hidden = true;
  try {
    const response = await fetch("/api/printers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: formData.get("name"),
        adapter: formData.get("adapter"),
        baseUrl: formData.get("baseUrl"),
        apiKey: formData.get("apiKey"),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Printer could not be added.");
    form.reset();
    printerDialog.close();
    await loadPrinters();
    await loadLibrary();
  } catch (error) {
    message.hidden = false;
    message.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Test and add printer";
  }
}

async function removePrinter(id, name) {
  if (!window.confirm(`Remove ${name} from PrinterFleet? This does not change the printer or stop a print.`)) return;
  const response = await fetch(`/api/printers/${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await response.json();
  if (!response.ok) return setAppMessage(data.error || "Printer could not be removed.", true);
  await loadPrinters();
  await loadLibrary();
}

function renderUpdates(info) {
  const message = byId("update-message");
  const applyButton = byId("apply-update");
  const releaseLink = byId("release-link");
  releaseLink.hidden = !info.releaseUrl;
  if (info.releaseUrl) releaseLink.href = info.releaseUrl;
  switch (info.state) {
    case "checking":
      message.textContent = "Checking GitHub Releases…";
      applyButton.disabled = true;
      break;
    case "no-releases":
      message.textContent = `Version ${info.currentVersion} · no published release yet.`;
      applyButton.disabled = true;
      break;
    case "available":
      message.textContent = info.installed
        ? `Version ${info.latestVersion} is available.`
        : `Version ${info.latestVersion} is available. Install PrinterFleet to enable one-click updates.`;
      applyButton.disabled = !info.installed;
      break;
    case "up-to-date":
      message.textContent = `You're up to date · version ${info.currentVersion}.`;
      applyButton.disabled = true;
      break;
    default:
      message.textContent = "Could not check GitHub right now. Try again when online.";
      applyButton.disabled = true;
  }
}

async function checkUpdates() {
  const button = byId("check-updates");
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Checking...";
  byId("update-message").textContent = "Checking GitHub Releases…";
  try {
    const response = await fetch("/api/updates/check", { method: "POST", cache: "no-store" });
    if (!response.ok) throw new Error(`GitHub release check failed (HTTP ${response.status}).`);
    const info = await response.json();
    renderUpdates(info);
  } catch (error) {
    renderUpdates({ state: "error" });
    byId("update-message").textContent = error.message || "Could not check GitHub right now. Try again when online.";
  } finally {
    button.textContent = originalText;
    button.disabled = false;
  }
}

async function loadUpdates() {
  try {
    const response = await fetch("/api/updates", { cache: "no-store" });
    const info = await response.json();
    renderUpdates(info);
    if (info.state === "checking") {
      window.setTimeout(loadUpdates, 1200);
    }
  } catch {
    renderUpdates({ state: "error" });
  }
}

async function applyUpdate() {
  if (!window.confirm("Install the latest PrinterFleet release and restart the app now?")) return;
  const button = byId("apply-update");
  button.disabled = true;
  byId("update-message").textContent = "Starting the updater. PrinterFleet will restart when the update is applied…";
  try {
    const response = await fetch("/api/updates/apply", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Update could not be started.");
    byId("update-message").textContent = data.message;
  } catch (error) {
    byId("update-message").textContent = error.message;
    button.disabled = false;
  }
}

byId("add-printer").addEventListener("click", showSetup);
byId("first-printer").addEventListener("click", showSetup);
byId("close-dialog").addEventListener("click", () => printerDialog.close());
byId("cancel-dialog").addEventListener("click", () => printerDialog.close());
byId("printer-form").addEventListener("submit", savePrinter);
byId("check-updates").addEventListener("click", checkUpdates);
byId("apply-update").addEventListener("click", applyUpdate);
byId("folder-form").addEventListener("submit", saveFolderPaths);
byId("configure-folders").addEventListener("click", () => {
  const opening = byId("folder-setup").hidden;
  byId("folder-setup").hidden = !opening;
  byId("file-browser").hidden = opening;
  byId("configure-folders").textContent = opening ? "Back to files" : "Folder paths";
});
byId("browse-stl").addEventListener("click", () => { browserKind = "stl"; browserPath = ""; void loadFileBrowser(); });
byId("browse-gcode").addEventListener("click", () => { browserKind = "gcode"; browserPath = ""; void loadFileBrowser(); });
byId("file-search").addEventListener("input", () => {
  window.clearTimeout(browserSearchTimer);
  browserSearchTimer = window.setTimeout(() => void loadFileBrowser(), 220);
});
byId("folder-up").addEventListener("click", () => {
  browserPath = browserPath.split("/").slice(0, -1).join("/");
  void loadFileBrowser();
});
byId("create-folder").addEventListener("click", createBrowserFolder);

async function restartLocalServer() {
  if (!window.confirm("Restart the PrinterFleet server now? The app will reconnect automatically.")) return;
  const button = byId("restart-server");
  const message = byId("admin-message");
  button.disabled = true;
  message.hidden = false;
  message.classList.remove("error");
  message.textContent = "Restarting PrinterFleet and waiting for it to come back online...";
  try {
    const before = await apiJson("/api/health", { cache: "no-store" });
    await apiJson("/api/admin/restart", { method: "POST" });
    for (let attempt = 0; attempt < 45; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      try {
        const after = await apiJson("/api/health", { cache: "no-store" });
        if (after.pid !== before.pid) {
          window.location.reload();
          return;
        }
      } catch {
        // The original process is expected to be offline during the restart.
      }
    }
    throw new Error("PrinterFleet did not come back online. Start it again from the Windows Start menu.");
  } catch (error) {
    message.classList.add("error");
    message.textContent = error.message;
    button.disabled = false;
  }
}

async function shutdownLocalServer() {
  if (!window.confirm("Shut down the PrinterFleet server? The app will stop working until you start it again from the Windows Start menu.")) return;
  const message = byId("admin-message");
  message.hidden = false;
  message.classList.remove("error");
  message.textContent = "Shutting down PrinterFleet... Start it again from the Windows Start menu when you need it.";
  byId("restart-server").disabled = true;
  byId("shutdown-server").disabled = true;
  try {
    await apiJson("/api/admin/shutdown", { method: "POST" });
  } catch {
    // The server closing the request is expected after accepting shutdown.
  }
}

byId("restart-server").addEventListener("click", () => void restartLocalServer());
byId("shutdown-server").addEventListener("click", () => void shutdownLocalServer());

document.querySelectorAll(".rail a.nav").forEach((link) => {
  link.addEventListener("click", (event) => {
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    document.querySelectorAll(".page-view").forEach((page) => {
      page.hidden = page !== target;
      page.classList.toggle("active", page === target);
    });
    const titles = { dashboard: "Dashboard", printers: "Printer overview", library: "File library", queue: "Print queue", admin: "Admin" };
    byId("page-title").textContent = titles[target.id] || "PrinterFleet";
    history.replaceState(null, "", link.hash);
    document.querySelectorAll(".rail a.nav").forEach((item) => item.classList.toggle("active", item === link));
    if (target.id === "library") void loadLibrary();
    if (target.id === "queue") void loadQueue();
    if (target.id === "printers") void loadPrinters();
    if (target.id === "dashboard") void loadPrinters();
  });
});

const initialRoute = document.querySelector(`.rail a.nav[href="${window.location.hash}"]`);
if (initialRoute) initialRoute.click();

loadPrinters().then((count) => {
  void loadLibrary();
  void loadQueue();
  if (count === 0) showSetup();
});
loadUpdates();
window.setInterval(loadPrinters, 5000);
