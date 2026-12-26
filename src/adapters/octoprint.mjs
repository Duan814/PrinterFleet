export function createOctoPrintAdapter({ id, name, baseUrl, apiKey }) {
  const root = baseUrl.replace(/\/+$/, "");

  async function get(route) {
    const response = await fetch(`${root}${route}`, {
      headers: { "X-Api-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const error = new Error(`OctoPrint returned HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async function uploadAndPrint(filename, bytes, contentType) {
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: contentType }), filename);
    form.set("select", "true");
    form.set("print", "true");
    const response = await fetch(`${root}/api/files/local`, {
      method: "POST",
      headers: { "X-Api-Key": apiKey, Accept: "application/json" },
      body: form,
      signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) {
      const error = new Error(`OctoPrint could not start the file (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    const result = await response.json();
    if (result.effectivePrint === false || result.files?.local?.print === false) {
      throw new Error("OctoPrint received the file but did not start it. Check printer readiness and file permissions.");
    }
    return result;
  }

  async function cancelPrint() {
    const response = await fetch(`${root}/api/job`, {
      method: "POST",
      headers: { "X-Api-Key": apiKey, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ command: "cancel" }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const error = new Error(`OctoPrint could not cancel the print (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
  }

  return {
    type: "octoprint",
    async probe() {
      return get("/api/version");
    },
    async getStatus() {
      const [printer, job] = await Promise.all([get("/api/printer"), get("/api/job")]);
      const state = printer.state || {};
      const rawFlags = state.flags && typeof state.flags === "object" ? state.flags : state;
      const temperatures = printer.temperature || {};
      const progress = job.progress || {};

      return {
        checkedAt: new Date().toISOString(),
        printer: {
          id,
          name,
          profile: "OctoPrint printer",
          adapter: "OctoPrint",
          address: root,
          state: state.text || "Unknown",
          flags: Object.keys(rawFlags).filter((key) => rawFlags[key] === true),
          temperatures: {
            nozzle: temperatures.tool0 || null,
            bed: temperatures.bed || null,
          },
          job: {
            file: job.job?.file?.name || null,
            completion: progress.completion ?? null,
            elapsedSeconds: progress.printTime ?? null,
            remainingSeconds: progress.printTimeLeft ?? null,
          },
        },
      };
    },
    uploadAndPrint,
    cancelPrint,
  };
}
