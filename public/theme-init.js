// Theme before first paint (external file so strict CSP pages can load it).
// Saved choice wins; otherwise follow the system setting, including live changes.
(() => {
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const saved = localStorage.getItem('theme');
    root.dataset.theme = (saved ? saved === 'dark' : media.matches) ? 'dark' : 'light';
  };
  apply();
  media.addEventListener('change', apply);
})();
