'use strict';
const $ = id => document.getElementById(id);
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (/^https:\/\//i.test(u || '') ? u : '');
const STATUSES = ['New', 'Contacted', 'Replied', 'Customer', 'Archived'];

let leads = [];
let results = [];
let source = 'all';
let settings = {};

const HINTS = {
  all: 'Searches Mastodon, Bluesky and Reddit at once and merges the best matches. Telegram needs channel names, so pick it separately.',
  mastodon: 'Searches public hashtags. Keywords become hashtags, e.g. "memecoin solana".',
  reddit: 'Searches public Reddit posts. Reddit sometimes blocks cloud servers; if so, use another source.',
  bluesky: 'Searches public Bluesky posts by keyword.',
  telegram: 'Enter public channel names, e.g. @channelname. Reads the public web preview only.',
};

/* ---------- helpers ---------- */
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.id);
  toast.id = setTimeout(() => t.classList.remove('show'), 2400);
}
async function api(path, opt = {}) {
  const key = localStorage.getItem('qla_key') || '';
  const r = await fetch('/api' + path, { ...opt, headers: { 'content-type': 'application/json', ...(key ? { 'x-app-key': key } : {}), ...(opt.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) {
    const k = prompt('Enter your access key');
    if (k) {
      localStorage.setItem('qla_key', k);
      return api(path, opt);
    }
  }
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
const ago = iso => {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
};
const scoreClass = n => (n >= 55 ? 'hi' : n >= 30 ? 'mid' : '');
const topicTag = t => (t ? `<span class="tag ${esc(t)}">${esc(t)}</span>` : '');

/* ---------- routing ---------- */
function route() {
  const tab = (location.hash || '#home').slice(1);
  const name = ['home', 'finder', 'leads', 'settings'].includes(tab) ? tab : 'home';
  document.querySelectorAll('.tab').forEach(s => (s.hidden = s.id !== 'tab-' + name));
  document.querySelectorAll('[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === name));
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

/* ---------- data ---------- */
async function loadLeads() {
  leads = await api('/leads');
  renderHome();
  renderLeads();
}
async function loadSettings() {
  settings = await api('/settings');
  $('sName').value = settings.app_name || '';
  $('sPitch').value = settings.pitch || '';
  $('sLink').value = settings.link || '';
}

/* ---------- home ---------- */
function leadCard(x, extra = '') {
  return `<article class="lead click" data-open="${esc(x.id)}">
    <div class="lead-top">
      <div><div class="lead-name">${esc(x.handle || x.name)}</div><div class="lead-sub">${esc(x.platform || x.source || 'Manual')} · ${ago(x.created_at)}</div></div>
      ${x.score ? `<span class="score ${scoreClass(x.score)}">${x.score}</span>` : ''}
    </div>
    ${x.snippet ? `<p>${esc(x.snippet)}</p>` : x.notes ? `<p>${esc(x.notes)}</p>` : ''}
    <div class="tags">${topicTag(x.topic)}<span class="tag s-${esc(x.status)}">${esc(x.status)}</span></div>${extra}
  </article>`;
}
function renderHome() {
  const c = s => leads.filter(x => x.status === s).length;
  $('sTotal').textContent = leads.length;
  $('sNew').textContent = c('New');
  $('sContacted').textContent = c('Contacted');
  $('sReplied').textContent = c('Replied');
  const hot = leads.filter(x => x.status === 'New').sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 5);
  $('hot').innerHTML = hot.length ? hot.map(x => leadCard(x)).join('') : '<div class="empty">No leads yet. Run a search in the Finder.</div>';
}

/* ---------- finder ---------- */
function setSource(s) {
  source = s;
  document.querySelectorAll('#sourceChips .chip').forEach(c => c.classList.toggle('on', c.dataset.source === s));
  $('sourceHint').textContent = HINTS[s];
  $('q').placeholder = s === 'telegram' ? '@channelname' : 'Keywords, e.g. memecoin solana';
  $('presets').hidden = s === 'telegram';
}
$('sourceChips').onclick = e => e.target.dataset.source && setSource(e.target.dataset.source);
$('presets').onclick = e => {
  if (e.target.dataset.q) {
    $('q').value = e.target.dataset.q;
    $('finderForm').requestSubmit();
  }
};

function resultCard(x, i) {
  return `<article class="lead">
    <div class="lead-top">
      <div><div class="lead-name">${esc(x.handle)}</div><div class="lead-sub">${esc(x.platform)}${x.context ? ' · ' + esc(x.context) : ''} · ${ago(x.created)}</div></div>
      <span class="score ${scoreClass(x.score)}">${x.score}</span>
    </div>
    <p>${esc(x.text)}</p>
    <div class="tags">${topicTag(x.topic)}</div>
    <div class="lead-actions">
      ${x.saved ? '<span class="saved">✓ Saved</span>' : `<button class="btn" data-save="${i}">Save lead</button>`}
      ${safeUrl(x.url) ? `<a class="btn" href="${esc(x.url)}" target="_blank" rel="noopener">Open post ↗</a>` : ''}
    </div>
  </article>`;
}
function renderResults() {
  $('results').innerHTML = results.length ? results.map(resultCard).join('') : '';
  $('finderBar').hidden = !results.length;
  $('resultCount').textContent = `${results.length} posts · ${results.filter(r => !r.saved && r.score >= 30).length} good matches`;
}
$('finderForm').onsubmit = async e => {
  e.preventDefault();
  const st = $('finderStatus');
  $('go').disabled = true;
  st.hidden = false;
  st.className = 'status';
  st.textContent = 'Searching…';
  results = [];
  renderResults();
  const t0 = Date.now();
  window.Crawler.start($('crawler'), $('q').value, source === 'all' ? 'All sources' : source);
  try {
    const d = await api('/finder', { method: 'POST', body: JSON.stringify({ source, q: $('q').value }) });
    results = d.items;
    st.hidden = true;
    if (results.length) {
      window.Crawler.feed(results);
      await new Promise(r => setTimeout(r, Math.max(2500, 4000 - (Date.now() - t0))));
    }
    if (!results.length) {
      st.hidden = false;
      st.textContent = 'No posts found. Try different keywords.';
    }
    renderResults();
  } catch (err) {
    st.className = 'status err';
    st.textContent = err.message;
  }
  window.Crawler.stop();
  $('go').disabled = false;
};
async function saveItems(items) {
  if (!items.length) return toast('Nothing new to save');
  try {
    const d = await api('/finder/save', { method: 'POST', body: JSON.stringify({ items }) });
    items.forEach(i => (i.saved = true));
    renderResults();
    await loadLeads();
    toast(`${d.added} saved${d.skipped ? ', ' + d.skipped + ' already saved' : ''}`);
  } catch (err) {
    toast(err.message);
  }
}
$('results').onclick = e => {
  const i = e.target.dataset.save;
  if (i !== undefined) saveItems([results[i]]);
};
$('saveTop').onclick = () => saveItems(results.filter(r => !r.saved && r.score >= 30).slice(0, 25));

/* ---------- leads list ---------- */
function renderLeads() {
  const q = $('search').value.toLowerCase();
  const f = $('filter').value;
  const rows = leads.filter(x => (f === 'all' || x.status === f) && [x.name, x.handle, x.snippet, x.notes, x.platform, x.topic].join(' ').toLowerCase().includes(q));
  $('leadList').innerHTML = rows.length ? rows.map(x => leadCard(x)).join('') : '<div class="empty">No leads here yet.</div>';
}
$('search').oninput = renderLeads;
$('filter').onchange = renderLeads;
document.addEventListener('click', e => {
  const card = e.target.closest('[data-open]');
  if (card) openLead(leads.find(x => x.id === card.dataset.open));
});

/* ---------- lead dialog ---------- */
function openLead(x) {
  const isNew = !x;
  x = x || {};
  $('leadId').value = x.id || '';
  $('dialogTitle').textContent = isNew ? 'Add lead' : 'Lead';
  $('leadName').value = x.handle || x.name || '';
  $('leadStatus').value = x.status || 'New';
  $('leadNotes').value = x.notes || '';
  $('leadReply').value = x.reply_draft || '';
  $('deleteLead').hidden = isNew;
  $('replyBox').hidden = isNew;
  const link = safeUrl(x.url);
  $('openPost').hidden = !link;
  if (link) $('openPost').href = link;
  $('leadMeta').innerHTML = isNew ? '' : [x.platform && `<div><b>${esc(x.platform)}</b>${x.topic ? ' · ' + esc(x.topic) : ''}${x.score ? ' · score ' + x.score : ''}</div>`, x.snippet && `<div>${esc(x.snippet)}</div>`, x.contacted_at && `<div class="lead-sub">Contacted ${ago(x.contacted_at)}</div>`].filter(Boolean).join('');
  $('leadDialog').showModal();
}
$('addLead').onclick = () => openLead();
$('leadForm').onsubmit = async e => {
  if (e.submitter?.value === 'cancel') return;
  e.preventDefault();
  const id = $('leadId').value;
  const old = leads.find(v => v.id === id) || {};
  const body = { ...old, name: $('leadName').value.trim(), status: $('leadStatus').value, notes: $('leadNotes').value, reply_draft: $('leadReply').value };
  try {
    if (id) await api('/leads/' + id, { method: 'PUT', body: JSON.stringify(body) });
    else await api('/leads', { method: 'POST', body: JSON.stringify({ name: body.name, status: body.status, notes: body.notes, source: 'Manual' }) });
    $('leadDialog').close();
    await loadLeads();
    toast('Saved');
  } catch (err) {
    toast(err.message);
  }
};
$('deleteLead').onclick = async () => {
  const id = $('leadId').value;
  if (!id || !confirm('Delete this lead?')) return;
  try {
    await api('/leads/' + id, { method: 'DELETE' });
    $('leadDialog').close();
    await loadLeads();
    toast('Deleted');
  } catch (err) {
    toast(err.message);
  }
};
$('genReply').onclick = async () => {
  const id = $('leadId').value;
  const b = $('genReply');
  b.disabled = true;
  b.textContent = 'Writing…';
  try {
    const d = await api(`/leads/${id}/reply`, { method: 'POST', body: JSON.stringify({ tone: $('tone').value }) });
    $('leadReply').value = d.reply;
    const l = leads.find(v => v.id === id);
    if (l) l.reply_draft = d.reply;
  } catch (err) {
    toast(err.message);
  }
  b.disabled = false;
  b.textContent = 'Generate';
};
$('copyReply').onclick = async () => {
  const t = $('leadReply').value;
  if (!t) return toast('Generate a reply first');
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    $('leadReply').select();
    document.execCommand('copy');
  }
  toast('Copied. Open the post and paste it.');
};

/* ---------- CSV ---------- */
function download(text, name, type) {
  const a = document.createElement('a');
  const u = URL.createObjectURL(new Blob([text], { type }));
  a.href = u;
  a.download = name;
  a.click();
  URL.revokeObjectURL(u);
}
$('export').onclick = () => {
  const cols = ['handle', 'platform', 'topic', 'status', 'score', 'url', 'snippet', 'notes'];
  const cell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = [cols.join(','), ...leads.map(x => cols.map(c => cell(x[c] || (c === 'handle' ? x.name : ''))).join(','))].join('\n');
  download(csv, 'quantum-leads.csv', 'text/csv');
};
function parseCsvLine(s) {
  const out = [];
  let v = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"' && s[i + 1] === '"' && q) {
      v += '"';
      i++;
    } else if (s[i] === '"') q = !q;
    else if (s[i] === ',' && !q) {
      out.push(v);
      v = '';
    } else v += s[i];
  }
  out.push(v);
  return out;
}
$('import').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const lines = (await f.text()).split(/\r?\n/).filter(Boolean);
  const h = parseCsvLine(lines.shift() || '').map(x => x.trim().toLowerCase());
  let n = 0;
  for (const line of lines) {
    const a = parseCsvLine(line);
    const get = (...k) => a[h.findIndex(v => k.includes(v))] || '';
    const name = get('handle', 'name', 'full name');
    if (!name) continue;
    try {
      await api('/leads', { method: 'POST', body: JSON.stringify({ name, handle: get('handle'), platform: get('platform'), topic: get('topic'), url: get('url'), snippet: get('snippet'), notes: get('notes'), status: STATUSES.includes(get('status')) ? get('status') : 'New', source: get('platform', 'source') || 'CSV import', score: Number(get('score')) || 0 }) });
      n++;
    } catch {}
  }
  e.target.value = '';
  await loadLeads();
  toast(`${n} imported`);
};

/* ---------- settings ---------- */
$('saveSettings').onclick = async () => {
  try {
    await api('/settings', { method: 'PUT', body: JSON.stringify({ app_name: $('sName').value, pitch: $('sPitch').value, link: $('sLink').value }) });
    toast('Settings saved');
  } catch (err) {
    toast(err.message);
  }
};

/* ---------- install ---------- */
let installEvt;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEvt = e;
  $('installApp').hidden = false;
});
$('installApp').onclick = async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $('installApp').hidden = true;
};

/* ---------- start ---------- */
setSource('all');
route();
fetch('/api/health')
  .then(r => r.json())
  .then(h => ($('health').textContent = `Online · database ${h.database ? 'connected' : 'missing'} · AI replies ${h.ai ? 'on' : 'off (templates used)'}${h.locked ? ' · access key required' : ''}`))
  .catch(() => ($('health').textContent = 'Offline'));
Promise.all([loadLeads(), loadSettings()]).catch(e => toast(e.message));
