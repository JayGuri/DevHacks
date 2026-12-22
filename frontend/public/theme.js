// Runs before first paint so a saved theme never flashes.
try {
  const saved = localStorage.getItem("arfl-theme");
  if (saved) document.documentElement.dataset.theme = saved;
} catch {
  /* storage can be blocked; the system theme applies */
}
