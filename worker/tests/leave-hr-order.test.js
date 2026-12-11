// Rows inserted together share created_at, so the HR list needs the id as a
// second key or page edges repeat and skip requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../src/routes/leave-hr.js", import.meta.url), "utf8");

test("both HR list paths break created_at ties by id", () => {
  assert.equal(source.match(/order: "created_at\.desc,id\.desc"/g)?.length, 2);
  assert.match(source, /localeCompare\(String\(left\.id/);
});
