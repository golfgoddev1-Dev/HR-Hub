import test from "node:test";
import assert from "node:assert/strict";

import { dateFormat } from "../src/date-format.js";
import { timeOfDay, thaiDateLabel } from "../src/meeting-dashboard.js";

test("dateFormat: one formatter per locale and options", () => {
  const options = { timeZone: "Asia/Bangkok", day: "numeric" };
  assert.equal(dateFormat("th-TH", options), dateFormat("th-TH", { ...options }));
  assert.notEqual(dateFormat("th-TH", options), dateFormat("en-GB", options));
  assert.notEqual(dateFormat("th-TH", options), dateFormat("th-TH", { ...options, month: "short" }));
});

test("date helpers: a long list builds no new formatter", (t) => {
  // Warm the cache, then count constructions.
  timeOfDay("2026-12-10T02:00:00.000Z");
  thaiDateLabel("2026-12-10");
  const Real = Intl.DateTimeFormat;
  let built = 0;
  Intl.DateTimeFormat = function (...args) {
    built += 1;
    return new Real(...args);
  };
  t.after(() => {
    Intl.DateTimeFormat = Real;
  });

  for (let i = 0; i < 200; i += 1) {
    assert.equal(timeOfDay("2026-12-10T02:00:00.000Z"), "09:00");
    assert.equal(thaiDateLabel("2026-12-10"), "วันพฤหัสบดี 10 ธ.ค. 2569");
  }
  assert.equal(built, 0);
});
