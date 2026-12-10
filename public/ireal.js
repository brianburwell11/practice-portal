// The share page for an iReal Pro chart: the song travels in the address
// after the #, as an irealb:// link without its scheme, so nothing is stored.
(function () {
  var raw = location.hash.slice(1);
  var open = document.getElementById('open');
  var title = document.getElementById('title');
  if (!raw) {
    title.textContent = 'No chart in this link';
    document.getElementById('note').textContent = 'The link may have been cut short. Ask for it again.';
    open.hidden = true;
    return;
  }
  open.href = 'irealb://' + raw;
  try {
    var name = decodeURIComponent(raw).split('=')[0];
    if (name) {
      title.textContent = name;
      document.title = '\u201c' + name + '\u201d Chord Chart for iReal Pro';
    }
  } catch (e) { /* a mangled link still gets the button */ }
})();
