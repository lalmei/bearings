(() => {
  // Apply appearance before the app renders. Keep this same-origin for Tauri's CSP.
  let preference = 'system';
  try {
    preference = localStorage.getItem('bearings:appearance');
  } catch {
    // Storage may be unavailable; use the system appearance.
  }

  if (!['light', 'dark', 'contrast', 'soft'].includes(preference)) preference = 'system';
  const dark = preference === 'dark' || preference === 'contrast' ||
    (preference === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.appearance = preference;
})();
