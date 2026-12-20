import { setupTheme, setupSearchRevision } from "./js/settings.js";

setupTheme();
setupSearchRevision();

function setPageMetadata(title, description) {
  document.title = title;
  document.querySelector('meta[name="description"]').content = description;
  document.querySelector('meta[property="og:title"]').content = title;
  document.querySelector('meta[property="og:description"]').content = description;
  const currentUrl = `${location.origin}${location.pathname}${location.search}`;
  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.append(canonical);
  }
  canonical.href = currentUrl;
  let ogUrl = document.querySelector('meta[property="og:url"]');
  if (!ogUrl) {
    ogUrl = document.createElement("meta");
    ogUrl.setAttribute("property", "og:url");
    document.head.append(ogUrl);
  }
  ogUrl.content = currentUrl;
}

async function start() {
  const params = new URLSearchParams(location.search);
  const lawId = params.get("id");
  try {
    if (lawId) {
      const pendingLawData = import("./js/law-data.js").then(({ fetchLawData }) => fetchLawData(lawId, params.get("asof")));
      // The reader displays errors, including failures that occur before it finishes loading.
      pendingLawData.catch(() => {});
      const { openLawReader } = await import("./js/law-reader.js");
      await openLawReader(lawId, pendingLawData, setPageMetadata, params.get("asof"));
    } else {
      const { openLawSearch } = await import("./js/law-search.js");
      openLawSearch(params, setPageMetadata);
    }
  } catch (error) {
    console.error(error);
    const status = document.querySelector("#status");
    status.hidden = false;
    status.classList.add("error");
    status.textContent = "画面を読み込めませんでした。時間をおいて再読み込みしてください。";
  }
}

start();
