// Runs before first paint so the right theme never flashes.
let saved;
try {
  saved = localStorage.getItem("arfl-theme");
} catch {
  /* storage can be blocked; the system theme applies */
}
document.documentElement.dataset.theme = saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
