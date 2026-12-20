import {
  REVISION_API,
  deleteCachedLawData,
  rememberLaw,
  refreshIndexedRevision,
} from "./law-data.js";
import { renderLaw, textOf } from "./law-renderer.js";

const status = document.querySelector("#status");
const content = document.querySelector("#content");
const tocPanel = document.querySelector("#toc-panel");
const previousMarkerButton = document.querySelector("#previous-marker");
const nextMarkerButton = document.querySelector("#next-marker");
const markerHistory = [location.hash || "#title"];
let markerHistoryIndex = 0;
let restoringMarker = false;
let deferredContent;

function updateMarkerButtons() {
  previousMarkerButton.disabled = markerHistoryIndex === 0;
  nextMarkerButton.disabled = markerHistoryIndex >= markerHistory.length - 1;
}

function setUrlMarker(hash, { remember = true } = {}) {
  const targetHash = hash || "#title";
  if (location.hash === targetHash) return;
  if (remember) {
    markerHistory.splice(markerHistoryIndex + 1);
    markerHistory.push(targetHash);
    markerHistoryIndex = markerHistory.length - 1;
  }
  history.replaceState(null, "", `${location.pathname}${location.search}${targetHash}`);
  updateMarkerButtons();
}

function scrollToMarker(target, behavior = "auto") {
  if (!target) return;
  deferredContent?.prepareTarget(target);
  target.scrollIntoView({ block: "start", behavior });
}

function navigateToMarker(hash, target, behavior = "auto") {
  setUrlMarker(hash);
  scrollToMarker(target, behavior);
}

function moveInMarkerHistory(offset) {
  const nextIndex = markerHistoryIndex + offset;
  if (nextIndex < 0 || nextIndex >= markerHistory.length) return;
  markerHistoryIndex = nextIndex;
  const targetHash = markerHistory[markerHistoryIndex];
  history.replaceState(null, "", `${location.pathname}${location.search}${targetHash}`);
  updateMarkerButtons();
  restoringMarker = true;
  const target = document.getElementById(decodeURIComponent(targetHash.slice(1)));
  scrollToMarker(target);
  window.addEventListener("scrollend", () => { restoringMarker = false; }, { once: true });
  window.setTimeout(() => { restoringMarker = false; }, 500);
}

previousMarkerButton.addEventListener("click", () => moveInMarkerHistory(-1));
nextMarkerButton.addEventListener("click", () => moveInMarkerHistory(1));

const mobileQuery = window.matchMedia("(max-width: 54rem)");
const mobileBar = document.querySelector("#mobile-bar");
const articleJumpPanel = document.querySelector("#article-jump-panel");
const sheetButtons = [...document.querySelectorAll("#mobile-bar [data-sheet-target]")];
const articleJumpInput = document.querySelector("#article-jump-input");
const keyboardToggle = document.querySelector("#keyboard-toggle");
const searchHitNavs = [...document.querySelectorAll(".search-hit-nav")];

// Numeric keyboard only when explicitly requested; tapping the input itself gives the text keyboard.
keyboardToggle.addEventListener("click", () => {
  if (articleJumpInput.value.trim()) {
    articleJumpInput.form.requestSubmit();
    return;
  }
  articleJumpInput.blur();
  articleJumpInput.inputMode = "decimal";
  articleJumpInput.focus();
});

articleJumpInput.addEventListener("blur", () => {
  articleJumpInput.inputMode = "text";
});

document.addEventListener("input", event => {
  if (event.target !== articleJumpInput) return;
  const value = articleJumpInput.value.trim();
  keyboardToggle.textContent = !value ? "番号" : parseArticleNumber(value) ? "移動" : "検索";
  if (!value) clearArticleSearch();
});

function setSheet(name = "") {
  if (name) document.body.dataset.sheet = name;
  else delete document.body.dataset.sheet;
  sheetButtons.forEach(button => {
    button.setAttribute("aria-expanded", String(button.dataset.sheetTarget === name));
  });
}

function placeArticleJumpPanel() {
  if (mobileQuery.matches) {
    mobileBar.prepend(articleJumpPanel);
  } else {
    document.querySelector("#left-rail").prepend(articleJumpPanel);
    setSheet();
  }
}

function scrollRightPanelTo(target, behavior = "smooth") {
  const scrollArea = document.querySelector("#right-scroll");
  if (!target || !scrollArea) return false;
  scrollArea.scrollTo({
    top: scrollArea.scrollTop + target.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top,
    behavior
  });
  return true;
}

function centerInScrollArea(scrollArea, target, { onlyIfOutside = false } = {}) {
  if (!target) return;
  const areaTop = scrollArea.getBoundingClientRect().top + scrollArea.clientTop;
  const areaHeight = scrollArea.clientHeight;
  const targetRect = target.getBoundingClientRect();
  if (onlyIfOutside && targetRect.top >= areaTop && targetRect.bottom <= areaTop + areaHeight) return;
  scrollArea.scrollTop += targetRect.top - areaTop + (targetRect.height - areaHeight) / 2;
}

document.querySelector("#mobile-bar-nav").addEventListener("click", event => {
  const button = event.target.closest("button[data-sheet-target]");
  if (!button) return;
  const name = button.dataset.sheetTarget;
  if (document.body.dataset.sheet === name) {
    setSheet();
    return;
  }
  setSheet(name);
  if (name === "toc") {
    updateActiveTocItem({ refresh: true });
    centerInScrollArea(tocPanel, activeTocLink);
  } else {
    const scrollArea = document.querySelector("#right-scroll");
    scrollArea.scrollTop = 0;
    if (name === "amendment") centerInScrollArea(scrollArea, document.querySelector("#amendment-list .current-amendment"));
  }
});

document.addEventListener("click", event => {
  if (!document.body.dataset.sheet) return;
  if (event.target.closest("#mobile-bar, #toc-panel, #right-rail")) return;
  setSheet();
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.body.dataset.sheet) setSheet();
});

new ResizeObserver(() => {
  document.documentElement.style.setProperty("--mobile-bar-height", `${mobileBar.offsetHeight}px`);
}).observe(mobileBar);

mobileQuery.addEventListener("change", placeArticleJumpPanel);
placeArticleJumpPanel();

document.querySelector("#toc").addEventListener("click", event => {
  const link = event.target.closest("a.toc-link");
  if (!link) return;
  const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
  if (!target) return;
  event.preventDefault();
  navigateToMarker(link.hash, target);
  if (mobileQuery.matches) setSheet();
});

content.addEventListener("click", event => {
  const heading = event.target.closest("h2, h3, h4, h5, h6");
  const articleHeading = event.target.closest(".article-heading");
  const target = heading?.parentElement || (articleHeading ? articleHeading.closest(".law-article") : null);
  if (!target || !content.contains(target) || !target.id) return;
  navigateToMarker(`#${target.id}`, target, "smooth");
});

function formatRevisionTitle(title, revisionInfo = {}) {
  const date = revisionInfo.amendment_enforcement_date || revisionInfo.amendment_scheduled_enforcement_date;
  return date ? `${title}（${date} 施行）` : title;
}

function articleNumberParts(value) {
  return String(value).split(/[:：\-–—−]/).map(endpoint => endpoint.split("_").map(Number));
}

function compareArticleDistance(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

function nearestArticle(target, articles) {
  const targetParts = articleNumberParts(target)[0];
  const entries = articles.map(article => ({
    article,
    number: article.querySelector("[data-article-number]")?.dataset.articleNumber
  })).filter(entry => entry.number);
  if (!entries.length) return null;
  const exact = entries.find(entry => entry.number === String(target));
  if (exact) return exact.article;
  const containingRange = entries.find(({ number }) => {
    const endpoints = articleNumberParts(number);
    const [start, end] = endpoints;
    return endpoints.length > 1
      && compareArticleDistance(start, targetParts) <= 0
      && compareArticleDistance(targetParts, end) <= 0;
  });
  if (containingRange) return containingRange.article;

  const first = articleNumberParts(entries[0].number)[0];
  const lastEndpoints = articleNumberParts(entries.at(-1).number);
  const last = lastEndpoints.at(-1);
  if (compareArticleDistance(targetParts, first) < 0) return entries[0].article;
  if (compareArticleDistance(targetParts, last) > 0) return entries.at(-1).article;

  let best = null;
  let bestDistance = null;
  entries.forEach(({ article, number }) => {
    const [start, end] = articleNumberParts(number);
    const spansTarget = compareArticleDistance(start, targetParts) <= 0
      && compareArticleDistance(targetParts, end) <= 0;
    const distance = spansTarget
      ? [0]
      : [start, end].map(endpoint => [
        Math.abs((endpoint[0] || 0) - (targetParts[0] || 0)),
        Math.abs((endpoint[1] || 0) - (targetParts[1] || 0)),
        Math.abs((endpoint[2] || 0) - (targetParts[2] || 0))
      ]).sort(compareArticleDistance)[0];
    if (bestDistance === null || compareArticleDistance(distance, bestDistance) < 0) {
      best = article;
      bestDistance = distance;
    }
  });
  return best;
}

const SEARCH_HIT_LIMIT = 999;
const supportsSearchHighlights = typeof Highlight === "function" && "highlights" in CSS;
const articleSearch = { query: "", hits: [], index: -1, capped: false };
let articleSearchSegments = null;

function parseArticleNumber(rawValue) {
  const value = rawValue
    .replace(/[０-９]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    .replace(/[－ー‐‑‒–—−.．,，]/g, "-");
  const match = value.match(/^第?\s*(\d+(?:(?:条の|の|-)\s*\d+)*)\s*(?:条.*)?$/);
  const number = match?.[1].replace(/条の|の|-/g, "_").replace(/\s/g, "");
  return number && /^\d+(?:_\d+)*$/.test(number) ? number : null;
}

// Length-preserving normalization so offsets map 1:1 back to the DOM text.
function normalizeSearchText(value) {
  return value
    .replace(/[\uFF01-\uFF5E]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, " ")
    .replace(/[A-Z]/g, character => character.toLowerCase());
}

// Text nodes grouped per block, so matches can span inline spans (parentheticals, ruby) but not paragraphs.
function buildArticleSearchSegments() {
  const segments = [];
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.data && !node.parentElement?.closest("rt")
      ? NodeFilter.FILTER_ACCEPT
      : NodeFilter.FILTER_REJECT
  });
  let current = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const block = node.parentElement.closest("p, h2, h3, h4, h5, h6, th, td, div, section");
    if (!current || current.block !== block) {
      current = { block, nodes: [], text: "" };
      segments.push(current);
    }
    current.nodes.push({ node, start: current.text.length });
    current.text += normalizeSearchText(node.data);
  }
  return segments;
}

function locateSearchOffset(segment, offset, isEnd) {
  for (let index = segment.nodes.length - 1; index >= 0; index -= 1) {
    const { node, start } = segment.nodes[index];
    if (isEnd ? start < offset : start <= offset) return { node, offset: offset - start };
  }
  return { node: segment.nodes[0].node, offset: 0 };
}

function findArticleSearchHits(query) {
  if (!articleSearchSegments?.length) articleSearchSegments = buildArticleSearchSegments();
  const needle = normalizeSearchText(query);
  const hits = [];
  for (const segment of articleSearchSegments) {
    let from = 0;
    while (true) {
      const at = segment.text.indexOf(needle, from);
      if (at < 0) break;
      const start = locateSearchOffset(segment, at, false);
      const end = locateSearchOffset(segment, at + needle.length, true);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      hits.push(range);
      if (hits.length >= SEARCH_HIT_LIMIT) return { hits, capped: true };
      from = at + needle.length;
    }
  }
  return { hits, capped: false };
}

function paintCurrentSearchHit() {
  if (!supportsSearchHighlights) return;
  const current = articleSearch.hits[articleSearch.index];
  const highlight = current ? new Highlight(current) : new Highlight();
  highlight.priority = 1;
  CSS.highlights.set("article-search-current", highlight);
}

function updateSearchHitNav() {
  const total = articleSearch.hits.length;
  const label = total
    ? `${articleSearch.index + 1} / ${total}${articleSearch.capped ? "+" : ""}件`
    : "結果なし";
  searchHitNavs.forEach(nav => {
    nav.hidden = !articleSearch.query;
    nav.querySelector(".search-hit-count").textContent = label;
    nav.querySelectorAll("[data-search-step]").forEach(button => {
      button.disabled = total === 0;
    });
  });
}

function showCurrentSearchHit() {
  const range = articleSearch.hits[articleSearch.index];
  if (!range) return;
  if (mobileQuery.matches) setSheet();
  updateSearchHitNav(); // first, so the mobile bar has its final height before scrolling
  paintCurrentSearchHit();
  revealSearchHit(range);
}

function revealSearchHit(range) {
  const element = range.startContainer.parentElement;
  const scroller = element?.closest(".law-table-scroll, .law-columns-scroll");
  if (scroller) {
    const hitRect = range.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    if (hitRect.left < scrollerRect.left || hitRect.right > scrollerRect.right) {
      scroller.scrollLeft += hitRect.left - scrollerRect.left - (scrollerRect.width - hitRect.width) / 2;
    }
  }
  const rect = range.getBoundingClientRect();
  const bottomInset = mobileQuery.matches && !mobileBar.hidden ? mobileBar.offsetHeight : 0;
  const visibleHeight = window.innerHeight - bottomInset;
  window.scrollTo({ top: window.scrollY + rect.top - (visibleHeight - rect.height) / 2 });
}

function moveSearchHit(offset) {
  const total = articleSearch.hits.length;
  if (!total) return;
  articleSearch.index = (articleSearch.index + offset + total) % total;
  showCurrentSearchHit();
}

function clearArticleSearch() {
  Object.assign(articleSearch, { query: "", hits: [], index: -1, capped: false });
  if (supportsSearchHighlights) {
    CSS.highlights.delete("article-search-hit");
    CSS.highlights.delete("article-search-current");
  }
  updateSearchHitNav();
}

function startArticleSearch(query) {
  if (query === articleSearch.query && articleSearch.hits.length) {
    moveSearchHit(1);
    return;
  }
  deferredContent?.finish();
  const { hits, capped } = findArticleSearchHits(query);
  Object.assign(articleSearch, { query, hits, capped, index: -1 });
  if (supportsSearchHighlights) CSS.highlights.set("article-search-hit", new Highlight(...hits));
  if (!hits.length) {
    paintCurrentSearchHit();
    updateSearchHitNav();
    return;
  }
  // Start from the first hit at or below the current scroll position.
  const firstVisible = hits.findIndex(range => range.getBoundingClientRect().top >= 0);
  articleSearch.index = Math.max(0, firstVisible);
  showCurrentSearchHit();
}

document.querySelector("#article-jump").addEventListener("submit", event => {
  event.preventDefault();
  const rawValue = articleJumpInput.value.trim();
  if (mobileQuery.matches) articleJumpInput.blur();
  if (!rawValue) {
    clearArticleSearch();
    return;
  }
  const number = parseArticleNumber(rawValue);
  const mainArticles = [...content.querySelectorAll(".law-main-provision .law-article")];
  const articles = mainArticles.length ? mainArticles : [...content.querySelectorAll(".law-article")];
  const article = number ? nearestArticle(number, articles) : null;
  if (article) {
    articleJumpInput.value = "";
    articleJumpInput.dispatchEvent(new Event("input", { bubbles: true }));
    clearArticleSearch();
    navigateToMarker(`#${article.id}`, article);
  } else {
    startArticleSearch(rawValue);
  }
});

articleJumpInput.addEventListener("keydown", event => {
  if (event.key !== "Enter" || !event.shiftKey || event.isComposing) return;
  if (!articleSearch.query || articleSearch.query !== articleJumpInput.value.trim()) return;
  event.preventDefault();
  moveSearchHit(-1);
});

searchHitNavs.forEach(nav => nav.addEventListener("click", event => {
  const step = event.target.closest("[data-search-step]");
  if (step) {
    moveSearchHit(Number(step.dataset.searchStep));
    return;
  }
  if (event.target.closest("[data-search-close]")) {
    articleJumpInput.value = "";
    articleJumpInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
}));

document.addEventListener("keydown", event => {
  if (event.altKey) return;
  const modifier = event.ctrlKey || event.metaKey;
  const interactive = event.target.closest("input, textarea, select, button, a, [contenteditable='true']");
  const findKey = modifier && !event.shiftKey && event.key.toLowerCase() === "f";
  if (findKey && document.activeElement === articleJumpInput) {
    deferredContent?.finish();
    return;
  }
  if (findKey || (!modifier && event.key === "/" && !interactive)) {
    event.preventDefault();
    articleJumpInput.focus();
    articleJumpInput.select();
    return;
  }
  if (modifier || event.shiftKey || interactive) return;
  const searchStep = { j: 1, k: -1 }[event.key];
  if (searchStep && articleSearch.hits.length) {
    event.preventDefault();
    moveSearchHit(searchStep);
    return;
  }
  const offset = ["h", "ArrowLeft"].includes(event.key) ? -1
    : ["l", "ArrowRight"].includes(event.key) ? 1
      : 0;
  if (!offset) return;
  event.preventDefault();
  moveInMarkerHistory(offset);
});

function renderMetadata(data) {
  const law = data.law_info || {};
  const revision = data.revision_info || {};
  const statuses = {
    CurrentEnforced: "施行中",
    UnEnforced: "未施行",
    PreviousEnforced: "過去に施行",
    Repeal: "廃止"
  };
  const lawTypes = {
    Constitution: "憲法", Act: "法律", CabinetOrder: "政令", ImperialOrder: "勅令",
    MinisterialOrdinance: "府省令", Rule: "規則", Misc: "その他"
  };
  const eras = { Meiji: "明治", Taisho: "大正", Showa: "昭和", Heisei: "平成", Reiwa: "令和" };
  const amendmentTypes = { "1": "新規制定", "3": "被改正", "8": "廃止" };
  const repealStatuses = {
    Repeal: "廃止", Expire: "失効", LossOfEffectiveness: "効力喪失"
  };
  const lawTitle = revision.law_title || "";
  const titleWithKana = lawTitle && revision.law_title_kana
    ? `${lawTitle}（${revision.law_title_kana}）`
    : lawTitle || revision.law_title_kana;
  const formatUpdated = value => {
    if (!value) return value;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const parts = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    const part = type => parts.find(entry => entry.type === type)?.value || "";
    return `${part("year")}年${part("month")}月${part("day")}日 ${part("hour")}:${part("minute")}:${part("second")}`;
  };
  const fields = [
    ["法令種別", lawTypes[law.law_type] || law.law_type || revision.law_type],
    ["分野", revision.category],
    ["法令名", titleWithKana],
    ["法令番号", law.law_num],
    ["法令ID", law.law_id, law.law_id ? `https://laws.e-gov.go.jp/law/${encodeURIComponent(law.law_id)}` : null],
    ["公布日", law.promulgation_date
      ? `${law.promulgation_date}${law.law_num_era && law.law_num_year != null
        ? `（${eras[law.law_num_era] || law.law_num_era}${law.law_num_year}年）`
        : ""}`
      : null],
    ["改正情報", "", null, true],
    ["改正法令名", revision.amendment_law_title],
    ["改正法令番号", revision.amendment_law_num],
    ["改正履歴ID", revision.law_revision_id, law.law_id && revision.law_revision_id
      ? `https://laws.e-gov.go.jp/law/${encodeURIComponent(law.law_id)}/${encodeURIComponent(revision.law_revision_id.slice(law.law_id.length + 1))}`
      : null],
    ["改正種別", amendmentTypes[String(revision.amendment_type)] || revision.amendment_type],
    ["改正公布日", revision.amendment_promulgate_date],
    ["施行日", revision.amendment_enforcement_date],
    ["施行予定日", revision.amendment_scheduled_enforcement_date],
    ["施行期日の注記", revision.amendment_enforcement_comment],
    ["施行状況", statuses[revision.current_revision_status] || revision.current_revision_status],
    ...(revision.repeal_status && revision.repeal_status !== "None" ? [
      ["廃止状況", repealStatuses[revision.repeal_status] || revision.repeal_status],
      ["廃止後も効力を有する", revision.remain_in_force == null ? null : revision.remain_in_force ? "はい" : "いいえ"]
    ] : []),
    ["", "", null, true],
    ["データ更新日時", formatUpdated(revision.updated)]
  ];
  const list = document.querySelector("#metadata-list");
  fields.forEach(([label, value, href, section]) => {
    if (section) {
      const sectionRow = document.createElement("div");
      sectionRow.className = "metadata-section-row";
      list.append(sectionRow);
      return;
    }
    if (value == null || value === "") return;
    const row = document.createElement("div");
    row.className = "metadata-row";
    if (label === "施行状況" && value !== "施行中") row.classList.add("metadata-status-not-current");
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    if (href) {
      const link = document.createElement("a");
      link.href = href;
      link.target = "_blank";
      link.setAttribute("aria-label", `${label}をe-Gov法令検索で開く`);
      link.append(document.createTextNode(String(value)));
      const marker = document.createElement("span");
      marker.className = "external-link-mark";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = " ↗";
      link.append(marker);
      description.append(link);
    } else {
      description.textContent = String(value);
    }
    row.append(term, description);
    list.append(row);
  });
  if (list.childElementCount) {
    document.querySelector("#metadata-panel").hidden = false;
    document.querySelector("#right-rail").hidden = false;
    document.querySelector("#layout").classList.add("has-metadata");
  }
}

document.querySelector("#right-nav").addEventListener("click", event => {
  const link = event.target.closest("a[href^='#']");
  if (!link) return;
  if (scrollRightPanelTo(document.querySelector(link.getAttribute("href")))) event.preventDefault();
});

const RIGHT_RAIL_COLLAPSED_KEY = "law-right-rail-collapsed";
const rightRailToggle = document.querySelector("#right-rail-toggle");

function readRightRailCollapsed() {
  try {
    return localStorage.getItem(RIGHT_RAIL_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function applyRightRailCollapsed(collapsed) {
  document.querySelector("#layout").classList.toggle("right-rail-collapsed", collapsed);
  rightRailToggle.textContent = collapsed ? "◀\uFE0E" : "▶\uFE0E";
  rightRailToggle.setAttribute("aria-expanded", String(!collapsed));
  rightRailToggle.setAttribute("aria-label", collapsed ? "法令情報・改正一覧を開く" : "法令情報・改正一覧をたたむ");
}

rightRailToggle.addEventListener("click", () => {
  const collapsed = !document.querySelector("#layout").classList.contains("right-rail-collapsed");
  applyRightRailCollapsed(collapsed);
  try {
    localStorage.setItem(RIGHT_RAIL_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch { /* Keep the current page usable when storage is unavailable. */ }
  // 本文の幅が変わり見出しの高さも変わり得るので、目次の現在位置を再計算する
  refreshTocLayout();
});

applyRightRailCollapsed(readRightRailCollapsed());

async function loadAmendmentHistory(lawId, currentRevisionId, currentRevisionStatus, checkStatus) {
  const panel = document.querySelector("#amendment-panel");
  const list = document.querySelector("#amendment-list");
  document.querySelector("#right-rail").hidden = false;
  document.querySelector("#layout").classList.add("has-metadata");
  try {
    const response = await fetch(`${REVISION_API}${encodeURIComponent(lawId)}?response_format=json`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const revisions = data.revisions || [];

    // 表示中の revision の施行状況を、revision API の値と比較する
    const displayedRevision = revisions.find(r => r.law_revision_id === currentRevisionId);
    const apiStatus = displayedRevision?.current_revision_status;
    if (checkStatus && currentRevisionId && apiStatus && apiStatus !== currentRevisionStatus) {
      setTimeout(async () => {
        if (!confirm("施行状況の更新が見つかりました。再読み込みして最新の情報を表示しますか？")) return;
        await deleteCachedLawData(currentRevisionId);
        location.reload();
      }, 100);
    }

    revisions.forEach(revision => {
      const item = document.createElement("li");
      const isCurrent = revision.law_revision_id === currentRevisionId;
      const isEnforced = revision.current_revision_status === "CurrentEnforced";
      if (isCurrent) {
        item.classList.add("current-amendment");
        item.setAttribute("aria-current", "true");
      }
      if (isEnforced) item.classList.add("enforced-amendment");
      const date = revision.amendment_enforcement_date || revision.amendment_scheduled_enforcement_date || revision.amendment_promulgate_date;
      if (date) {
        const time = document.createElement("time");
        time.dateTime = date;
        time.textContent = date;
        item.append(time);
      }
      if (isCurrent || isEnforced) {
        const current = document.createElement("span");
        current.className = "revision-status";
        current.textContent = `${date ? "・" : ""}${isEnforced ? "施行中" : "表示中"}`;
        item.append(current);
      }
      const title = document.createElement(isCurrent ? "span" : "a");
      title.className = "amendment-title";
      title.textContent = revision.amendment_law_title || "改正法令名なし";
      if (!isCurrent) title.href = `?${new URLSearchParams({ id: revision.law_revision_id })}`;
      item.append(title);
      list.append(item);
    });
    if (!list.childElementCount) {
      const empty = document.createElement("li");
      empty.textContent = "改正履歴はありません。";
      list.append(empty);
    }
    if (document.body.dataset.sheet === "amendment") {
      centerInScrollArea(document.querySelector("#right-scroll"), list.querySelector(".current-amendment"));
    }
  } catch {
    const error = document.createElement("li");
    error.textContent = "改正履歴を取得できませんでした。";
    list.append(error);
  }
}

let tocEntries = [];
let tocIsInDocumentOrder = true;
let activeTocLink = null;
let threshold = -1;

function indexTocEntries() {
  tocEntries = [...tocPanel.querySelectorAll("#toc-list .toc-link")].map(link => ({
    link,
    target: document.getElementById(decodeURIComponent(link.hash.slice(1))),
  })).filter(entry => entry.target);
  tocIsInDocumentOrder = tocEntries.every(({ target }, index) =>
    index === 0 || !(tocEntries[index - 1].target.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING)
  );
}

function updateTocThreshold() {
  const heading = content.querySelector("h3");
  if (!heading) return;
  const topOffset = parseFloat(getComputedStyle(heading).top) || 0;
  threshold = heading.getBoundingClientRect().height + 2 * topOffset;
  content.style.setProperty("--scroll-margin-offset", `${threshold}px`);
}

function refreshTocLayout() {
  updateTocThreshold();
  updateActiveTocItem({ refresh: true });
}

function findActiveTocLink() {
  const cutoff = threshold + 2;
  if (!tocIsInDocumentOrder) {
    // Preserve the first-heading-below cutoff when a document orders entries differently.
    const firstBelow = tocEntries.findIndex(({ target }) => target.getBoundingClientRect().top > cutoff);
    return tocEntries[(firstBelow === -1 ? tocEntries.length : firstBelow) - 1]?.link ?? null;
  }

  let first = 0;
  let end = tocEntries.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (tocEntries[middle].target.getBoundingClientRect().top <= cutoff) first = middle + 1;
    else end = middle;
  }
  return tocEntries[first - 1]?.link ?? null;
}

function isTocVisible() {
  return tocEntries.length > 0 && (!mobileQuery.matches || document.body.dataset.sheet === "toc");
}

function updateActiveTocItem({ refresh = false } = {}) {
  if (!isTocVisible()) return;
  const active = findActiveTocLink();
  if (active !== activeTocLink) {
    activeTocLink?.removeAttribute("aria-current");
    active?.setAttribute("aria-current", "location");
    activeTocLink = active;
  } else if (!refresh) {
    return;
  }
  if (!active) return;

  const linkRect = active.getBoundingClientRect();
  const numberRect = active.querySelector(".toc-number")?.getBoundingClientRect();
  const heading = active.querySelector(".toc-heading");
  let headingRight = null;
  if (heading && active.closest(".toc-supplementary-provision")) {
    const range = document.createRange();
    range.selectNodeContents(heading);
    const textRects = [...range.getClientRects()];
    if (textRects.length) headingRight = Math.max(...textRects.map(rect => rect.right));
  }
  if (!mobileQuery.matches) centerInScrollArea(tocPanel, active, { onlyIfOutside: true });
  active.style.setProperty("--toc-active-line-left", `${numberRect ? numberRect.left - linkRect.left : 0}px`);
  active.style.setProperty("--toc-active-line-right", `${headingRight === null ? 0 : linkRect.right - headingRight}px`);
}

let tocScrollFrame = 0;
window.addEventListener("scroll", () => {
  if (tocScrollFrame || !isTocVisible()) return;
  tocScrollFrame = requestAnimationFrame(() => {
    tocScrollFrame = 0;
    updateActiveTocItem();
  });
}, { passive: true });
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(refreshTocLayout, 250);
});
window.addEventListener("beforeprint", () => deferredContent?.finish());

export async function openLawReader(lawId, pendingLawData, setPageMetadata, asof) {
  const homeLink = document.querySelector("#home-link");
  homeLink.href = location.pathname;
  homeLink.hidden = false;
  document.querySelector("#mobile-home-link").href = location.pathname;
  mobileBar.hidden = false;
  try {
    const data = await pendingLawData;
    if (data.error || !data.law_full_text) throw new Error(data.error?.message || "法令が見つかりませんでした。法令IDや法令番号を確認してください。");
    const title = data.revision_info?.law_title || data.law_full_text?.children?.[0]?.children?.[0] || "法令条文";
    const plainTitle = typeof title === "string" ? title : textOf(title);
    const revisionId = data.revision_info?.law_revision_id || lawId;
    const historyTitle = formatRevisionTitle(plainTitle, data.revision_info);
    rememberLaw(revisionId, historyTitle);
    setPageMetadata(`${plainTitle} | いつでも法令閲覧`, `${plainTitle}の条文、法令情報、改正履歴を掲載しています。パソコン、スマホ、アプリに対応しています。出典：e-Gov法令検索。`);
    document.querySelector("#title").textContent = plainTitle;
    renderMetadata(data);
    if (data.law_info?.law_id) {
      const isRevision = lawId.includes("_");
      loadAmendmentHistory(
        data.law_info.law_id,
        data.revision_info?.law_revision_id,
        data.revision_info?.current_revision_status,
        isRevision
      );
      if (!isRevision && data.revision_info?.law_revision_id) {
        refreshIndexedRevision(lawId, data.law_info.law_id, asof, revisionId).then(revision => {
          if (revision.law_revision_id !== revisionId) {
            if (confirm("表示する改正履歴の更新が見つかりました。再読み込みしますか？")) location.reload();
          } else if (revision.current_revision_status && revision.current_revision_status !== data.revision_info?.current_revision_status) {
            if (confirm("施行状況の更新が見つかりました。再読み込みして最新の情報を表示しますか？")) {
              deleteCachedLawData(revisionId).then(() => location.reload());
            }
          }
        }).catch(error => console.warn("Failed to check law revision:", error));
      }
    }
    deferredContent = renderLaw(data.law_full_text, data.law_info?.law_num || "", content, {
      deferLargeTables: true,
      deferArticles: true,
    });
    indexTocEntries();
    status.hidden = true;
    content.hidden = false;
    const target = decodeURIComponent(location.hash.slice(1));
    requestAnimationFrame(() => {
      updateTocThreshold();
      if (target) scrollToMarker(document.getElementById(target));
      updateActiveTocItem();
      deferredContent.start();
    });
  } catch (error) {
    status.classList.add("error");
    status.textContent = `${error.message} 時間をおいて再読み込みしてください。`;
  }
}
