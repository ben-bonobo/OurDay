import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Builds status/last-sync.json from the run's job results. No kids' data, no secrets.
// A skipped deploy is fine only when the sync said Pages is off. `mashov` is the sync step's own
// word on Mashov ("ok", "login", "error", "network", "missing-login"); empty when the step never got that far.
export function buildStatus({ time, event, runId, runUrl, sync, deploy, pages, mashov = "" }) {
  const deployOk = deploy === "success" || (deploy === "skipped" && pages === "no");
  const mashovOk = !mashov || mashov === "ok";
  return { time, event, run_id: runId, run_url: runUrl, sync, mashov: mashov || null, deploy, ok: sync === "success" && mashovOk && deployOk };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const e = process.env;
  const status = buildStatus({
    time: new Date().toISOString(),
    event: e.GITHUB_EVENT_NAME,
    runId: e.GITHUB_RUN_ID,
    runUrl: `${e.GITHUB_SERVER_URL}/${e.GITHUB_REPOSITORY}/actions/runs/${e.GITHUB_RUN_ID}`,
    sync: e.SYNC_RESULT,
    deploy: e.DEPLOY_RESULT,
    pages: e.PAGES_ON,
    mashov: e.MASHOV_RESULT,
  });
  await mkdir("status", { recursive: true });
  await writeFile("status/last-sync.json", JSON.stringify(status, null, 2) + "\n");
  console.log(JSON.stringify(status));
  if (e.GITHUB_OUTPUT) await writeFile(e.GITHUB_OUTPUT, `ok=${status.ok}\n`, { flag: "a" });
}
