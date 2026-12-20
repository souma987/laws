import {
  MAX_VIEW_HISTORY,
  readPinnedLaws,
  readViewHistory,
  trimUnusedCache,
  writePinnedLaws,
  writeViewHistory,
} from "./law-data.js";
import { getSearchAsOf } from "./settings.js";

const SEARCH_API = "https://laws.e-gov.go.jp/api/2/laws";
const SEARCH_LIMIT = 100;

function makeLawLink(entry) {
  const link = document.createElement("a");
  link.href = `?${new URLSearchParams({ id: entry.id })}`;
  link.textContent = entry.title || entry.id;
  return link;
}

function makeDeleteButton(entry, onDelete, label, buttonText = "削除") {
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = buttonText;
  remove.setAttribute("aria-label", `${entry.title || entry.id}を${label}から${buttonText}`);
  remove.addEventListener("click", onDelete);
  return remove;
}
function makeMoveButton(entry, label, direction, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.setAttribute("aria-label", `${entry.title || entry.id}を固定一覧内で${direction}へ移動`);
  button.addEventListener("click", onClick);
  return button;
}

function makeLawListActions(...buttons) {
  const actions = document.createElement("span");
  actions.className = "law-list-actions";
  actions.append(...buttons);
  return actions;
}

function renderViewHistory() {
  const list = document.querySelector("#view-history-list");
  if (!list) return;
  const pinnedList = document.querySelector("#pinned-laws-list");
  const pinnedSection = document.querySelector("#pinned-laws");
  const pinned = readPinnedLaws();
  const pinnedIds = new Set(pinned.map(entry => entry.id));
  pinnedList.replaceChildren();
  for (let index = 0; index < pinned.length; index++) {
    const entry = pinned[index];
    const item = document.createElement("li");
    const content = document.createElement("div");
    content.className = "law-item-content";

    const buttons = [];
    if (index > 0) {
      buttons.push(makeMoveButton(entry, "▲", "上", () => {
        if (index <= 0) return;
        const nextPinned = [...readPinnedLaws()];
        [nextPinned[index - 1], nextPinned[index]] = [nextPinned[index], nextPinned[index - 1]];
        writePinnedLaws(nextPinned);
        renderViewHistory();
      }));
    }

    buttons.push(makeDeleteButton(entry, () => {
      writePinnedLaws(readPinnedLaws().filter(item => item.id !== entry.id));
      renderViewHistory();
    }, "固定一覧", "解除"));
    content.append(
      makeLawLink(entry),
      makeLawListActions(...buttons),
    )
    item.append(content);
    pinnedList.append(item);
  }
  pinnedSection.hidden = pinned.length === 0;
  list.replaceChildren();
  for (const entry of readViewHistory().filter(entry => !pinnedIds.has(entry.id)).slice(0, MAX_VIEW_HISTORY)) {
    const item = document.createElement("li");
    const content = document.createElement("div");
    content.className = "law-item-content";
    const remove = makeDeleteButton(entry, () => {
      writeViewHistory(readViewHistory().filter(item => item.id !== entry.id));
      trimUnusedCache();
      renderViewHistory();
    }, "閲覧履歴");
    const pin = document.createElement("button");
    pin.type = "button";
    pin.textContent = "固定";
    pin.setAttribute("aria-label", `${entry.title || entry.id}を固定`);
    pin.addEventListener("click", () => {
      const nextPinned = readPinnedLaws().filter(item => item.id !== entry.id);
      nextPinned.push(entry);
      writePinnedLaws(nextPinned);
      renderViewHistory();
    });
    content.append(makeLawLink(entry), makeLawListActions(pin, remove));
    item.append(content);
    list.append(item);
  }
  document.querySelector("#view-history").hidden = list.childElementCount === 0 && pinned.length === 0;
}

async function fetchLaws(field, query, asof) {
  const params = new URLSearchParams({
    [field]: query,
    limit: String(SEARCH_LIMIT),
    offset: "0",
    response_format: "json",
  });
  if (asof) params.set("asof", asof);
  const response = await fetch(`${SEARCH_API}?${params}`);
  if (!response.ok) throw new Error(`検索に失敗しました（${response.status}）。`);
  const data = await response.json();
  return {
    laws: data?.laws || [],
    total: data?.total_count ?? (data?.laws || []).length,
  };
}

function getLawId(law) {
  return law.law_info?.law_id || law.law_id || law.revision_info?.law_revision_id;
}

function resetSearchView() {
  document.querySelector("#search-results").replaceChildren();
  document.querySelector("#search-status").textContent = "";
  renderViewHistory();
}

function clearSearch() {
  resetSearchView();
  document.querySelector("#search-query").value = "";
  const url = new URL(location.href);
  if (url.searchParams.has("search")) {
    url.searchParams.delete("search");
    history.pushState(null, "", url);
  }
}

function showStatus(message) {
  const searchStatus = document.querySelector("#search-status");
  searchStatus.textContent = message;
  const clearLink = document.createElement("a");
  clearLink.href = "#";
  clearLink.textContent = "結果をクリア";
  clearLink.addEventListener("click", (event) => {
    event.preventDefault();
    clearSearch();
  });
  searchStatus.append(" ", clearLink);
}

function validateSearchRevision() {
  if (document.querySelector("#search-revision-select").value === "date" && !document.querySelector("#search-asof").checkValidity()) {
    document.querySelector("#settings").open = true;
    document.querySelector("#search-asof").reportValidity();
    return false;
  }
  return true;
}

async function runSearch(query) {
  if (!validateSearchRevision()) return;
  const asof = getSearchAsOf();
  const searchStatus = document.querySelector("#search-status");
  const results = document.querySelector("#search-results");
  results.replaceChildren();
  searchStatus.textContent = "検索しています…";

  const outcomes = await Promise.allSettled([
    fetchLaws("law_title", query, asof),
    fetchLaws("law_num", query, asof),
  ]);

  const succeeded = outcomes.filter((o) => o.status === "fulfilled").map((o) => o.value);
  if (!succeeded.length) {
    showStatus(`${outcomes[0].reason?.message ?? "検索に失敗しました。"} 時間をおいて再試行してください。`);
    return;
  }

  // 法令IDで重複を除きながら結合（法令名での検索結果を先に表示）
  const merged = new Map();
  for (const { laws } of succeeded) {
    for (const law of laws) {
      const id = getLawId(law);
      if (id && !merged.has(id)) merged.set(id, law);
    }
  }
  const laws = [...merged.values()];

  if (!laws.length) {
    showStatus("該当する法令はありません。");
    return;
  }

  // APIが返した総数を合計し、取得済みの結果の中で見つかった重複分を引く
  const fetchedCount = succeeded.reduce((sum, { laws }) => sum + laws.length, 0);
  const duplicateCount = fetchedCount - laws.length;
  const totalSum = succeeded.reduce((sum, { total }) => sum + total, 0);
  const estimatedTotal = totalSum - duplicateCount;

  const truncated = succeeded.some(({ total }) => total > SEARCH_LIMIT);
  const partialFailure = succeeded.length < outcomes.length;

  let message = truncated
    ? `約${estimatedTotal.toLocaleString()}件の法令が見つかりました（${laws.length}件を表示しています）。`
    : `${laws.length.toLocaleString()}件の法令が見つかりました。`;
  if (partialFailure) message += "（一部の検索に失敗したため、結果が不完全な可能性があります）";
  showStatus(message);

  document.querySelector("#view-history").hidden = true;
  for (const law of laws) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    const id = getLawId(law);
    const revisionId = asof && law.revision_info?.law_revision_id;
    const linkParams = new URLSearchParams({ id: revisionId || id });
    if (asof && !revisionId) linkParams.set("asof", asof);
    link.href = `?${linkParams}`;
    link.textContent =
      law.revision_info?.law_title || law.law_title || law.law_info?.law_num || law.law_num || id;
    item.append(link);
    const number = law.law_info?.law_num || law.law_num;
    if (number) {
      const detail = document.createElement("span");
      detail.textContent = `（${number}）`;
      item.append(detail);
    }
    results.append(item);
  }
}

function directLawUrl(query) {
  if (!/^[A-Za-z0-9]{15}/.test(query)) return null;
  const params = new URLSearchParams({ id: query.toUpperCase() });
  const asof = getSearchAsOf();
  if (asof && !query.includes("_")) params.set("asof", asof);
  return `?${params}`;
}

export function openLawSearch(params, setPageMetadata) {
  setPageMetadata("法令検索 | いつでも法令閲覧", "法令名や法令番号から日本の法令を検索し、条文と改正履歴を確認できます。パソコン、スマホ、アプリに対応しています。");
  renderViewHistory();

  document.querySelector("#law-search").addEventListener("submit", async event => {
    event.preventDefault();
    const query = document.querySelector("#search-query").value.trim();
    if (!query) return;
    if (!validateSearchRevision()) return;
    const lawUrl = directLawUrl(query);
    if (lawUrl) {
      location.href = lawUrl;
      return;
    }
    const url = new URL(location.href);
    url.search = new URLSearchParams({ search: query }).toString();
    url.hash = "";
    history.pushState(null, "", url);
    await runSearch(query);
  });

  const initialSearch = params.get("search");
  if (initialSearch) {
    if (validateSearchRevision()) {
      const lawUrl = directLawUrl(initialSearch);
      if (lawUrl) {
        location.replace(lawUrl);
        return;
      }
      document.querySelector("#search-query").value = initialSearch;
      runSearch(initialSearch);
    }
  }

  window.addEventListener("popstate", () => {
    const query = new URLSearchParams(location.search).get("search") || "";
    document.querySelector("#search-query").value = query;
    if (query) runSearch(query);
    else resetSearchView();
  });
}
