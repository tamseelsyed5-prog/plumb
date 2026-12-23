// Runs before the first paint. A separate file, so the page needs no inline script.
(() => {
  // The theme this person has chosen. A page that shows the demo inside its own has set one already.
  const root = document.documentElement;
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('plumb.settings') || '{}').state || {};
  } catch {
    // Private windows can refuse storage. The defaults are fine.
  }
  const theme = root.dataset.theme || saved.theme;
  const light =
    theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  root.dataset.theme = light ? 'light' : 'dark';
  root.dataset.price = saved.priceColors || 'default';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#ffffff' : '#0f1011');

  // The code of the page at this address, so that it does not have to wait for the app to ask for it.
  const list = JSON.parse(document.getElementById('page-files')?.textContent || 'null');
  if (!list) return;
  const path = location.pathname.replace(/\/$/, '') || '/';
  const [now = [], soon = []] = list.pages[path] || list.pages[path.slice(0, path.lastIndexOf('/'))] || [];
  for (const i of [...now, ...soon]) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = new URL(`assets/${list.files[i]}`, document.currentScript.src).href;
    if (soon.includes(i)) link.fetchPriority = 'low';
    document.head.append(link);
  }
})();
