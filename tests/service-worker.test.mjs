import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const pageUrl = "https://example.github.io/laws/latest/";

function setup({ fetch, cache }) {
  const handlers = {};
  const self = {
    location: new URL(`${pageUrl}sw.js`),
    addEventListener: (type, handler) => { handlers[type] = handler; },
  };
  runInNewContext(source, {
    self, URL, fetch, console,
    caches: { open: async () => cache },
  });
  return (url = pageUrl) => {
    let response;
    const pending = [];
    handlers.fetch({
      request: { method: "GET", url },
      respondWith: promise => { response = promise; },
      waitUntil: promise => { pending.push(promise); },
    });
    return { response, pending };
  };
}

test("returns the cached page immediately and updates it in the background", async () => {
  const fresh = { status: 200, type: "basic", clone() { return this; } };
  const cached = { stale: true };
  const saved = [];
  let options;
  let resolveFetch;
  const network = new Promise(resolve => { resolveFetch = resolve; });
  const request = setup({
    fetch: (_, init) => { options = init; return network; },
    cache: { match: async () => cached, put: async (...args) => saved.push(args) },
  });
  const event = request(`${pageUrl}?search=law`);
  assert.equal(await event.response, cached);
  assert.equal(options.cache, "no-cache");
  assert.equal(saved.length, 0);
  resolveFetch(fresh);
  await Promise.all(event.pending);
  assert.deepEqual(saved, [[pageUrl, fresh]]);
});

test("the cached page remains available when the background request fails", async () => {
  const cached = { offline: true };
  const request = setup({
    fetch: async () => { throw new Error("offline"); },
    cache: { match: async url => url === pageUrl ? cached : null },
  });
  const event = request();
  assert.equal(await event.response, cached);
  await Promise.all(event.pending);
});

test("a cache miss returns the network response without caching HTTP errors", async () => {
  const error = { status: 404, type: "basic" };
  const request = setup({
    fetch: async () => error,
    cache: { match: async () => null, put: async () => { throw new Error("unexpected cache write"); } },
  });
  const event = request();
  assert.equal(await event.response, error);
  await Promise.all(event.pending);
});
