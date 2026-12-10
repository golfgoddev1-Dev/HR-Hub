import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { AUTO_ABSENT_CRON } from "../src/auto-absent.js";
import { CERT_CLEANUP_CRON } from "../src/leave-retention.js";
import { NOTIFICATION_CRON } from "../src/push/queue.js";

// The deployed trigger list is a cutover decision, not an implementation detail.
// Auto-absent keeps its original every-minute expression, which now also carries
// the push fallback. Reading the real file keeps an accidental edit from passing
// unnoticed, and the test never touches the network or wrangler.
const CONFIG_PATH = fileURLToPath(new URL("../wrangler.toml", import.meta.url));

function cronsInConfig() {
  const text = readFileSync(CONFIG_PATH, "utf8");
  const assignment = /^\s*crons\s*=\s*\[([^\]]*)\]\s*$/m.exec(text);
  assert.notEqual(assignment, null, "wrangler.toml must assign triggers.crons");
  return [...assignment[1].matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

function nameInConfig() {
  const text = readFileSync(CONFIG_PATH, "utf8");
  const assignment = /^\s*name\s*=\s*"([^"]*)"\s*$/m.exec(text);
  assert.notEqual(assignment, null, "wrangler.toml must assign name");
  return assignment[1];
}

// Secrets are stored per Worker name and the Pages service binding points at
// this name, so renaming the Worker silently orphans both. The owner confirmed
// hr-hub-api; the old hr-workers-spike name is only deleted after cutover.
test("wrangler.toml deploys the Worker as hr-hub-api", () => {
  assert.equal(nameInConfig(), "hr-hub-api");
});

test("wrangler.toml ships exactly the deployed triggers", () => {
  assert.deepEqual(cronsInConfig(), ["0 1,9,17 * * *", CERT_CLEANUP_CRON, NOTIFICATION_CRON]);
});

test("the every-minute trigger is deployed once, with auto-absent opt-in", () => {
  assert.equal(AUTO_ABSENT_CRON, "*/5 * * * *");
  const crons = cronsInConfig();
  assert.equal(crons.filter((cron) => cron === AUTO_ABSENT_CRON).length, 1);

  // The handler gates auto-absent on the exact string, while push runs on the
  // same tick regardless. The shipped config must not enable it silently.
  const entry = readFileSync(
    fileURLToPath(new URL("../src/index.js", import.meta.url)),
    "utf8"
  );
  assert.equal(entry.includes('env.AUTO_ABSENT_ENABLED === "true"'), true);
  const config = readFileSync(CONFIG_PATH, "utf8");
  assert.equal(/^\s*AUTO_ABSENT_ENABLED\s*=\s*"true"\s*$/m.test(config), false);
});

test("the certificate cleanup runs on its own trigger, never on the keep-alive one", () => {
  assert.equal(CERT_CLEANUP_CRON, "0 2 * * *");
  const crons = cronsInConfig();
  assert.equal(crons.includes("0 1,9,17 * * *"), true);
  assert.equal(crons.filter((cron) => cron === CERT_CLEANUP_CRON).length, 1);
});

test("the push queue has its own every-minute trigger", () => {
  assert.equal(NOTIFICATION_CRON, "*/5 * * * *");
  const crons = cronsInConfig();
  assert.equal(crons.filter((cron) => cron === NOTIFICATION_CRON).length, 1);
  // The retention and keep-alive triggers are untouched by phase 3.
  assert.equal(crons.includes("0 2 * * *"), true);
  assert.equal(crons.includes("0 1,9,17 * * *"), true);
});
