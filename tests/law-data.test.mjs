import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../js/law-data.js", import.meta.url));
let moduleNumber = 0;
const loadLawData = () => import(`data:text/javascript;base64,${source.toString("base64")}#${moduleNumber++}`);
const revisionId = "123AC0000000001_20260101";
const lawData = { revision_info: { law_revision_id: revisionId }, law_full_text: { children: [] } };

function setup(t, cache, { open = async () => cache } = {}) {
  const previous = { window: globalThis.window, caches: globalThis.caches, localStorage: globalThis.localStorage };
  globalThis.window = { caches: {} };
  globalThis.caches = { open };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(lawData), {
    headers: { "Content-Type": "application/json" },
  }));
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

test("returns fetched data without waiting for the cache write", async t => {
  const writing = deferred();
  let saved;
  const cache = {
    match: async () => null,
    put: (url, response) => { saved = { url, response }; return writing.promise; },
  };
  setup(t, cache);
  const { fetchLawData } = await loadLawData();
  const result = await Promise.race([
    fetchLawData(revisionId),
    new Promise((_, reject) => setTimeout(() => reject(new Error("fetch waited for cache")), 500)),
  ]);
  assert.deepEqual(result, lawData);
  assert.ok(saved.url.includes(revisionId));
  assert.deepEqual(await saved.response.json(), lawData);
  writing.resolve();
});

test("cache write failure does not prevent the fetched data from being returned", async t => {
  setup(t, { match: async () => null, put: async () => { throw new Error("storage full"); } });
  const { fetchLawData } = await loadLawData();
  assert.deepEqual(await fetchLawData(revisionId), lawData);
});

test("cache open or read failure falls back to the network", async t => {
  for (const failOpen of [true, false]) {
    await t.test(failOpen ? "open" : "read", async t => {
      const cache = { match: async () => { throw new Error("read failed"); }, put: async () => {} };
      setup(t, cache, { open: async () => { if (failOpen) throw new Error("open failed"); return cache; } });
      const { fetchLawData } = await loadLawData();
      assert.deepEqual(await fetchLawData(revisionId), lawData);
      assert.equal(globalThis.fetch.mock.callCount(), 1);
    });
  }
});

test("cache hits avoid the network", async t => {
  setup(t, { match: async () => new Response(JSON.stringify(lawData)) });
  const { fetchLawData } = await loadLawData();
  assert.deepEqual(await fetchLawData(revisionId), lawData);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test("deleting a cached revision waits for its pending write", async t => {
  const writing = deferred();
  const operations = [];
  setup(t, {
    match: async () => null,
    put: async () => { operations.push("write started"); await writing.promise; operations.push("write finished"); },
    delete: async () => { operations.push("delete"); },
  });
  const { fetchLawData, deleteCachedLawData } = await loadLawData();
  await fetchLawData(revisionId);
  const deleting = deleteCachedLawData(revisionId);
  await Promise.resolve();
  assert.deepEqual(operations, ["write started"]);
  writing.resolve();
  await deleting;
  assert.deepEqual(operations, ["write started", "write finished", "delete"]);
});

test("trimming waits for pending writes before removing unused entries", async t => {
  const writing = deferred();
  const operations = [];
  const url = `https://laws.e-gov.go.jp/api/2/law_data/${revisionId}?response_format=json`;
  setup(t, {
    match: async () => null,
    put: async () => { operations.push("write started"); await writing.promise; operations.push("write finished"); },
    keys: async () => [{ url }],
    delete: async () => { operations.push("delete"); },
  });
  const { fetchLawData, trimUnusedCache } = await loadLawData();
  await fetchLawData(revisionId);
  const trimming = trimUnusedCache();
  await Promise.resolve();
  assert.deepEqual(operations, ["write started"]);
  writing.resolve();
  await trimming;
  assert.deepEqual(operations, ["write started", "write finished", "delete"]);
});
