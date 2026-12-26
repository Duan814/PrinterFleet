import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getLibraryFile, listLibrary, listQueue, saveQueue } from "./library-store.mjs";

const dataRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "PrinterFleet");
const settingsPath = path.join(dataRoot, "library-folders.json");
const gcodeExtensions = new Set([".gcode", ".gco", ".gc"]);

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function readSettings() {
  try {
    const value = JSON.parse((await readFile(settingsPath, "utf8")).replace(/^\uFEFF/, ""));
    if (typeof value.stlRoot !== "string" || typeof value.gcodeRoot !== "string") throw new Error("invalid");
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("PrinterFleet could not read the saved library folder settings.");
  }
}

export async function getFolderSettings() {
  const settings = await readSettings();
  return settings ? { configured: true, stlPath: settings.stlRoot, gcodePath: settings.gcodeRoot } : { configured: false, stlPath: "", gcodePath: "" };
}

async function canonicalDirectory(value, label) {
  const folder = String(value || "").trim();
  if (!folder || !path.isAbsolute(folder)) throw new Error(`Enter an absolute ${label} folder path.`);
  try {
    await mkdir(folder, { recursive: true });
    const canonical = await realpath(folder);
    if (!(await stat(canonical)).isDirectory()) throw new Error("not a directory");
    return canonical;
  } catch {
    throw new Error(`PrinterFleet could not access the ${label} folder. Check the path and Windows permissions.`);
  }
}

function safeRelative(relative = "") {
  const normalized = String(relative).replaceAll("\\", "/");
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized)) throw new Error("Choose a folder inside the configured library path.");
  const parts = normalized ? normalized.split("/") : [];
  if (parts.some((part) => !part || part === "." || part === ".." || /[<>:\"|?*\u0000-\u001f]/.test(part))) throw new Error("That library path is not valid.");
  return parts;
}

async function resolveInside(root, relative = "", { allowMissing = false } = {}) {
  const parts = safeRelative(relative);
  const candidate = path.resolve(root, ...parts);
  if (!inside(root, candidate)) throw new Error("Choose a path inside the configured library folder.");
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      const details = await lstat(current);
      if (details.isSymbolicLink()) throw new Error("Library operations cannot follow linked folders or files.");
    } catch (error) {
      if (error.code === "ENOENT" && allowMissing) break;
      throw error;
    }
  }
  return candidate;
}

async function configuredRoot(kind) {
  if (!["stl", "gcode"].includes(kind)) throw new Error("Choose STL or G-code library.");
  const settings = await readSettings();
  if (!settings) throw new Error("Set up the STL and G-code folders first.");
  return kind === "stl" ? settings.stlRoot : settings.gcodeRoot;
}

export async function listFolder(kind, relative = "", search = "") {
  const root = await configuredRoot(kind);
  const query = String(search || "").trim().toLocaleLowerCase();
  if (query.length > 120) throw new Error("Search terms must be 120 characters or fewer.");
  if (query) {
    const results = [];
    const maxResults = 500;
    async function visit(folderRelative = "") {
      if (results.length >= maxResults) return;
      const folder = await resolveInside(root, folderRelative);
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (results.length >= maxResults) return;
        const childRelative = path.posix.join(folderRelative.replaceAll("\\", "/"), entry.name);
        const fullPath = path.join(folder, entry.name);
        const details = await lstat(fullPath);
        if (details.isSymbolicLink()) continue;
        if (details.isDirectory()) {
          await visit(childRelative);
        } else {
          const extension = path.extname(entry.name).toLowerCase();
          if (!details.isFile() || !(kind === "stl" ? extension === ".stl" : gcodeExtensions.has(extension))) continue;
          if (entry.name.toLocaleLowerCase().includes(query) || childRelative.toLocaleLowerCase().includes(query)) {
            results.push({ name: entry.name, type: "file", extension, size: details.size, relativePath: childRelative });
          }
        }
      }
    }
    await visit("");
    results.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: "base" }));
    return { kind, relativePath: "", searching: true, truncated: results.length >= maxResults, items: results };
  }
  const folder = await resolveInside(root, relative);
  if (!(await stat(folder)).isDirectory()) throw new Error("That library location is not a folder.");
  const entries = await readdir(folder, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    const fullPath = path.join(folder, entry.name);
    const details = await lstat(fullPath);
    if (details.isSymbolicLink()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (details.isDirectory()) {
      items.push({ name: entry.name, type: "folder", relativePath: path.posix.join(relative.replaceAll("\\", "/"), entry.name) });
    } else if (details.isFile() && (kind === "stl" ? extension === ".stl" : gcodeExtensions.has(extension))) {
      items.push({ name: entry.name, type: "file", extension, size: details.size, relativePath: path.posix.join(relative.replaceAll("\\", "/"), entry.name) });
    }
  }
  items.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.type === "folder" ? -1 : 1);
  return { kind, relativePath: relative.replaceAll("\\", "/"), items };
}

export async function readManagedFile(kind, relative) {
  const root = await configuredRoot(kind);
  return readManagedFileAtRoot(root, relative, kind);
}

export async function getManagedFileInfo(kind, relative) {
  const root = await configuredRoot(kind);
  const filePath = await resolveInside(root, relative);
  const details = await stat(filePath);
  const extension = path.extname(filePath).toLowerCase();
  if (!details.isFile() || (kind === "stl" ? extension !== ".stl" : !gcodeExtensions.has(extension))) throw new Error("That file is not available in the selected library.");
  if (details.size > 512 * 1024 * 1024) throw new Error("Print files must be 512 MB or smaller.");
  return { name: path.basename(filePath), rootPath: root, relativePath: relative.replaceAll("\\", "/"), extension, size: details.size };
}

export async function readManagedFileAtRoot(root, relative, kind = "gcode") {
  const canonicalRoot = path.resolve(root);
  const filePath = await resolveInside(canonicalRoot, relative);
  const details = await stat(filePath);
  const extension = path.extname(filePath).toLowerCase();
  if (!details.isFile() || (kind === "stl" ? extension !== ".stl" : !gcodeExtensions.has(extension))) throw new Error("That file is not available in the selected library.");
  if (details.size > 512 * 1024 * 1024) throw new Error("Print files must be 512 MB or smaller.");
  return { name: path.basename(filePath), rootPath: canonicalRoot, relativePath: relative.replaceAll("\\", "/"), extension, size: details.size, bytes: await readFile(filePath) };
}

export async function createFolder(kind, relative, name) {
  const folderName = String(name || "").trim();
  if (!folderName || folderName.length > 100 || /[<>:"/\\|?*\u0000-\u001f]/.test(folderName) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(folderName)) {
    throw new Error("Enter a valid folder name.");
  }
  const root = await configuredRoot(kind);
  const parent = await resolveInside(root, relative);
  if (!(await stat(parent)).isDirectory()) throw new Error("Choose an existing folder as the destination.");
  const destination = path.join(parent, folderName);
  if (!inside(root, destination)) throw new Error("Choose a folder inside the configured library path.");
  await mkdir(destination);
  return { name: folderName };
}

export async function copyMoveFile(kind, operation, sourceRelative, destinationRelative) {
  if (!["copy", "move"].includes(operation)) throw new Error("Choose copy or move.");
  const root = await configuredRoot(kind);
  const source = await resolveInside(root, sourceRelative);
  const sourceInfo = await stat(source);
  const extension = path.extname(source).toLowerCase();
  if (!sourceInfo.isFile() || (kind === "stl" ? extension !== ".stl" : !gcodeExtensions.has(extension))) throw new Error("Only library files can be copied or moved.");
  const destinationFolder = await resolveInside(root, destinationRelative);
  if (!(await stat(destinationFolder)).isDirectory()) throw new Error("Choose an existing destination folder.");
  const destination = path.join(destinationFolder, path.basename(source));
  if (!inside(root, destination)) throw new Error("Choose a destination inside the configured library path.");
  try {
    await lstat(destination);
    throw new Error("A file with that name already exists in the destination folder.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (operation === "copy") await copyFile(source, destination);
  else {
    try {
      await rename(source, destination);
    } catch (error) {
      if (error.code !== "EXDEV") throw error;
      await copyFile(source, destination);
      const { unlink } = await import("node:fs/promises");
      await unlink(source);
    }
    const queue = await listQueue();
    const movedRelative = path.posix.join(destinationRelative.replaceAll("\\", "/"), path.basename(destination));
    const updated = queue.map((item) => item.rootPath === root && item.relativePath === sourceRelative
      ? { ...item, relativePath: movedRelative }
      : item);
    if (updated.some((item, index) => item !== queue[index])) await saveQueue(updated);
  }
  return { name: path.basename(source), operation };
}

async function uniqueTarget(root, filename) {
  const extension = path.extname(filename);
  const stem = path.basename(filename, extension);
  for (let index = 1; index < 10000; index += 1) {
    const candidateName = index === 1 ? filename : `${stem} (${index})${extension}`;
    const candidate = path.join(root, candidateName);
    try { await lstat(candidate); } catch (error) { if (error.code === "ENOENT") return candidateName; throw error; }
  }
  throw new Error("Could not find an available name for a migrated file.");
}

export async function saveFolderSettings(stlPath, gcodePath) {
  const stlRoot = await canonicalDirectory(stlPath, "STL");
  const gcodeRoot = await canonicalDirectory(gcodePath, "G-code");
  if (inside(stlRoot, gcodeRoot) || inside(gcodeRoot, stlRoot)) throw new Error("Choose separate STL and G-code folders that are not nested inside each other.");
  const wasConfigured = Boolean(await readSettings());
  const queue = await listQueue();
  const nextQueue = [...queue];
  if (!wasConfigured) {
    for (const file of await listLibrary()) {
      const root = file.extension === ".stl" ? stlRoot : gcodeRoot;
      const source = await getLibraryFile(file.id);
      let filename = file.name;
      try {
        await writeFile(path.join(root, filename), source.bytes, { flag: "wx" });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const existing = await readFile(path.join(root, filename));
        if (!existing.equals(source.bytes)) {
          filename = await uniqueTarget(root, file.name);
          await writeFile(path.join(root, filename), source.bytes, { flag: "wx" });
        }
      }
      if (file.extension !== ".stl") {
        for (let index = 0; index < nextQueue.length; index += 1) {
          if (nextQueue[index].fileId === file.id) nextQueue[index] = { ...nextQueue[index], rootPath: root, relativePath: filename };
        }
      }
    }
  }
  if (nextQueue.some((item, index) => item !== queue[index])) await saveQueue(nextQueue);
  await mkdir(dataRoot, { recursive: true });
  const temporaryPath = `${settingsPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify({ stlRoot, gcodeRoot }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, settingsPath);
  return { configured: true, stlPath: stlRoot, gcodePath: gcodeRoot };
}
