const byId = (id) => document.getElementById(id);
const printerDialog = byId("printer-dialog");
let printerCount = 0;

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

async function loadPrinters() {
  try {
    const response = await fetch("/api/printers", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Printer list could not be loaded.");
    const list = byId("printer-list");
    list.replaceChildren(...(data.printers || []).map(createPrinterCard));
    printerCount = (data.printers || []).length;
    byId("empty-state").hidden = printerCount > 0;
    byId("last-checked").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    if (data.warning) setAppMessage(data.warning, true);
    else setAppMessage("");
    return printerCount;
  } catch {
    setAppMessage("PrinterFleet could not load its saved printer list.", true);
    return printerCount;
  }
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
  button.disabled = true;
  byId("update-message").textContent = "Checking GitHub Releases…";
  try {
    const response = await fetch("/api/updates/check", { method: "POST" });
    const info = await response.json();
    renderUpdates(info);
  } catch {
    renderUpdates({ state: "error" });
  } finally {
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

loadPrinters().then((count) => {
  if (count === 0) showSetup();
});
loadUpdates();
window.setInterval(loadPrinters, 5000);
