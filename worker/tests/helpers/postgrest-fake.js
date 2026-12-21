// A small in-memory PostgREST + Storage stand-in for route and job tests.
// One array per table; GET/POST/PATCH/DELETE/HEAD read and change it the way
// src/db.js expects, so a test can look at the tables afterwards.
//
// Supported filters: eq, neq, lt, gt, is.null, not.is.null, in.(...).
// Unique columns (per table) answer 409 with code 23505 like Postgres.
// RPC calls go to `rpc[name](args, tables)`; Storage DELETEs to `storage(...)`.

import { randomUUID } from "node:crypto";

import { sessionContextFromTables } from "./session-context.js";

const SKIP_PARAMS = new Set(["select", "order", "limit", "on_conflict", "or"]);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function listOf(raw) {
  return raw
    .slice(4, -1)
    .split(",")
    .filter((part) => part.length > 0);
}

export function rowMatches(row, params) {
  for (const [column, raw] of params.entries()) {
    if (SKIP_PARAMS.has(column)) continue;
    const actual = row[column];
    const text = actual === null || actual === undefined ? null : String(actual);
    if (raw === "is.null") {
      if (text !== null) return false;
    } else if (raw === "not.is.null") {
      if (text === null) return false;
    } else if (raw.startsWith("eq.")) {
      if (text !== raw.slice(3)) return false;
    } else if (raw.startsWith("neq.")) {
      if (text === raw.slice(4)) return false;
    } else if (raw.startsWith("lt.")) {
      if (text === null || !(text < raw.slice(3))) return false;
    } else if (raw.startsWith("gt.")) {
      if (text === null || !(text > raw.slice(3))) return false;
    } else if (raw.startsWith("in.(")) {
      if (text === null || !listOf(raw).includes(text)) return false;
    } else {
      throw new Error(`unsupported filter ${column}=${raw}`);
    }
  }
  return true;
}

export function createPostgrestFake({
  tables = {},
  unique = {},
  rpc = {},
  storage = null,
  fail = null,
  embeds = null,
} = {}) {
  const state = {};
  for (const [name, rows] of Object.entries(tables)) state[name] = rows.map((row) => ({ ...row }));
  const calls = [];
  const original = globalThis.fetch;

  const table = (name) => {
    if (!state[name]) state[name] = [];
    return state[name];
  };

  const withEmbeds = (name, row) => {
    if (name !== "employees") return row;
    const department = (state.departments ?? []).find((item) => item.id === row.department_id);
    const position = (state.positions ?? []).find((item) => item.id === row.position_id);
    const shaped = {
      ...row,
      departments: department ? { name: department.name } : null,
      positions: position ? { name: position.name } : null,
    };
    return embeds ? embeds(shaped, state) : shaped;
  };

  const violatesUnique = (name, candidate, ignore = null) => {
    for (const column of unique[name] ?? []) {
      const value = candidate[column];
      if (value === null || value === undefined) continue;
      if (table(name).some((row) => row !== ignore && row[column] === value)) return true;
    }
    return false;
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    const call = { url, method, body: init.body ?? null, headers: init.headers ?? {} };
    calls.push(call);

    if (fail) {
      const forced = await fail(call, state);
      if (forced) return forced;
    }

    if (parsed.pathname.startsWith("/storage/v1/object/")) {
      if (storage) return storage(call, state);
      return new Response(null, { status: 200 });
    }

    if (parsed.pathname.startsWith("/rest/v1/rpc/")) {
      const name = parsed.pathname.split("/").pop();
      const handler = rpc[name];
      if (!handler) return json({ code: "PGRST202" }, 404);
      const args = JSON.parse(init.body ?? "{}");
      const answer = await handler(args, state);
      if (answer instanceof Response) return answer;
      return json(answer);
    }

    const name = parsed.pathname.split("/").pop();
    const params = parsed.searchParams;
    const prefer = String(init.headers?.Prefer ?? "");
    const wantsRows = prefer.includes("return=representation");

    if (method === "GET" || method === "HEAD") {
      let rows = table(name).filter((row) => rowMatches(row, params));
      if (name === "auth_sessions" && params.get("token_hash")) {
        rows = rows.map((row) => sessionContextFromTables(row, state));
      }
      const order = params.get("order");
      if (order) {
        const [column, direction] = order.split(".");
        rows = [...rows].sort(
          (left, right) =>
            String(left[column] ?? "").localeCompare(String(right[column] ?? "")) *
            (direction === "desc" ? -1 : 1)
        );
      }
      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "Content-Range": `0-0/${rows.length}` },
        });
      }
      const limit = Number(params.get("limit"));
      if (params.has("limit") && Number.isFinite(limit)) rows = rows.slice(0, limit);
      return json(rows.map((row) => withEmbeds(name, row)));
    }

    if (method === "POST") {
      const payload = JSON.parse(init.body ?? "null");
      const incoming = Array.isArray(payload) ? payload : [payload];
      const conflict = params.get("on_conflict");
      const merge = prefer.includes("resolution=merge-duplicates");
      const written = [];
      for (const raw of incoming) {
        const keys = conflict ? conflict.split(",") : [];
        const existing =
          keys.length > 0
            ? table(name).find((row) => keys.every((key) => row[key] === raw[key]))
            : null;
        if (existing && merge) {
          if (violatesUnique(name, raw, existing)) return json({ code: "23505" }, 409);
          Object.assign(existing, raw);
          written.push(existing);
          continue;
        }
        const row = { ...raw };
        if (name === "employees" && !row.id) row.id = randomUUID();
        if (violatesUnique(name, row)) return json({ code: "23505" }, 409);
        table(name).push(row);
        written.push(row);
      }
      return wantsRows ? json(written, 201) : new Response(null, { status: 201 });
    }

    if (method === "PATCH") {
      const patch = JSON.parse(init.body ?? "{}");
      const touched = [];
      for (const row of table(name)) {
        if (!rowMatches(row, params)) continue;
        Object.assign(row, patch);
        touched.push(row);
      }
      return wantsRows ? json(touched) : new Response(null, { status: 204 });
    }

    if (method === "DELETE") {
      const removed = table(name).filter((row) => rowMatches(row, params));
      state[name] = table(name).filter((row) => !removed.includes(row));
      return wantsRows ? json(removed) : new Response(null, { status: 204 });
    }

    return new Response(null, { status: 405 });
  };

  return {
    state,
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}
