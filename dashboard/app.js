'use strict';
/* Peer-percentile implied-FDV radar — renders window.RADAR (written by main.ts from the
   sealed snapshot). No network, no framework; filter state mirrors into the URL hash so a
   view can be linked or screenshotted exactly. */
const DATA = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'k';
  return '$' + Math.round(n);
}
const pct = (x) => 'p' + Math.round(x * 100);
const signed = (x) => (x === null || x === undefined) ? '—'
  : (x >= 0 ? '+' : '') + x.toFixed(1) + '% / 7d';

const state = { q: '', cat: '', minpct: 0, watch: false, slug: DATA.rows[0].slug };
function readHash() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('q')) state.q = h.get('q');
  if (h.get('cat')) state.cat = h.get('cat');
  if (h.get('minpct')) state.minpct = Number(h.get('minpct')) || 0;
  if (h.get('watch') === '1') state.watch = true;
  if (h.get('detail') && DATA.rows.some((r) => r.slug === h.get('detail'))) state.slug = h.get('detail');
}
function writeHash() {
  const h = new URLSearchParams();
  if (state.q) h.set('q', state.q);
  if (state.cat) h.set('cat', state.cat);
  if (state.minpct) h.set('minpct', String(state.minpct));
  if (state.watch) h.set('watch', '1');
  h.set('detail', state.slug);
  history.replaceState(null, '', '#' + h.toString());
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  return DATA.rows.filter((r) =>
    (!state.cat || r.category === state.cat) &&
    r.tvl_percentile >= state.minpct &&
    (!state.watch || r.watchlist) &&
    (!q || (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
}

function rowHtml(r) {
  const w = Math.max(2, Math.round(r.tvl_percentile * 100));
  return '<li><button type="button" class="row" data-slug="' + esc(r.slug) + '"' +
    ' aria-selected="' + (r.slug === state.slug) + '">' +
    '<span class="rank">' + r.rank + '</span>' +
    '<span class="proto"><b>' + esc(r.name) +
      (r.watchlist ? '<span class="tag">WATCHLIST</span>' : '') + '</b>' +
      '<small>' + esc(r.category) + ' · TVL ' + money(r.tvl_usd) + ' · ' +
      esc(r.chains.slice(0, 2).join(', ')) + '</small></span>' +
    '<span class="pctcell"><span class="pctbar"><i style="width:' + w + '%"></i></span>' +
      '<span class="pctlabel"><span>' + pct(r.tvl_percentile) + ' of ' + r.category_size +
      '</span><span>' + r.peer_count + (r.peer_count===1?' peer':' peers') + ' · w ' + r.category_weight.toFixed(2) + '</span></span></span>' +
    '<span class="value"><b>' + money(r.implied_value_usd) + '</b>' +
      '<small>band ' + money(r.band_p25_usd) + '–' + money(r.band_p75_usd) + '</small></span>' +
    '</button></li>';
}

function detailHtml(r) {
  const pos = Math.round(r.tvl_percentile * 100);
  const changeCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'up' : 'down');
  return '<p class="kicker">Rank #' + r.rank + (r.watchlist ? ' · house watchlist' : ' · early, below the house floor or outside its rule') + '</p>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="sub">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) +
      (r.listed_at ? ' · tracked since ' + esc(r.listed_at) : '') + '</p>' +
    '<div class="ladder" aria-label="Percentile mapping">' +
      '<div class="ladder-row"><span class="lab">TVL standing</span>' +
        '<span class="track"><i style="left:' + pos + '%"></i></span>' +
        '<span class="amt">' + pct(r.tvl_percentile) + '</span></div>' +
      '<div class="ladder-row"><span class="lab">Peer value read</span>' +
        '<span class="track gold"><i style="left:' + pos + '%"></i></span>' +
        '<span class="amt">' + money(r.gross_mapped_usd) + '</span></div>' +
      '<p class="sub" style="margin:8px 0 0">Same percentile, two distributions: TVL among ' +
        r.category_size + ' ' + esc(r.category) + ' protocols, value among tokenized peers (' +
        esc(r.peer_basis) + ').</p></div>' +
    '<dl class="bands">' +
      '<div class="band"><dt>PEER p25</dt><dd>' + money(r.band_p25_usd) + '</dd></div>' +
      '<div class="band mid"><dt>PEER p50</dt><dd>' + money(r.band_p50_usd) + '</dd></div>' +
      '<div class="band"><dt>PEER p75</dt><dd>' + money(r.band_p75_usd) + '</dd></div></dl>' +
    '<div class="equation">' +
      '<div><span>Gross mapped value at ' + pct(r.tvl_percentile) + '</span><b>' + money(r.gross_mapped_usd) + '</b></div>' +
      '<div><span>Haircut — keeps ' + Math.round(r.retained_fraction * 100) + '% (category weight w=' +
        r.category_weight.toFixed(2) + ')</span><b>−' + money(r.gross_mapped_usd - r.implied_value_usd) + '</b></div>' +
      '<div class="total"><span>Implied FDV, ranked</span><b>' + money(r.implied_value_usd) + '</b></div></div>' +
    '<div class="meta-grid">' +
      '<div><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div><span>TVL change</span><b class="' + changeCls + '">' + signed(r.change_7d) + '</b></div>' +
      '<div><span>Category size</span><b>' + r.category_size + ' protocols</b></div>' +
      '<div><span>Tokenized peers</span><b>' + r.peer_count + '</b></div></div>' +
    '<h3>How to farm it</h3><ol class="steps">' +
      r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="sub" style="margin-top:12px">Implied value assumes a future token trades like ' +
    'today\'s peer at the same rank. It does not predict a launch, a date, or an airdrop.</p>';
}

function render() {
  const rows = filtered();
  if (!rows.some((r) => r.slug === state.slug) && rows.length) state.slug = rows[0].slug;
  $('rows').innerHTML = rows.map(rowHtml).join('');
  $('empty').hidden = rows.length > 0;
  $('count').textContent = rows.length + ' of ' + DATA.rows.length + ' pre-token protocols';
  const current = DATA.rows.find((r) => r.slug === state.slug) || rows[0];
  $('detail').innerHTML = current ? detailHtml(current) : '';
  for (const el of document.querySelectorAll('.row')) {
    el.addEventListener('click', () => { state.slug = el.dataset.slug; writeHash(); render(); });
  }
  writeHash();
}

function init() {
  readHash();
  const m = DATA.meta;
  $('facts').innerHTML =
    '<div><dt>Snapshot</dt><dd>' + esc(m.as_of) + '</dd></div>' +
    '<div><dt>Pre-token board</dt><dd>' + m.candidates + '</dd></div>' +
    '<div><dt>Tokenized peers</dt><dd>' + m.peers + '</dd></div>' +
    '<div><dt>Watchlist covered</dt><dd>' + m.watchlist + ' / ' + m.watchlist + '</dd></div>';
  const cats = [...new Set(DATA.rows.map((r) => r.category))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => '<option' + (c === state.cat ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  $('q').value = state.q;
  $('minpct').value = String(state.minpct);
  $('watch').checked = state.watch;
  $('method-list').innerHTML = m.method.map((s) => '<li>' + esc(s) + '</li>').join('');
  $('exclusion-list').innerHTML = m.exclusions.map((s) => '<li>' + esc(s) + '</li>').join('');
  $('fineprint').textContent = 'Source: ' + m.source + ' · house floor $' +
    m.floor_usd.toLocaleString('en-US') + ' · ' + m.protocols +
    ' protocols in snapshot · deterministic, computed offline from the sealed snapshot.';
  $('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
  $('cat').addEventListener('change', (e) => { state.cat = e.target.value; render(); });
  $('minpct').addEventListener('change', (e) => { state.minpct = Number(e.target.value); render(); });
  $('watch').addEventListener('change', (e) => { state.watch = e.target.checked; render(); });
  render();
}
init();
