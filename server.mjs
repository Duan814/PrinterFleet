import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createOctoPrintAdapter } from "./src/adapters/octoprint.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const host = "127.0.0.1";
const port = Number(process.env.PORT || 8765);
const octoUrl = (process.env.OCTOPRINT_URL || "").replace(/\/+$/, "");
const apiKey = process.env.OCTOPRINT_API_KEY || "";
const adapter = apiKey && octoUrl ? createOctoPrintAdapter({ baseUrl: octoUrl, apiKey }) : null;

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
]);

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${host}:${port}`);
  if (request.method === "GET" && url.pathname === "/api/status") {
    if (!adapter) {
      return sendJson(response, 200, {
        configured: false,
        message: "Restart the app and enter the OctoPrint URL and API key to load printer status.",
      });
    }
    try {
      return sendJson(response, 200, { configured: true, ...await adapter.getStatus() });
    } catch (error) {
      const status = error.status === 401 || error.status === 403 ? "Authentication failed" : "Unavailable";
      return sendJson(response, 200, {
        configured: true,
        checkedAt: new Date().toISOString(),
        error: status,
        message: error.name === "AbortError" || error.name === "TimeoutError"
          ? "OctoPrint did not respond in time."
          : error.status === 401 || error.status === 403
            ? "Check the OctoPrint API key and API access path."
            : "Could not reach OctoPrint. Check the address and network path.",
      });
    }
  }

  if (request.method !== "GET" || !assets.has(url.pathname)) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return response.end("Not found");
  }

  const [file, contentType] = assets.get(url.pathname);
  try {
    const content = await readFile(path.join(publicDir, file));
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'",
    });
    response.end(content);
  } catch {
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Could not load the app.");
  }
});

server.listen(port, host, () => {
  console.log(`PrinterFleet is running at http://${host}:${port}`);
  console.log(`OctoPrint target: ${octoUrl}`);
});
