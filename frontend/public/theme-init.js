(() => {
  // Apply appearance before the app renders. Keep this same-origin for Tauri's CSP.
  let preference = 'system';
  try {
    preference = localStorage.getItem('bearings:appearance');
  } catch {
    // Storage may be unavailable; use the system appearance.
  }

  const dark = preference === 'dark' || (
    preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches
  );
  document.documentElement.classList.toggle('dark', dark);
})();
