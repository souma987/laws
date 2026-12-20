const API = "https://laws.e-gov.go.jp/api/2/law_data/";
export const REVISION_API = "https://laws.e-gov.go.jp/api/2/law_revisions/";
const CACHE_NAME = "law-text-cache-v1";
const LAW_REVISION_INDEX_KEY = "law-latest-revision-index";
const VIEW_HISTORY_KEY = "law-view-history";
const PINNED_LAWS_KEY = "law-pinned-laws";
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

function readRevisionIndex() {
  try {
    const index = JSON.parse(localStorage.getItem(LAW_REVISION_INDEX_KEY) || "{}");
    return index && typeof index === "object" ? index : {};
  } catch {
    return {};
  }
}

function writeRevisionIndex(index) {
  try {
    localStorage.setItem(LAW_REVISION_INDEX_KEY, JSON.stringify(index));
  } catch { /* Storage might be unavailable or full */ }
}

export function setIndexedLatestRevision(lawId, revisionId) {
  if (!lawId || !revisionId) return;
  const index = readRevisionIndex();
  index[lawId] = revisionId;
  writeRevisionIndex(index);
}

function lawDataUrl(targetId) {
  return API + encodeURIComponent(targetId) + "?" + new URLSearchParams({
    response_format: "json",
    law_full_text_format: "json",
    json_format: "full"
  });
}

function getRevisionEnforcementDate(revisionInfo) {
  return revisionInfo?.amendment_enforcement_date || "";
}

function getTodayString() {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const part = type => parts.find(p => p.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function isEnforcedRevision(revisionInfo, today = getTodayString()) {
  const date = getRevisionEnforcementDate(revisionInfo);
  return Boolean(date && date <= today);
}

export function findLatestRevision(revisions) {
  const today = getTodayString();
  const validRevisions = (revisions || []).filter(r => isEnforcedRevision(r, today));
  if (!validRevisions.length) return revisions?.[0] || null;
  return validRevisions.reduce((latest, current) => {
    const latestDate = getRevisionEnforcementDate(latest);
    const currentDate = getRevisionEnforcementDate(current);
    if (!latestDate || currentDate > latestDate) return current;
    if (currentDate === latestDate && (current.law_revision_id || "") > (latest.law_revision_id || "")) {
      return current;
    }
    return latest;
  }, validRevisions[0]);
}

async function findLatestCachedRevision(lawId) {
  if (!("caches" in window)) return null;
  const cache = await caches.open(CACHE_NAME);
  const index = readRevisionIndex();
  const indexedRevisionId = index[lawId];
  if (!indexedRevisionId) return null;
  const cachedResponse = await cache.match(lawDataUrl(indexedRevisionId));
  if (!cachedResponse) return null;
  try {
    return await cachedResponse.json();
  } catch {
    return null;
  }
}

export async function fetchLawData(targetId) {
  const cacheAvailable = "caches" in window;
  const cache = cacheAvailable ? await caches.open(CACHE_NAME) : null;
  const isRevision = targetId.includes("_");

  if (cache) {
    if (isRevision) {
      const cachedResponse = await cache.match(lawDataUrl(targetId));
      if (cachedResponse) {
        console.log(`Cache hit: ${targetId}`);
        return await cachedResponse.json();
      }
    } else {
      const latestCached = await findLatestCachedRevision(targetId);
      if (latestCached) {
        console.log(`Cache hit: ${latestCached.revision_info?.law_revision_id || targetId}`);
        return latestCached;
      }
    }
  }

  const response = await fetch(lawDataUrl(targetId));
  if (!response.ok) throw new Error(`法令APIから本文を取得できませんでした（${response.status}）。`);
  const data = await response.json();

  if (cache && data && !data.error && data.law_full_text) {
    const revisionId = data.revision_info?.law_revision_id || (isRevision ? targetId : null);
    if (revisionId) {
      await cache.put(lawDataUrl(revisionId), new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" }
      }));
    }
  }

  return data;
}

export async function trimUnusedCache() {
  if (!("caches" in window)) return;
  try {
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
  } catch { /* Ignore cache trimming errors */ }
}

export async function deleteCachedLawData(revisionId) {
  if (!("caches" in window) || !revisionId) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(lawDataUrl(revisionId));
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
