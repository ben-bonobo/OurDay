import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStatus } from "../scripts/sync-status.mjs";

const base = { time: "2026-12-25T22:05:00.000Z", event: "schedule", runId: "1", runUrl: "https://github.com/o/r/actions/runs/1" };

test("ok when sync and deploy succeed", () => {
  const s = buildStatus({ ...base, sync: "success", deploy: "success", pages: "yes" });
  assert.deepEqual(Object.keys(s), ["time", "event", "run_id", "run_url", "sync", "mashov", "deploy", "ok"]);
  assert.equal(s.ok, true);
});

test("skipped deploy is ok only when Pages is off", () => {
  assert.equal(buildStatus({ ...base, sync: "success", deploy: "skipped", pages: "no" }).ok, true);
  assert.equal(buildStatus({ ...base, sync: "success", deploy: "skipped", pages: "yes" }).ok, false);
  assert.equal(buildStatus({ ...base, sync: "success", deploy: "skipped", pages: "" }).ok, false);
});

test("failed or cancelled jobs are not ok", () => {
  assert.equal(buildStatus({ ...base, sync: "failure", deploy: "skipped", pages: "" }).ok, false);
  assert.equal(buildStatus({ ...base, sync: "success", deploy: "failure", pages: "yes" }).ok, false);
  assert.equal(buildStatus({ ...base, sync: "cancelled", deploy: "skipped", pages: "" }).ok, false);
});

test("a Mashov failure is not ok even when every job succeeds", () => {
  const ok = { ...base, sync: "success", deploy: "success", pages: "yes" };
  assert.equal(buildStatus({ ...ok, mashov: "ok" }).ok, true);
  for (const mashov of ["login", "error", "network", "missing-login"]) {
    const s = buildStatus({ ...ok, mashov });
    assert.equal(s.ok, false);
    assert.equal(s.mashov, mashov);
  }
});
