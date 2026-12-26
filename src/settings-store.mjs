import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "PrinterFleet");
const settingsPath = path.join(dataRoot, "settings.json");

function runPowerShell(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const output = [];
    const errors = [];
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error("Windows credential protection failed."));
      resolve(Buffer.concat(output).toString("utf8").trim());
    });
    child.stdin.end(input, "utf8");
  });
}

export async function protectSecret(value) {
  if (process.platform !== "win32") throw new Error("Printer credentials can only be saved by the Windows app.");
  const script = "$plain = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString $plain -AsPlainText -Force; [Console]::Out.Write((ConvertFrom-SecureString $secure))";
  return runPowerShell(script, value);
}

export async function revealSecret(value) {
  if (process.platform !== "win32") throw new Error("Printer credentials can only be opened by the Windows user who saved them.");
  const script = "$encrypted = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString $encrypted; $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }";
  return runPowerShell(script, value);
}

export async function loadPrinters() {
  let stored;
  try {
    stored = JSON.parse((await readFile(settingsPath, "utf8")).replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error("PrinterFleet could not read its saved printer settings.");
  }

  if (!Array.isArray(stored.printers)) throw new Error("Saved printer settings have an unsupported format.");
  return Promise.all(stored.printers.map(async (printer) => ({
    id: printer.id,
    name: printer.name,
    adapter: printer.adapter,
    baseUrl: printer.baseUrl,
    addedAt: printer.addedAt,
    apiKey: await revealSecret(printer.protectedApiKey),
  })));
}

export async function savePrinters(printers) {
  const stored = await Promise.all(printers.map(async (printer) => ({
    id: printer.id,
    name: printer.name,
    adapter: printer.adapter,
    baseUrl: printer.baseUrl,
    addedAt: printer.addedAt,
    protectedApiKey: await protectSecret(printer.apiKey),
  })));

  await mkdir(dataRoot, { recursive: true });
  const temporaryPath = `${settingsPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify({ printers: stored }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, settingsPath);
}

export { dataRoot };
