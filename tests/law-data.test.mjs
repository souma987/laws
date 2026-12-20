import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../js/law-data.js", import.meta.url));
let moduleNumber = 0;
const loadLawData = () => import(`data:text/javascript;base64,${source.toString("base64")}#${moduleNumber++}`);
const revisionId = "123AC0000000001_20260101";
const lawData = { revision_info: { law_revision_id: revisionId }, law_full_text: { children: [] } };

test("a dated law request bypasses the latest-revision cache and sends asof", async t => {
  const cached = { json: async () => ({ cached: true }) };
  setup(t, { match: async () => cached, put: async () => {} });
  globalThis.localStorage.getItem = () => JSON.stringify({ "123AC0000000001": revisionId });
  const { fetchLawData } = await loadLawData();
  assert.deepEqual(await fetchLawData("123AC0000000001", "2020-01-02"), lawData);
  const url = new URL(globalThis.fetch.mock.calls[0].arguments[0]);
  assert.equal(url.searchParams.get("asof"), "2020-01-02");
});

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

function setupMemory(t) {
  const entries = new Map();
  const store = new Map();
  const cache = {
    match: async url => entries.get(url)?.clone(),
    put: async (url, response) => { entries.set(url, response.clone()); },
    delete: async url => entries.delete(typeof url === "string" ? url : url.url),
    keys: async () => [...entries.keys()].map(url => new Request(url)),
  };
  setup(t, cache);
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  return { store, cache };
}

test("deleting a revision removes its current and dated indexes while keeping other indexes", async t => {
  const { store } = setupMemory(t);
  const { fetchLawData, deleteCachedLawData } = await loadLawData();
  const lawId = "123AC0000000001";
  await fetchLawData(lawId, null, { requireCacheWrite: true });
  await fetchLawData(lawId, "2020-01-01", { requireCacheWrite: true });
  const otherLawId = "123AC0000000002";
  const otherRevision = `${otherLawId}_20260101`;
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({
    revision_info: { law_revision_id: otherRevision }, law_full_text: {},
  })));
  await fetchLawData(otherLawId, null, { requireCacheWrite: true });
  await deleteCachedLawData(revisionId);
  assert.deepEqual(JSON.parse(store.get("law-latest-revision-index")), { [otherLawId]: otherRevision });
  assert.deepEqual(JSON.parse(store.get("law-dated-revision-index")), {});
});

test("trimming removes indexes for discarded bodies and keeps retained ones", async t => {
  const { store } = setupMemory(t);
  const { fetchLawData, trimUnusedCache } = await loadLawData();
  const lawId = "123AC0000000001";
  await fetchLawData(lawId, null, { requireCacheWrite: true });
  await fetchLawData(lawId, "2020-01-01", { requireCacheWrite: true });
  store.set("law-view-history", JSON.stringify([{ id: revisionId }]));
  await trimUnusedCache();
  assert.equal(JSON.parse(store.get("law-latest-revision-index"))[lawId], revisionId);
  store.set("law-view-history", "[]");
  await trimUnusedCache();
  assert.deepEqual(JSON.parse(store.get("law-latest-revision-index")), {});
  assert.deepEqual(JSON.parse(store.get("law-dated-revision-index")), {});
});

test("a write in another tab is serialized with cache deletion", async t => {
  const { store, cache } = setupMemory(t);
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let queue = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    locks: { request: (_name, callback) => {
      const result = queue.then(callback);
      queue = result.catch(() => {});
      return result;
    } },
  } });
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });

  const writing = deferred();
  const started = deferred();
  const put = cache.put;
  cache.put = async (...args) => { started.resolve(); await writing.promise; await put(...args); };
  const firstTab = await loadLawData();
  const secondTab = await loadLawData();
  const lawId = "123AC0000000001";
  await firstTab.fetchLawData(lawId, "2020-01-01");
  await started.promise;
  const deletion = secondTab.deleteCachedLawData("another_revision");
  let deletionFinished = false;
  deletion.then(() => { deletionFinished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deletionFinished, false);
  writing.resolve();
  await deletion;
  assert.equal(JSON.parse(store.get("law-dated-revision-index"))[lawId]["2020-01-01"], revisionId);
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal((await firstTab.fetchLawData(lawId, "2020-01-01")).revision_info.law_revision_id, revisionId);
});

test("dated and current requests have separate cached mappings and work offline", async t => {
  const { store } = setupMemory(t);
  const currentId = "123AC0000000001_20250101";
  const datedId = "123AC0000000001_20200101";
  globalThis.fetch.mock.mockImplementation(async url => {
    const id = new URL(url).searchParams.has("asof") ? datedId : currentId;
    return new Response(JSON.stringify({ revision_info: { law_revision_id: id }, law_full_text: {} }));
  });
  const { fetchLawData } = await loadLawData();
  assert.equal((await fetchLawData("123AC0000000001")).revision_info.law_revision_id, currentId);
  assert.equal((await fetchLawData("123AC0000000001", "2020-02-01")).revision_info.law_revision_id, datedId);
  await new Promise(resolve => setImmediate(resolve));
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal((await fetchLawData("123AC0000000001")).revision_info.law_revision_id, currentId);
  assert.equal((await fetchLawData("123AC0000000001", "2020-02-01")).revision_info.law_revision_id, datedId);
  await assert.rejects(fetchLawData("123AC0000000001", "2019-02-01"), /offline/);
  assert.equal(JSON.parse(store.get("law-latest-revision-index"))["123AC0000000001"], currentId);
  assert.equal(JSON.parse(store.get("law-dated-revision-index"))["123AC0000000001"]["2020-02-01"], datedId);
});

test("revision checks use asof and fetch a changed revision before updating its mapping", async t => {
  const { store } = setupMemory(t);
  const oldId = "123AC0000000001_20200101";
  const newId = "123AC0000000001_20200201";
  store.set("law-dated-revision-index", JSON.stringify({ "123AC0000000001": { "2020-03-01": oldId } }));
  const calls = [];
  globalThis.fetch.mock.mockImplementation(async url => {
    calls.push(new URL(url));
    if (calls.at(-1).pathname.endsWith("/laws")) {
      return new Response(JSON.stringify({ laws: [{ law_info: { law_id: "123AC0000000001" }, revision_info: { law_revision_id: newId } }] }));
    }
    return new Response(JSON.stringify({ revision_info: { law_revision_id: newId }, law_full_text: {} }));
  });
  const { refreshIndexedRevision, fetchLawData } = await loadLawData();
  await refreshIndexedRevision("123AC0000000001", "123AC0000000001", "2020-03-01", oldId);
  assert.equal(calls[0].searchParams.get("asof"), "2020-03-01");
  assert.equal(calls[0].searchParams.get("law_id"), "123AC0000000001");
  assert.ok(calls[1].pathname.endsWith(newId));
  assert.equal(JSON.parse(store.get("law-dated-revision-index"))["123AC0000000001"]["2020-03-01"], newId);
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal((await fetchLawData("123AC0000000001", "2020-03-01")).revision_info.law_revision_id, newId);
});

test("unchanged revision checks skip the body, and failed updates preserve the mapping", async t => {
  const { store } = setupMemory(t);
  const lawId = "123AC0000000001";
  store.set("law-latest-revision-index", JSON.stringify({ [lawId]: revisionId }));
  const { refreshIndexedRevision } = await loadLawData();
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ laws: [{ law_info: { law_id: lawId }, revision_info: { law_revision_id: revisionId } }] })));
  await refreshIndexedRevision(lawId, lawId, null, revisionId);
  assert.equal(globalThis.fetch.mock.callCount(), 1);
  assert.equal(new URL(globalThis.fetch.mock.calls[0].arguments[0]).searchParams.has("asof"), false);
  globalThis.fetch.mock.mockImplementation(async url => {
    if (new URL(url).pathname.endsWith("/laws")) return new Response(JSON.stringify({ laws: [{ law_info: { law_id: lawId }, revision_info: { law_revision_id: `${lawId}_20270101` } }] }));
    throw new Error("offline");
  });
  await assert.rejects(refreshIndexedRevision(lawId, lawId, null, revisionId), /offline/);
  assert.equal(JSON.parse(store.get("law-latest-revision-index"))[lawId], revisionId);
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ laws: [{ law_info: { law_id: "123AC00000000010" }, revision_info: { law_revision_id: "wrong" } }] })));
  await assert.rejects(refreshIndexedRevision(lawId, lawId, null, revisionId));
  assert.equal(JSON.parse(store.get("law-latest-revision-index"))[lawId], revisionId);
});

test("a cache write failure leaves the previous mapping available", async t => {
  const lawId = "123AC0000000001";
  const newId = `${lawId}_20270101`;
  const store = new Map([["law-latest-revision-index", JSON.stringify({ [lawId]: revisionId })]]);
  setup(t, { match: async () => null, put: async () => { throw new Error("storage full"); } });
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  globalThis.fetch.mock.mockImplementation(async url => {
    if (new URL(url).pathname.endsWith("/laws")) return new Response(JSON.stringify({ laws: [{ law_info: { law_id: lawId }, revision_info: { law_revision_id: newId } }] }));
    return new Response(JSON.stringify({ revision_info: { law_revision_id: newId }, law_full_text: {} }));
  });
  const { refreshIndexedRevision } = await loadLawData();
  await assert.rejects(refreshIndexedRevision(lawId, lawId, null, revisionId));
  assert.equal(JSON.parse(store.get("law-latest-revision-index"))[lawId], revisionId);
});
