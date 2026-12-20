const API = "https://laws.e-gov.go.jp/api/2/law_data/";
export const REVISION_API = "https://laws.e-gov.go.jp/api/2/law_revisions/";
const LAWS_API = "https://laws.e-gov.go.jp/api/2/laws";
const CACHE_NAME = "law-text-cache-v1";
const LAW_REVISION_INDEX_KEY = "law-latest-revision-index";
const DATED_REVISION_INDEX_KEY = "law-dated-revision-index";
const VIEW_HISTORY_KEY = "law-view-history";
const PINNED_LAWS_KEY = "law-pinned-laws";
let cacheMutationQueue = Promise.resolve();

// Cache Storage and localStorage are shared between tabs but have no shared transaction.
function withCacheMutationLock(callback) {
  const run = () => globalThis.navigator?.locks
    ? globalThis.navigator.locks.request("law-text-cache-mutation", callback)
    : callback();
  const result = cacheMutationQueue.then(run);
  cacheMutationQueue = result.catch(() => {});
  return result;
}

export const MAX_VIEW_HISTORY = 15;
const RETAINED_LAW_IDS = [
  "321CONSTITUTION",
  "129AC0000000089",
  "132AC0000000048",
  "417AC0000000086",
  "408AC0000000109",
  "140AC0000000045",
  "323AC0000000131",
  "322AC0000000125",
  "405AC0000000088",
  "426AC0000000068",
  "337AC0000000139",
];

function readRevisionIndex(key = LAW_REVISION_INDEX_KEY) {
  try {
    const index = JSON.parse(localStorage.getItem(key) || "{}");
    return index && typeof index === "object" && !Array.isArray(index) ? index : {};
  } catch {
    return {};
  }
}

function writeRevisionIndex(index, key = LAW_REVISION_INDEX_KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(index));
  } catch { /* Storage might be unavailable or full */ }
}

function pruneRevisionIndexes(cachedRevisionIds) {
  const latestIndex = readRevisionIndex();
  let latestChanged = false;
  for (const [lawId, revisionId] of Object.entries(latestIndex)) {
    if (typeof revisionId === "string" && !cachedRevisionIds.has(revisionId)) {
      delete latestIndex[lawId];
      latestChanged = true;
    }
  }
  if (latestChanged) writeRevisionIndex(latestIndex);

  const datedIndex = readRevisionIndex(DATED_REVISION_INDEX_KEY);
  let datedChanged = false;
  for (const [lawId, dates] of Object.entries(datedIndex)) {
    if (!dates || typeof dates !== "object" || Array.isArray(dates)) continue;
    let lawChanged = false;
    for (const [date, revisionId] of Object.entries(dates)) {
      if (typeof revisionId === "string" && !cachedRevisionIds.has(revisionId)) {
        delete dates[date];
        lawChanged = true;
      }
    }
    if (lawChanged) {
      if (Object.keys(dates).length === 0) delete datedIndex[lawId];
      datedChanged = true;
    }
  }
  if (datedChanged) writeRevisionIndex(datedIndex, DATED_REVISION_INDEX_KEY);
}

async function pruneIndexesForCachedBodies(cache) {
  const requests = await cache.keys();
  const cachedRevisionIds = new Set();
  for (const request of requests) {
    if (!request.url.startsWith(API)) continue;
    const target = request.url.slice(API.length).split("?")[0];
    try {
      cachedRevisionIds.add(decodeURIComponent(target));
    } catch { /* Ignore malformed cache keys */ }
  }
  pruneRevisionIndexes(cachedRevisionIds);
}

function setIndexedRevision(lawId, asof, revisionId) {
  if (!lawId || !revisionId) return;
  const key = asof ? DATED_REVISION_INDEX_KEY : LAW_REVISION_INDEX_KEY;
  const index = readRevisionIndex(key);
  if (asof) {
    const dates = index[lawId];
    index[lawId] = { ...(dates && typeof dates === "object" ? dates : {}), [asof]: revisionId };
  } else {
    index[lawId] = revisionId;
  }
  writeRevisionIndex(index, key);
}

function lawDataUrl(targetId, asof) {
  const params = new URLSearchParams({
    response_format: "json",
    law_full_text_format: "json",
    json_format: "full"
  });
  if (asof) params.set("asof", asof);
  return API + encodeURIComponent(targetId) + "?" + params;
}

async function findIndexedCachedRevision(cache, lawId, asof) {
  const index = readRevisionIndex(asof ? DATED_REVISION_INDEX_KEY : LAW_REVISION_INDEX_KEY);
  const indexedRevisionId = asof ? index[lawId]?.[asof] : index[lawId];
  if (!indexedRevisionId) return null;
  const cachedResponse = await cache.match(lawDataUrl(indexedRevisionId));
  if (!cachedResponse) return null;
  try {
    return await cachedResponse.json();
  } catch {
    return null;
  }
}

export async function fetchLawData(targetId, asof, { requireCacheWrite = false } = {}) {
  let cache = null;
  const isRevision = targetId.includes("_");

  try {
    if ("caches" in window) {
      cache = await caches.open(CACHE_NAME);
      if (isRevision) {
        const cachedResponse = await cache.match(lawDataUrl(targetId));
        if (cachedResponse) {
          console.log(`Cache hit: ${targetId}`);
          return await cachedResponse.json();
        }
      } else {
        const indexedCached = await findIndexedCachedRevision(cache, targetId, asof);
        if (indexedCached) {
          console.log(`Cache hit: ${indexedCached.revision_info?.law_revision_id || targetId}`);
          return indexedCached;
        }
      }
    }
  } catch (error) {
    console.warn("Failed to read law cache:", error);
  }

  const response = await fetch(lawDataUrl(targetId, isRevision ? null : asof));
  if (!response.ok) throw new Error(`法令APIから本文を取得できませんでした（${response.status}）。`);
  let cacheResponse = null;
  if (cache) {
    try {
      cacheResponse = response.clone();
    } catch (error) {
      console.warn("Failed to prepare law cache:", error);
    }
  }
  const data = await response.json();

  if (requireCacheWrite && cache && !cacheResponse) throw new Error("法令本文をキャッシュできませんでした。");

  if (cacheResponse && data && !data.error && data.law_full_text) {
    const revisionId = data.revision_info?.law_revision_id || (isRevision ? targetId : null);
    if (revisionId) {
      const write = withCacheMutationLock(async () => {
        await cache.put(lawDataUrl(revisionId), cacheResponse);
        if (!isRevision) setIndexedRevision(targetId, asof, revisionId);
      })
        .then(() => true)
        .catch(error => { console.warn("Failed to save law cache:", error); return false; });
      if (requireCacheWrite && !await write) throw new Error("法令本文をキャッシュできませんでした。");
    }
  }

  return data;
}

export async function refreshIndexedRevision(targetId, lawId, asof, currentRevisionId) {
  const params = new URLSearchParams({ law_id: lawId, response_format: "json", omit_current_revision_info: "true" });
  if (asof) params.set("asof", asof);
  const response = await fetch(`${LAWS_API}?${params}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const law = data.laws?.find(item => item.law_info?.law_id === lawId);
  const revision = law?.revision_info;
  const revisionId = revision?.law_revision_id;
  if (!revisionId) throw new Error("指定した法令の改正履歴を確認できませんでした。");

  if (revisionId !== currentRevisionId) {
    const newData = await fetchLawData(revisionId, null, { requireCacheWrite: true });
    if (newData.error || !newData.law_full_text || newData.revision_info?.law_revision_id !== revisionId) {
      throw new Error("法令本文を更新できませんでした。");
    }
  }
  await withCacheMutationLock(async () => {
    if (!("caches" in window)) return;
    const cache = await caches.open(CACHE_NAME);
    if (await cache.match(lawDataUrl(revisionId))) setIndexedRevision(targetId, asof, revisionId);
  });
  return revision;
}

export async function trimUnusedCache() {
  if (!("caches" in window)) return;
  try {
    await withCacheMutationLock(async () => {
      const pinned = readPinnedLaws();
      const history = readViewHistory();
      const index = readRevisionIndex();
      const indexedRevisionIds = RETAINED_LAW_IDS.map(id => index[id]);
      const retainedIds = new Set(
        [...pinned, ...history].map(entry => entry.id)
          .concat(indexedRevisionIds)
          .filter(Boolean)
      );
      const cache = await caches.open(CACHE_NAME);
      const requests = await cache.keys();
      for (const req of requests) {
        if (!req.url.startsWith(API)) continue;
        const target = req.url.slice(API.length).split("?")[0];
        const id = decodeURIComponent(target);
        if (!retainedIds.has(id)) {
          await cache.delete(req);
        }
      }
      await pruneIndexesForCachedBodies(cache);
    });
  } catch { /* Ignore cache trimming errors */ }
}

export async function deleteCachedLawData(revisionId) {
  if (!("caches" in window) || !revisionId) return;
  try {
    await withCacheMutationLock(async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(lawDataUrl(revisionId));
      await pruneIndexesForCachedBodies(cache);
    });
  } catch { /* Ignore cache deletion errors */ }
}


export function readViewHistory() {
  try {
    const history = JSON.parse(localStorage.getItem(VIEW_HISTORY_KEY) || "[]");
    return Array.isArray(history) ? history.filter(entry => entry && typeof entry.id === "string") : [];
  } catch {
    return [];
  }
}

export function readPinnedLaws() {
  try {
    const pinned = JSON.parse(localStorage.getItem(PINNED_LAWS_KEY) || "[]");
    return Array.isArray(pinned) ? pinned.filter(entry => entry && typeof entry.id === "string") : [];
  } catch {
    return [];
  }
}

export function writePinnedLaws(pinned) {
  try {
    localStorage.setItem(PINNED_LAWS_KEY, JSON.stringify(pinned));
  } catch { /* Keep the current page usable when storage is unavailable. */ }
}

export function writeViewHistory(history) {
  try {
    localStorage.setItem(VIEW_HISTORY_KEY, JSON.stringify(history));
  } catch { /* Keep the current page usable when storage is unavailable. */ }
}

export function rememberLaw(id, title) {
  const history = readViewHistory().filter(entry => entry.id !== id);
  history.unshift({ id, title });
  writeViewHistory(history.slice(0, MAX_VIEW_HISTORY));
  if (history.length > MAX_VIEW_HISTORY) {
    trimUnusedCache();
  }
}
