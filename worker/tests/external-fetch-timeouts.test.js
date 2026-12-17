import test from "node:test";
import assert from "node:assert/strict";

import { createDb } from "../src/db.js";
import {
  DB_TIMEOUT_MS,
  PUSH_SEND_TIMEOUT_MS,
  RATE_LIMIT_TIMEOUT_MS,
  STORAGE_DELETE_TIMEOUT_MS,
  STORAGE_SIGN_TIMEOUT_MS,
  STORAGE_TRANSFER_TIMEOUT_MS,
} from "../src/fetch-timeout.js";
import {
  createCertificateSignedUrl,
  deleteCertificate,
  downloadCertificate,
  uploadCertificate,
} from "../src/leave-storage.js";
import { deleteStorageObjects } from "../src/leave-retention.js";
import { sendToSubscription } from "../src/push/queue.js";
import { checkRateLimit, SERVICE_UNAVAILABLE_MESSAGE } from "../src/rate-limit.js";

const ENV = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-key",
};

function captureTimeoutSignals(t) {
  const both = [];
  const original = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    both.push({ ms, controller });
    return controller.signal;
  };
  t.after(() => {
    AbortSignal.timeout = original;
  });
  return both;
}

function installFetch(t, handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return handler(url, init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

function abortableForeverFetch(calls) {
  return (_url, init = {}) =>
    new Promise((_resolve, reject) => {
      calls.push({ init });
      const signal = init.signal;
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason ?? new DOMException("aborted", "AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => reject(signal.reason ?? new DOMException("aborted", "AbortError")),
        { once: true }
      );
    });
}

const jsonOk = (body = "[]") =>
  new Response(body, {
    status: 200,
    headers: { "Content-Type": "application/json", "Content-Range": "0-0/0" },
  });

test("every PostgREST request carries the DB timeout signal", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = installFetch(t, () => jsonOk());
  const db = createDb(ENV);

  await db.select("employees", { columns: "id", limit: 1 });
  await db.insert("t", { a: 1 });
  await db.update("t", { a: 1 }, [["id", "eq", 1]]);
  await db.upsert("t", { a: 1 }, { columns: null });
  await db.insertMany("t", [{ a: 1 }]);
  await db.upsertMany("t", [{ a: 1 }], { columns: null });
  await db.remove("t", [["id", "eq", 1]]);
  await db.rpc("some_fn", {});
  await db.count("t");

  assert.equal(calls.length, 9);
  for (const call of calls) assert.ok(call.init.signal instanceof AbortSignal);
  assert.equal(timeouts.length, 9);
  for (const entry of timeouts) assert.equal(entry.ms, DB_TIMEOUT_MS);
});

test("a DB timeout rejects with TimeoutError", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = [];
  globalThis.fetch = abortableForeverFetch(calls);
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = undefined;
    delete globalThis.fetch;
  });

  const db = createDb(ENV);
  const pending = db.select("employees", { columns: "id", limit: 1 });
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  timeouts[0].controller.abort(timeout);

  await assert.rejects(pending, (error) => error.name === "TimeoutError");
});

test("every Supabase Storage request carries the right timeout signal", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = installFetch(
    t,
    () => new Response(JSON.stringify({ signedURL: "/object/sign/bucket/a?token=x" }), { status: 200 })
  );

  await uploadCertificate(ENV, "leave/1/LV-1/a.pdf", new Uint8Array([1]), "application/pdf");
  await deleteCertificate(ENV, "leave/1/LV-1/a.pdf");
  await downloadCertificate(ENV, "leave/1/LV-1/a.pdf");
  await createCertificateSignedUrl(ENV, "leave/1/LV-1/a.pdf");

  assert.equal(calls.length, 4);
  for (const call of calls) assert.ok(call.init.signal instanceof AbortSignal);
  assert.deepEqual(
    timeouts.map((entry) => entry.ms),
    [
      STORAGE_TRANSFER_TIMEOUT_MS,
      STORAGE_DELETE_TIMEOUT_MS,
      STORAGE_TRANSFER_TIMEOUT_MS,
      STORAGE_SIGN_TIMEOUT_MS,
    ]
  );
});

test("certificate cleanup delete carries the storage delete timeout", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = installFetch(t, () => new Response(null, { status: 204 }));

  await deleteStorageObjects(ENV, ["leave/1/LV-1/a.pdf"]);

  assert.equal(calls.length, 1);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(timeouts[0].ms, STORAGE_DELETE_TIMEOUT_MS);
});

test("push delivery carries the push timeout signal", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = installFetch(t, () => new Response(null, { status: 201 }));

  const vapidPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"]
  );
  const vapidPublic = new Uint8Array(await crypto.subtle.exportKey("raw", vapidPair.publicKey));
  const vapidJwk = await crypto.subtle.exportKey("jwk", vapidPair.privateKey);
  const uaPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaPair.publicKey));
  const env = {
    VAPID_PUBLIC_KEY: Buffer.from(vapidPublic).toString("base64url"),
    VAPID_PRIVATE_KEY: vapidJwk.d,
    VAPID_SUBJECT: "mailto:test@example.com",
  };
  const subscription = {
    endpoint: "https://push.example.net/send",
    p256dh: Buffer.from(uaPublic).toString("base64url"),
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
  };

  const result = await sendToSubscription(env, subscription, "{}", new Date());

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(timeouts[0].ms, PUSH_SEND_TIMEOUT_MS);
});

test("rate limit Durable Object fetch times out and answers 503", async (t) => {
  const timeouts = captureTimeoutSignals(t);
  const calls = [];
  const namespace = {
    idFromName: (key) => key,
    get: () => ({ fetch: abortableForeverFetch(calls) }),
  };

  const pending = checkRateLimit({ RL_TEST: namespace }, "RL_TEST", "key");
  timeouts[0].controller.abort(new DOMException("timeout", "TimeoutError"));
  const result = await pending;

  assert.deepEqual(result, {
    ok: false,
    status: 503,
    message: SERVICE_UNAVAILABLE_MESSAGE,
  });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(timeouts[0].ms, RATE_LIMIT_TIMEOUT_MS);
});
