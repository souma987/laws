const THEME_KEY = "laws-theme";
const VALID_THEMES = ["system", "light", "dark"];
const SEARCH_REVISION_KEY = "laws-search-revision";

export function setupSearchRevision() {
  const radios = document.querySelectorAll('input[name="search-revision"]');
  const date = document.getElementById("search-asof");
  const popularLinks = document.querySelectorAll("#popular-laws a");
  const originalHrefs = Array.from(popularLinks, link => link.getAttribute("href"));
  try {
    const saved = JSON.parse(localStorage.getItem(SEARCH_REVISION_KEY));
    if (saved?.mode === "date") radios.forEach(radio => { radio.checked = radio.value === "date"; });
    if (typeof saved?.date === "string") date.value = saved.date;
  } catch (_) { /* Use the default when storage is unavailable. */ }

  function update() {
    const enabled = getSearchRevisionMode() === "date";
    date.disabled = !enabled;
    date.required = enabled;
    popularLinks.forEach((link, index) => {
      const params = new URLSearchParams(originalHrefs[index].slice(1));
      if (enabled && date.value) params.set("asof", date.value);
      link.setAttribute("href", `?${params}`);
    });
  }
  function save() {
    update();
    try {
      localStorage.setItem(SEARCH_REVISION_KEY, JSON.stringify({ mode: getSearchRevisionMode(), date: date.value }));
    } catch (_) { /* Keep the selection for this page. */ }
  }
  radios.forEach(radio => radio.addEventListener("change", save));
  date.addEventListener("input", update);
  date.addEventListener("change", save);
  popularLinks.forEach(link => link.addEventListener("click", event => {
    if (!date.checkValidity()) {
      event.preventDefault();
      document.getElementById("settings").open = true;
      date.reportValidity();
    }
  }));
  update();
}

export function getSearchAsOf() {
  return getSearchRevisionMode() === "date"
    ? document.getElementById("search-asof").value : "";
}

export function isSearchDateMode() {
  return getSearchRevisionMode() === "date";
}

function getSearchRevisionMode() {
  return document.querySelector('input[name="search-revision"]:checked')?.value || "current";
}

export function setupTheme() {
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  const select = document.getElementById("theme-select");
  let theme = "system";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (VALID_THEMES.includes(saved)) theme = saved;
  } catch (_) { /* Use the system setting when storage is unavailable. */ }

  function applyTheme() {
    document.documentElement.dataset.theme = theme === "system"
      ? (systemTheme.matches ? "dark" : "light") : theme;
    select.value = theme;
  }

  applyTheme();
  systemTheme.addEventListener("change", applyTheme);
  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_KEY && event.key !== null) return;
    theme = VALID_THEMES.includes(event.newValue) ? event.newValue : "system";
    applyTheme();
  });
  select.addEventListener("change", () => {
    theme = select.value;
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) { /* Keep the selection for this page. */ }
    applyTheme();
  });
}
