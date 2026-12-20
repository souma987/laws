const THEME_KEY = "laws-theme";
const VALID_THEMES = ["system", "light", "dark"];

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
