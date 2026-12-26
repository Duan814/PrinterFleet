const byId = (id) => document.getElementById(id);
const formatDuration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};

function showConnectionProblem(title, detail) {
  const pill = byId("status-pill");
  pill.className = "status-pill offline";
  byId("state-text").textContent = title;
  byId("message").textContent = detail;
  byId("metrics").hidden = true;
  byId("job-section").hidden = true;
}

async function refreshStatus() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const data = await response.json();
    byId("last-checked").textContent = `Checked ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`;

    if (!data.configured) {
      return showConnectionProblem("Setup needed", "Start PrinterFleet from run.ps1 and enter an OctoPrint API key to begin monitoring.");
    }
    if (data.error) return showConnectionProblem(data.error, data.message);

    const printer = data.printer;
    byId("printer-name").textContent = printer.name || "Printer 1";
    document.querySelector(".printer-address").textContent = printer.profile || "OctoPrint printer";
    const printing = printer.flags.includes("printing") || printer.flags.includes("pausing");
    const pill = byId("status-pill");
    pill.className = `status-pill ${printing ? "printing" : ""}`;
    byId("state-text").textContent = printer.state;
    byId("adapter-name").textContent = `${printer.adapter} adapter`;
    byId("message").textContent = printing ? "A print job is active. Live status refreshes automatically." : "Printer is connected. Live status refreshes automatically.";
    byId("metrics").hidden = false;

    const nozzle = printer.temperatures.nozzle;
    const bed = printer.temperatures.bed;
    byId("nozzle-current").textContent = nozzle?.actual == null ? "—" : Number(nozzle.actual).toFixed(1);
    byId("nozzle-target").textContent = nozzle?.target == null ? "—" : Math.round(nozzle.target);
    byId("bed-current").textContent = bed?.actual == null ? "—" : Number(bed.actual).toFixed(1);
    byId("bed-target").textContent = bed?.target == null ? "—" : Math.round(bed.target);
    byId("nozzle-meter").style.width = `${Math.min(100, Math.max(0, (nozzle?.actual || 0) / 280 * 100))}%`;
    byId("bed-meter").style.width = `${Math.min(100, Math.max(0, (bed?.actual || 0) / 120 * 100))}%`;

    const job = printer.job;
    byId("job-section").hidden = !job.file && !printing;
    byId("job-name").textContent = job.file || "No active print";
    byId("job-percent").textContent = job.completion == null ? "—" : `${Math.round(job.completion)}%`;
    byId("job-progress").style.width = `${Math.min(100, Math.max(0, job.completion || 0))}%`;
    byId("elapsed-time").textContent = `Elapsed ${formatDuration(job.elapsedSeconds)}`;
    byId("remaining-time").textContent = `Remaining ${formatDuration(job.remainingSeconds)}`;
    byId("updated-at").textContent = `Updated ${new Date(data.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`;
  } catch {
    byId("last-checked").textContent = "Connection error";
    showConnectionProblem("App error", "PrinterFleet could not load its local status endpoint.");
  }
}

byId("refresh-button").addEventListener("click", refreshStatus);
refreshStatus();
setInterval(refreshStatus, 5000);
