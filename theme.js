// Apply the saved theme (or the system preference) before the page paints.
// Kept in its own file because Chrome extensions do not allow inline scripts.
document.documentElement.dataset.theme =
  localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
