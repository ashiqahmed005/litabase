(() => {
  try {
    const saved = localStorage.getItem('litabase:theme');
    const theme = saved === 'light' || saved === 'dark'
      ? saved
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#12181c' : '#f5f7f8');
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();
