import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dataModule = `data:text/javascript,${encodeURIComponent(`
  export const MAX_VIEW_HISTORY = 15;
  export const readPinnedLaws = () => [];
  export const readViewHistory = () => [];
  export const trimUnusedCache = () => {};
  export const writePinnedLaws = () => {};
  export const writeViewHistory = () => {};
`)}`;
const settingsSource = await readFile(new URL("../js/settings.js", import.meta.url), "utf8");
const settingsModule = `data:text/javascript,${encodeURIComponent(settingsSource)}`;
const searchSource = (await readFile(new URL("../js/law-search.js", import.meta.url), "utf8"))
  .replace('"./law-data.js"', `"${dataModule}"`)
  .replace('"./settings.js"', `"${settingsModule}"`);
const { openLawSearch } = await import(`data:text/javascript,${encodeURIComponent(searchSource)}`);
const { setupSearchRevision } = await import(settingsModule);

class Element {
  constructor() { this.children = []; this.handlers = {}; this.attributes = {}; this.value = ""; this.hidden = false; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name]; }
  get childElementCount() { return this.children.length; }
  checkValidity() { return this.disabled || !this.required || Boolean(this.value); }
  reportValidity() { this.reported = true; return this.checkValidity(); }
}

function setup(t, saved) {
  const ids = ["search-asof", "settings", "law-search",
    "search-query", "search-results", "search-status", "view-history-list", "pinned-laws-list",
    "pinned-laws", "view-history"];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const popularLink = new Element();
  popularLink.setAttribute("href", "?id=321CONSTITUTION");
  const radios = ["current", "date"].map(value => Object.assign(new Element(), { value, checked: value === "current" }));
  function selectRevision(value) {
    for (const radio of radios) radio.checked = radio.value === value;
    radios.find(radio => radio.checked).handlers.change();
  }
  const storage = new Map(saved ? [["laws-search-revision", JSON.stringify(saved)]] : []);
  const replacements = {
    document: {
      getElementById: id => elements[id],
      querySelector: selector => selector === 'input[name="search-revision"]:checked'
        ? radios.find(radio => radio.checked) : elements[selector.slice(1)],
      querySelectorAll: selector => {
        if (selector === 'input[name="search-revision"]') return radios;
        if (selector === "#popular-laws a") return [popularLink];
        throw new Error(`Unexpected selector: ${selector}`);
      },
      createElement: () => new Element(),
    },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    window: { addEventListener() {} },
    location: { href: "https://example.com/", search: "", replace(url) { this.href = url; } },
    history: { pushState() {} },
  };
  for (const [key, value] of Object.entries(replacements)) {
    const previous = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (previous === undefined) delete globalThis[key]; else globalThis[key] = previous; });
  }
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(new URL(url));
    return { ok: true, json: async () => ({ laws: [{ law_info: { law_id: "123AC0000000001" }, revision_info: { law_revision_id: "123AC0000000001_20200101", law_title: "旧法" } }] }) };
  });
  setupSearchRevision();
  openLawSearch(new URLSearchParams(), () => {});
  return { elements, calls, storage, popularLink, selectRevision };
}

test("dated searches send asof to both APIs and link to the selected revision", async t => {
  const { elements, calls } = setup(t, { mode: "date", date: "2020-01-02" });
  elements["search-query"].value = "旧法";
  await elements["law-search"].handlers.submit({ preventDefault() {} });
  assert.deepEqual(calls.map(url => url.searchParams.get("asof")), ["2020-01-02", "2020-01-02"]);
  assert.equal(new URLSearchParams(elements["search-results"].children[0].children[0].href.slice(1)).get("id"), "123AC0000000001_20200101");
});

test("current searches omit asof and setting changes are saved", async t => {
  const { elements, calls, storage, selectRevision } = setup(t, { mode: "date", date: "2020-01-02" });
  selectRevision("current");
  elements["search-query"].value = "法";
  await elements["law-search"].handlers.submit({ preventDefault() {} });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => !url.searchParams.has("asof")));
  assert.equal(JSON.parse(storage.get("laws-search-revision")).mode, "current");
  assert.equal(elements["search-asof"].disabled, true);
  assert.equal(elements["search-asof"].required, false);
  selectRevision("date");
  assert.equal(JSON.parse(storage.get("laws-search-revision")).mode, "date");
  assert.equal(elements["search-asof"].disabled, false);
  assert.equal(elements["search-asof"].required, true);
});

test("a date is required and a direct law ID carries it to the reader", async t => {
  const { elements, calls } = setup(t, { mode: "date", date: "" });
  elements["search-query"].value = "123AC0000000001";
  await elements["law-search"].handlers.submit({ preventDefault() {} });
  assert.equal(elements.settings.open, true);
  assert.equal(elements["search-asof"].reported, true);
  assert.equal(calls.length, 0);
  elements["search-asof"].value = "2020-01-02";
  await elements["law-search"].handlers.submit({ preventDefault() {} });
  assert.equal(new URLSearchParams(globalThis.location.href.slice(1)).get("asof"), "2020-01-02");
});

test("popular law links follow the selected date and require a valid date", t => {
  const { elements, popularLink, selectRevision } = setup(t, { mode: "date", date: "2020-01-02" });
  assert.equal(new URLSearchParams(popularLink.getAttribute("href").slice(1)).get("asof"), "2020-01-02");
  elements["search-asof"].value = "2021-03-04";
  elements["search-asof"].handlers.input();
  assert.equal(new URLSearchParams(popularLink.getAttribute("href").slice(1)).get("asof"), "2021-03-04");
  elements["search-asof"].value = "";
  elements["search-asof"].handlers.input();
  let prevented = false;
  popularLink.handlers.click({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(elements.settings.open, true);
  selectRevision("current");
  assert.equal(popularLink.getAttribute("href"), "?id=321CONSTITUTION");
});
