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

  return {
    type: "octoprint",
    async probe() {
      return get("/api/version");
    },
    async getStatus() {
      const [printer, job] = await Promise.all([get("/api/printer"), get("/api/job")]);
      const state = printer.state || {};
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
          flags: Object.keys(state).filter((key) => state[key] === true),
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
  };
}
