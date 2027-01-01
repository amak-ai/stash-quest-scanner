// Plain script, so that it still runs when app.js cannot start: a file is missing, the browser is too old,
// or the browser mixes old and new files just after an update.
window.addEventListener('error', function (e) {
  var s = document.getElementById('status');
  if (!s || s.textContent !== 'Loading item data...') return;
  s.textContent = 'The page could not start. Reload it with Ctrl+F5. If that does not help, use a current version of Chrome, Edge or Firefox.';
  s.className = 'bad';
}, true);
