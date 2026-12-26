import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const dataRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "PrinterFleet");
const libraryRoot = path.join(dataRoot, "library");
const indexPath = path.join(dataRoot, "library.json");
const queuePath = path.join(dataRoot, "queue.json");
const allowed = new Set([".stl", ".gcode", ".gco", ".gc"]);

async function readList(file) {
  try {
    const value = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    return Array.isArray(value) ? value : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error("PrinterFleet could not read its print library data.");
  }
}

async function writeList(file, list) {
  await mkdir(dataRoot, { recursive: true });
  const temporaryPath = `${file}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(list, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, file);
}

export async function listLibrary() {
  const entries = await readList(indexPath);
  return Promise.all(entries.map(async (entry) => {
    try {
      const details = await stat(path.join(libraryRoot, entry.storedName));
      return { ...entry, size: details.size };
    } catch {
      return null;
    }
  })).then((items) => items.filter(Boolean).sort((a, b) => b.addedAt.localeCompare(a.addedAt)));
}

export async function addLibraryFile(name, bytes) {
  const safeName = path.basename(String(name || "").replaceAll("\\", "/")).trim();
  const extension = path.extname(safeName).toLowerCase();
  if (!safeName || safeName.length > 180 || !allowed.has(extension)) throw new Error("Choose an STL or G-code file (.stl, .gcode, .gco, or .gc).");
  if (!bytes?.length) throw new Error("The selected file is empty.");
  if (bytes.length > 512 * 1024 * 1024) throw new Error("Files must be 512 MB or smaller.");
  await mkdir(libraryRoot, { recursive: true });
  const id = randomUUID();
  const storedName = `${id}${extension}`;
  await writeFile(path.join(libraryRoot, storedName), bytes, { flag: "wx" });
  const entries = await readList(indexPath);
  const entry = { id, name: safeName, extension, storedName, addedAt: new Date().toISOString() };
  entries.push(entry);
  await writeList(indexPath, entries);
  return { ...entry, size: bytes.length };
}

export async function getLibraryFile(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  const entries = await readList(indexPath);
  const entry = entries.find((item) => item.id === id);
  if (!entry) return null;
  return { ...entry, bytes: await readFile(path.join(libraryRoot, entry.storedName)) };
}

export async function removeLibraryFile(id) {
  const entries = await readList(indexPath);
  const entry = entries.find((item) => item.id === id);
  if (!entry) return false;
  await unlink(path.join(libraryRoot, entry.storedName)).catch((error) => { if (error.code !== "ENOENT") throw error; });
  await writeList(indexPath, entries.filter((item) => item.id !== id));
  return true;
}

export const listQueue = () => readList(queuePath);
export const saveQueue = (queue) => writeList(queuePath, queue);
