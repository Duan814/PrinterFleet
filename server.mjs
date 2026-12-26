import { spawn } from "node:child_process";
import { copyFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createOctoPrintAdapter } from "./src/adapters/octoprint.mjs";
import { copyMoveFile, createFolder, getFolderSettings, getManagedFileInfo, listFolder, readManagedFileAtRoot, saveFolderSettings } from "./src/file-browser-store.mjs";
import { addLibraryFile, getLibraryFile, listLibrary, listQueue, removeLibraryFile, saveQueue } from "./src/library-store.mjs";
import { loadPrinters, savePrinters } from "./src/settings-store.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const host = "127.0.0.1";
const port = Number(process.env.PORT || 8765);
const packageInfo = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const appVersion = packageInfo.version;
const githubReleaseUrl = "https://api.github.com/repos/Duan814/PrinterFleet/releases/latest";
let printers = [];
let settingsWarning = "";
let updateInfo = { state: "checking", currentVersion: appVersion, latestVersion: null, checkedAt: null, releaseUrl: null, archiveUrl: null };
let updateCheckPromise = null;

try {
  printers = await loadPrinters();
} catch {
  settingsWarning = "Saved printer credentials could not be opened for this Windows user. The saved settings were left untouched.";
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

function parseVersion(value) {
  const match = String(value || "").replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  return match ? match.slice(1, 4).map(Number) : null;
}

function isNewerVersion(latest, current) {
  const next = parseVersion(latest);
  const installed = parseVersion(current);
  if (!next || !installed) return false;
  for (let index = 0; index < 3; index += 1) {
    if (next[index] !== installed[index]) return next[index] > installed[index];
  }
  return false;
}

async function isInstalled() {
  try {
    const marker = JSON.parse((await readFile(path.join(root, ".printerfleet-installed.json"), "utf8")).replace(/^\uFEFF/, ""));
    return marker.product === "PrinterFleet";
  } catch {
    return false;
  }
}

async function checkForUpdates() {
  if (updateCheckPromise) return updateCheckPromise;
  updateCheckPromise = (async () => {
    updateInfo = { state: "checking", currentVersion: appVersion, latestVersion: null, checkedAt: new Date().toISOString(), releaseUrl: null, archiveUrl: null };
    try {
      const response = await fetch(githubReleaseUrl, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "PrinterFleet" },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 404) {
        updateInfo = { ...updateInfo, state: "no-releases", checkedAt: new Date().toISOString() };
      } else if (!response.ok) {
        throw new Error("Release check failed.");
      } else {
        const release = await response.json();
        const latestVersion = String(release.tag_name || "").replace(/^v/i, "");
        const archiveUrl = release.zipball_url;
        if (!parseVersion(latestVersion) || !archiveUrl?.startsWith("https://api.github.com/repos/Duan814/PrinterFleet/zipball/")) {
          throw new Error("Release metadata was not recognized.");
        }
        updateInfo = {
          state: isNewerVersion(latestVersion, appVersion) ? "available" : "up-to-date",
          currentVersion: appVersion,
          latestVersion,
          checkedAt: new Date().toISOString(),
          releaseUrl: release.html_url,
          archiveUrl,
          releaseName: release.name || release.tag_name,
        };
      }
    } catch {
      updateInfo = { state: "error", currentVersion: appVersion, latestVersion: null, checkedAt: new Date().toISOString(), releaseUrl: null, archiveUrl: null };
    } finally {
      updateCheckPromise = null;
    }
    return { ...updateInfo, installed: await isInstalled() };
  })();
  return updateCheckPromise;
}

function adapterFor(printer) {
  if (printer.adapter !== "octoprint") throw new Error("This printer type is not supported yet.");
  return createOctoPrintAdapter(printer);
}

async function readJson(request, limit = 20000) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > limit) throw new Error("Request is too large.");
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    throw new Error("Request data was not valid JSON.");
  }
}

function trustedLocalRequest(request) {
  return request.headers.host === `${host}:${port}`;
}

function validPrinterInput(body) {
  const name = String(body.name || "").trim();
  const baseUrl = String(body.baseUrl || "").trim().replace(/\/+$/, "");
  const apiKey = String(body.apiKey || "").trim();
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("Enter a valid OctoPrint URL.");
  }
  if (!name || name.length > 80) throw new Error("Enter a printer name up to 80 characters.");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Use an http or https URL without embedded credentials or extra parameters.");
  }
  if (apiKey.length < 16 || apiKey.length > 256) throw new Error("Enter a valid OctoPrint application API key.");
  return { name, baseUrl, apiKey };
}

async function addPrinter(body) {
  if (settingsWarning) throw new Error(settingsWarning);
  const input = validPrinterInput(body);
  if (printers.some((printer) => printer.baseUrl.toLowerCase() === input.baseUrl.toLowerCase())) {
    throw new Error("That OctoPrint URL is already in PrinterFleet.");
  }

  const candidate = { id: randomUUID(), name: input.name, adapter: "octoprint", baseUrl: input.baseUrl, apiKey: input.apiKey, addedAt: new Date().toISOString() };
  try {
    await adapterFor(candidate).probe();
  } catch (error) {
    if (error.status === 401 || error.status === 403) throw new Error("OctoPrint rejected the key. Check the URL and application API key.");
    throw new Error("PrinterFleet could not reach the OctoPrint API at that URL.");
  }

  const nextPrinters = [...printers, candidate];
  await savePrinters(nextPrinters);
  printers = nextPrinters;
  return { id: candidate.id, name: candidate.name, adapter: candidate.adapter };
}

async function getPrinterStatuses() {
  const results = await Promise.all(printers.map(async (printer) => {
    try {
      const snapshot = await adapterFor(printer).getStatus();
      return { ...snapshot.printer, addedAt: printer.addedAt };
    } catch (error) {
      return {
        id: printer.id,
        name: printer.name,
        adapter: printer.adapter,
        profile: "OctoPrint printer",
        state: error.status === 401 || error.status === 403 ? "Authentication failed" : "Unavailable",
        error: error.name === "TimeoutError" || error.name === "AbortError" ? "Printer did not respond in time." : "Could not reach the printer. Check its network path and API access.",
        flags: [],
        temperatures: { nozzle: null, bed: null },
        job: { file: null, completion: null, elapsedSeconds: null, remainingSeconds: null },
        addedAt: printer.addedAt,
      };
    }
  }));
  return results;
}

async function addQueueItem(body) {
  const printer = printers.find((item) => item.id === String(body.printerId || ""));
  let fileId = null;
  let fileName;
  let rootPath = null;
  let relativePath = null;
  if (body.kind === "gcode" && typeof body.relativePath === "string") {
    const file = await getManagedFileInfo("gcode", body.relativePath);
    if (file.size > 512 * 1024 * 1024) throw new Error("Print files must be 512 MB or smaller.");
    fileName = file.name;
    rootPath = file.rootPath;
    relativePath = file.relativePath;
  } else {
    const file = await getLibraryFile(String(body.fileId || ""));
    if (!file) throw new Error("Choose a file that is still in the library.");
    if (![".gcode", ".gco", ".gc"].includes(file.extension)) throw new Error("Only G-code files can be added as print jobs. STL files need to be sliced first.");
    fileId = file.id;
    fileName = file.name;
  }
  if (!printer) throw new Error("Choose a configured printer for this job.");
  const queue = await listQueue();
  const item = { id: randomUUID(), fileId, rootPath, relativePath, fileName, printerId: printer.id, printerName: printer.name, state: "queued", addedAt: new Date().toISOString(), startedAt: null, error: null };
  queue.push(item);
  await saveQueue(queue);
  return item;
}

async function startQueueItem(id) {
  const queue = await listQueue();
  const item = queue.find((entry) => entry.id === id);
  if (!item) throw new Error("Print job was not found.");
  const printer = printers.find((entry) => entry.id === item.printerId);
  if (!printer) throw new Error("The selected printer is no longer configured.");
  const file = item.rootPath && item.relativePath
    ? await readManagedFileAtRoot(item.rootPath, item.relativePath, "gcode")
    : await getLibraryFile(item.fileId);
  if (!file || ![".gcode", ".gco", ".gc"].includes(file.extension)) throw new Error("The G-code file is no longer available in the library.");
  const snapshot = await adapterFor(printer).getStatus();
  const flags = snapshot.printer.flags || [];
  if (flags.includes("printing") || flags.includes("paused")) throw new Error(`${printer.name} already has an active print. Wait for it to finish before starting another job.`);
  if (!flags.includes("operational")) throw new Error(`${printer.name} is not operational and ready to print.`);
  try {
    await adapterFor(printer).uploadAndPrint(file.name, file.bytes, "application/octet-stream");
  } catch (error) {
    if (error.status === 409) throw new Error(`${printer.name} refused the job because it is busy or not ready.`);
    if (error.status === 401 || error.status === 403) throw new Error(`${printer.name} rejected the API key while starting the print.`);
    throw new Error(error.message || "OctoPrint could not start the job.");
  }
  const updated = { ...item, state: "started", startedAt: new Date().toISOString(), error: null };
  await saveQueue(queue.map((entry) => entry.id === id ? updated : entry));
  return updated;
}

async function cancelPrinterJob(printerId) {
  const printer = printers.find((entry) => entry.id === printerId);
  if (!printer) throw new Error("Printer was not found.");
  const adapter = adapterFor(printer);
  const snapshot = await adapter.getStatus();
  const flags = snapshot.printer.flags || [];
  if (!flags.includes("printing") && !flags.includes("paused")) {
    const error = new Error(`${printer.name} does not have an active print to cancel.`);
    error.status = 409;
    throw error;
  }
  try {
    await adapter.cancelPrint();
  } catch (error) {
    if (error.status === 409) throw new Error(`${printer.name} no longer has an active print to cancel.`);
    if (error.status === 401 || error.status === 403) throw new Error(`${printer.name} rejected the API key while cancelling the print.`);
    throw new Error(error.message || "OctoPrint could not cancel the print.");
  }
  let finalSnapshot = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    finalSnapshot = await adapter.getStatus();
    const finalFlags = finalSnapshot.printer.flags || [];
    if (!finalFlags.includes("printing") && !finalFlags.includes("paused")) break;
  }
  const finalFlags = finalSnapshot?.printer.flags || [];
  if (finalFlags.includes("printing") || finalFlags.includes("paused")) {
    const error = new Error(`${printer.name} accepted the cancel request, but OctoPrint still reports the print as ${finalSnapshot.printer.state}. The queue item remains active until the printer confirms it has stopped.`);
    error.status = 409;
    throw error;
  }
  const queue = await listQueue();
  const activeFile = snapshot.printer.job.file;
  const activeQueueItem = [...queue].reverse().find((item) => item.printerId === printerId && item.state === "started" && item.fileName === activeFile);
  if (activeQueueItem) {
    await saveQueue(queue.map((item) => item.id === activeQueueItem.id
      ? { ...item, state: "cancelled", error: null }
      : item));
  }
  return { cancelled: true, printerName: printer.name, fileName: activeFile || null };
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
]);

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${host}:${port}`);
  try {
    if (["POST", "DELETE"].includes(request.method) && !trustedLocalRequest(request)) {
      return sendJson(response, 403, { error: "This local action is not allowed from that origin." });
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      return sendJson(response, 200, { running: true, version: appVersion, pid: process.pid });
    }
    if (request.method === "POST" && ["/api/admin/restart", "/api/admin/shutdown"].includes(url.pathname)) {
      const restart = url.pathname.endsWith("/restart");
      sendJson(response, 202, { stopping: true, restarting: restart });
      setTimeout(() => {
        server.close(() => {
          if (restart) {
            const replacement = spawn(process.execPath, [path.join(root, "server.mjs")], {
              cwd: root,
              detached: true,
              stdio: "ignore",
              windowsHide: true,
            });
            replacement.unref();
          }
          process.exit(0);
        });
      }, 350);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/printers") {
      return sendJson(response, 200, { printers: await getPrinterStatuses(), warning: settingsWarning || null });
    }
    if (request.method === "POST" && url.pathname === "/api/printers") {
      const body = await readJson(request);
      return sendJson(response, 201, { printer: await addPrinter(body) });
    }
    if (request.method === "GET" && url.pathname === "/api/library/folders") {
      return sendJson(response, 200, await getFolderSettings());
    }
    if (request.method === "POST" && url.pathname === "/api/library/folders") {
      const body = await readJson(request);
      return sendJson(response, 200, await saveFolderSettings(body.stlPath, body.gcodePath));
    }
    if (request.method === "GET" && url.pathname === "/api/file-browser") {
      return sendJson(response, 200, await listFolder(url.searchParams.get("kind"), url.searchParams.get("path") || "", url.searchParams.get("search") || ""));
    }
    if (request.method === "POST" && url.pathname === "/api/file-browser/folders") {
      const body = await readJson(request);
      return sendJson(response, 201, await createFolder(body.kind, body.path || "", body.name));
    }
    if (request.method === "POST" && url.pathname === "/api/file-browser/operations") {
      const body = await readJson(request);
      return sendJson(response, 200, await copyMoveFile(body.kind, body.operation, body.sourcePath, body.destinationPath || ""));
    }
    if (request.method === "GET" && url.pathname === "/api/library") {
      return sendJson(response, 200, { files: await listLibrary() });
    }
    if (request.method === "POST" && url.pathname === "/api/library") {
      const length = Number(request.headers["content-length"] || 0);
      if (length > 513 * 1024 * 1024) return sendJson(response, 413, { error: "Files must be 512 MB or smaller." });
      const form = await new Request(`http://${host}:${port}${url.pathname}`, { method: "POST", headers: request.headers, body: Readable.toWeb(request), duplex: "half" }).formData();
      const file = form.get("file");
      if (!(file instanceof File)) return sendJson(response, 400, { error: "Choose an STL or G-code file to add." });
      if (file.size > 512 * 1024 * 1024) return sendJson(response, 413, { error: "Files must be 512 MB or smaller." });
      const saved = await addLibraryFile(file.name, Buffer.from(await file.arrayBuffer()));
      return sendJson(response, 201, { file: saved });
    }
    const libraryDelete = url.pathname.match(/^\/api\/library\/([\w-]+)$/);
    if (request.method === "DELETE" && libraryDelete) {
      const queue = await listQueue();
      if (queue.some((item) => item.fileId === libraryDelete[1])) return sendJson(response, 409, { error: "Remove or finish queued jobs for this file before deleting it." });
      if (!(await removeLibraryFile(libraryDelete[1]))) return sendJson(response, 404, { error: "Library file was not found." });
      return sendJson(response, 200, { removed: true });
    }
    if (request.method === "GET" && url.pathname === "/api/queue") {
      return sendJson(response, 200, { jobs: await listQueue(), printers: printers.map(({ id, name }) => ({ id, name })) });
    }
    if (request.method === "POST" && url.pathname === "/api/queue") {
      return sendJson(response, 201, { job: await addQueueItem(await readJson(request)) });
    }
    const queueMatch = url.pathname.match(/^\/api\/queue\/([\w-]+)(?:\/(start))?$/);
    if (request.method === "POST" && queueMatch?.[2] === "start") {
      return sendJson(response, 200, { job: await startQueueItem(queueMatch[1]) });
    }
    const cancelMatch = url.pathname.match(/^\/api\/printers\/([\w-]+)\/job\/cancel$/);
    if (request.method === "POST" && cancelMatch) {
      try {
        return sendJson(response, 200, await cancelPrinterJob(cancelMatch[1]));
      } catch (error) {
        return sendJson(response, error.status || 500, { error: error.message || "OctoPrint could not cancel the print." });
      }
    }
    if (request.method === "DELETE" && queueMatch && !queueMatch[2]) {
      const queue = await listQueue();
      if (!queue.some((item) => item.id === queueMatch[1])) return sendJson(response, 404, { error: "Queue item was not found." });
      await saveQueue(queue.filter((item) => item.id !== queueMatch[1]));
      return sendJson(response, 200, { removed: true });
    }
    const deleteMatch = url.pathname.match(/^\/api\/printers\/([\w-]+)$/);
    if (request.method === "DELETE" && deleteMatch) {
      if (settingsWarning) return sendJson(response, 500, { error: settingsWarning });
      const nextPrinters = printers.filter((printer) => printer.id !== deleteMatch[1]);
      if (nextPrinters.length === printers.length) return sendJson(response, 404, { error: "Printer was not found." });
      await savePrinters(nextPrinters);
      printers = nextPrinters;
      return sendJson(response, 200, { removed: true });
    }
    if (request.method === "GET" && url.pathname === "/api/updates") {
      return sendJson(response, 200, { ...updateInfo, installed: await isInstalled() });
    }
    if (request.method === "POST" && url.pathname === "/api/updates/check") {
      return sendJson(response, 200, await checkForUpdates());
    }
    if (request.method === "POST" && url.pathname === "/api/updates/apply") {
      if (updateInfo.state !== "available" || !updateInfo.archiveUrl) return sendJson(response, 409, { error: "Check for an available release before updating." });
      if (!(await isInstalled())) return sendJson(response, 409, { error: "Install PrinterFleet with install.ps1 before using in-app updates." });
      if (process.platform !== "win32") return sendJson(response, 501, { error: "The Windows updater is only available on Windows." });

      const updaterPath = path.join(os.tmpdir(), `printerfleet-updater-${randomUUID()}.ps1`);
      await copyFile(path.join(root, "apply-update.ps1"), updaterPath);
      const child = spawn("powershell.exe", [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", updaterPath,
        "-ArchiveUrl", updateInfo.archiveUrl,
        "-InstallPath", root,
        "-ParentPid", String(process.pid),
      ], { detached: true, stdio: "ignore", windowsHide: true });
      child.unref();
      sendJson(response, 202, { applying: true, message: "PrinterFleet is restarting to apply the update." });
      setTimeout(() => server.close(() => process.exit(0)), 500);
      return;
    }

    if (request.method !== "GET" || !assets.has(url.pathname)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return response.end("Not found");
    }

    const [file, contentType] = assets.get(url.pathname);
    const content = await readFile(path.join(publicDir, file));
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    response.end(content);
  } catch (error) {
    const clientError = error instanceof SyntaxError || error.message?.startsWith("Enter ") || error.message?.startsWith("Choose ") || error.message?.startsWith("Use ") || error.message?.startsWith("That ") || error.message?.startsWith("Only ") || error.message?.startsWith("A file ") || error.message?.startsWith("Set up ") || error.message?.startsWith("PrinterFleet could not ") || error.message?.startsWith("OctoPrint rejected ");
    return sendJson(response, clientError ? 400 : 500, { error: error.message || "PrinterFleet could not complete that request." });
  }
});

server.listen(port, host, () => {
  console.log(`PrinterFleet is running at http://${host}:${port}`);
  void checkForUpdates();
});
