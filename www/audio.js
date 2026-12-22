'use strict';
/* ============ Ljud: Spotify-styrning och högtalarvolym ============ */
{
const $a = s => document.querySelector(s);
const REDIRECT = 'natkoll-spotify://callback';
const SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing';
const KEY = 'natkoll.spotify';
const demo = !isNative;

let auth = loadAuth();
let player = null, devices = [], casts = [], pollTimer = null, castTimer = null, busy = false;

function loadAuth() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function saveAuth() { try { localStorage.setItem(KEY, JSON.stringify(auth)); } catch {} }
const clientId = () => (auth.clientId || window.SPOTIFY_CLIENT_ID || '').trim();

/* ---------- Inloggning (PKCE) ---------- */
function b64url(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function login() {
  const note = $a('#sp-login-note');
  if (!clientId()) { note.textContent = 'Fyll i Client ID under Spotify-inställningar längst ner först.'; $a('.adv').open = true; return; }
  if (demo) { auth.access = 'demo'; auth.expires = Date.now() + 36e5; saveAuth(); render(); refresh(); return; }
  try {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
    const url = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: clientId(), response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES,
      code_challenge_method: 'S256', code_challenge: challenge, state
    });
    const r = await NetScan.spotifyAuth({ url, scheme: 'natkoll-spotify' });
    const back = new URL(r.url.replace('natkoll-spotify://', 'https://x/'));
    if (back.searchParams.get('error')) throw new Error('Spotify svarade: ' + back.searchParams.get('error'));
    if (back.searchParams.get('state') !== state) throw new Error('Svaret från Spotify stämde inte.');
    await tokenRequest({ grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: verifier });
    note.textContent = '';
    render(); refresh();
  } catch (e) { note.textContent = e.message || String(e); }
}
async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), ...params })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error_description || d.error || 'Inloggningen misslyckades (' + r.status + ').');
  auth.access = d.access_token; auth.expires = Date.now() + (d.expires_in - 60) * 1000;
  if (d.refresh_token) auth.refresh = d.refresh_token;
  saveAuth();
}
async function token() {
  if (auth.access && Date.now() < auth.expires) return auth.access;
  if (!auth.refresh) throw new Error('Logga in igen.');
  await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh });
  return auth.access;
}
function logout() { auth = { clientId: auth.clientId }; saveAuth(); player = null; devices = []; render(); }
const loggedIn = () => !!(auth.refresh || (demo && auth.access));

/* ---------- Spotify Web API ---------- */
async function sp(path, method = 'GET', body) {
  if (demo) return demoApi(path, method, body);
  let t = await token();
  const go = () => fetch('https://api.spotify.com/v1' + path, { method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  let r = await go();
  if (r.status === 401 && auth.refresh) { auth.expires = 0; t = await token(); r = await go(); }
  if (r.status === 204 || r.status === 202) return null;
  const txt = await r.text(); let d = null; try { d = txt ? JSON.parse(txt) : null; } catch {}
  if (!r.ok) {
    const msg = d?.error?.message || txt || r.status;
    if (r.status === 404) throw new Error('Ingen aktiv enhet. Välj en högtalare under Spela på.');
    if (r.status === 403) throw new Error('Spotify nekade: ' + msg);
    throw new Error(String(msg));
  }
  return d;
}

async function refresh() {
  if (!loggedIn() || busy) return;
  try {
    const [p, dv] = await Promise.all([sp('/me/player'), sp('/me/player/devices')]);
    player = p; devices = dv?.devices || [];
    render();
  } catch (e) { flash(e.message); if (/Logga in/.test(e.message)) logout(); }
}
async function act(fn, after = 600) {
  busy = true;
  try { await fn(); } catch (e) { flash(e.message || String(e)); }
  busy = false;
  setTimeout(refresh, after);
}

/* ---------- Rendering ---------- */
const DEV_ICON = { Speaker: 'speaker', CastAudio: 'speaker', CastVideo: 'tv', TV: 'tv', Computer: 'laptop', Smartphone: 'phone', Tablet: 'phone', AVR: 'speaker', STB: 'tv', GameConsole: 'game' };
const DEV_TYPE = { Speaker: 'Högtalare', CastAudio: 'Cast-högtalare', CastVideo: 'Cast-enhet', TV: 'Tv', Computer: 'Dator', Smartphone: 'Mobil', Tablet: 'Surfplatta', AVR: 'Förstärkare', STB: 'Tv-box', GameConsole: 'Spelkonsol' };
function render() {
  const on = loggedIn();
  $a('#sp-login').hidden = on;
  $a('#sp-player').hidden = !on;
  $a('#sp-dev-wrap').hidden = !on;
  $a('#sp-logout').hidden = !on;
  $a('#sp-client').value = clientId();
  if (!on) return;
  const item = player?.item, playing = !!player?.is_playing;
  $a('#np-title').textContent = item?.name || 'Inget spelas';
  $a('#np-artist').textContent = item ? (item.artists || item.show && [item.show] || []).map(a => a.name).join(', ') : 'Starta musik i Spotify eller välj en högtalare nedan.';
  $a('#np-dev').textContent = player?.device ? 'Spelar på ' + player.device.name : '';
  const img = item?.album?.images?.[1]?.url || item?.album?.images?.[0]?.url || item?.images?.[0]?.url;
  $a('#np-art').style.backgroundImage = img && /^https:\/\//.test(img) ? `url("${img.replace(/"/g, '')}")` : '';
  $a('#np-play-i').innerHTML = playing ? '<path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z"/>' : '<path d="M7 4v16l13-8z"/>';
  $a('#np-play').setAttribute('aria-label', playing ? 'Pausa' : 'Spela');
  if (!volDragging) { const v = player?.device?.volume_percent; $a('#np-vol').value = v ?? 0; $a('#np-vol').disabled = v == null; $a('#np-vol-v').textContent = v != null ? v + ' %' : '–'; }

  if (casts.length && !document.activeElement?.dataset?.vol) renderCasts();
  $a('#sp-dev-n').textContent = devices.length || '';
  $a('#sp-devices').innerHTML = devices.length ? devices.map(d => `
    <li class="dev${d.is_active ? ' active' : ''}" data-dev="${esc(d.id)}">
      <div class="ico">${svgIcon(DEV_ICON[d.type] || 'speaker')}</div>
      <div class="dev-main"><div class="dev-name">${esc(d.name)}${d.is_active ? '<span class="tag you">Spelar</span>' : ''}</div>
      <div class="dev-sub">${esc(DEV_TYPE[d.type] || d.type)}${d.volume_percent != null ? ', volym ' + d.volume_percent + ' %' : ''}${d.is_restricted ? ', kan inte styras' : ''}</div></div>
      <div class="chev">›</div></li>`).join('')
    : '<li class="dev"><div class="dev-main"><div class="dev-sub">Spotify ser inga enheter just nu. Öppna Spotify-appen en gång, så dyker de upp.</div></div></li>';
}

function renderCasts() {
  $a('#cast-n').textContent = casts.length || '';
  if (!casts.length) { $a('#cast-list').innerHTML = '<li class="dev"><div class="dev-main"><div class="dev-sub">Inga Google Cast-högtalare hittades.</div></div></li>'; return; }
  $a('#cast-list').innerHTML = casts.map((c, i) => {
    const lvl = c.level != null ? Math.round(c.level * 100) : null;
    const status = c.error ? 'Svarar inte' : [c.isGroup ? 'Grupp' : prettyModelA(c.model), c.app && c.app !== 'Backdrop' ? c.app + (c.statusText ? ': ' + c.statusText : '') : ''].filter(Boolean).join(', ');
    return `<li class="spk" data-i="${i}">
      <div class="spk-top"><div class="ico">${svgIcon(c.isGroup ? 'house' : 'speaker')}</div>
        <div class="dev-main"><div class="dev-name">${esc(c.name)}${spDeviceFor(c)?.is_active ? '<span class="tag you">Spelar</span>' : ''}</div><div class="dev-sub">${esc(status || c.host)}</div></div>
        ${loggedIn() && !spDeviceFor(c)?.is_active ? `<button class="btn sm play-here" data-play="${i}">Spela här</button>` : ''}</div>
      <div class="spk-vol"><button class="mute${c.muted ? ' on' : ''}" data-mute="${i}" aria-label="${c.muted ? 'Slå på ljudet' : 'Stäng av ljudet'}">${svgIcon(c.muted ? 'mute' : 'volume')}</button>
        <input type="range" min="0" max="100" step="1" value="${lvl ?? 0}" data-vol="${i}" ${lvl == null ? 'disabled' : ''} aria-label="Volym ${esc(c.name)}"><b>${lvl != null ? lvl + ' %' : '–'}</b></div>
    </li>`;
  }).join('');
}
const prettyModelA = m => m && m !== 'Google Cast Group' ? m : '';

/* ---------- Cast-högtalare ---------- */
async function findCasts() {
  $a('#cast-refresh').disabled = true;
  try {
    const r = await NetScan.castDevices({ timeoutMs: 2500 });
    const old = new Map(casts.map(c => [c.id, c]));
    casts = (r.devices || []).map(d => ({ ...old.get(d.id), ...d })).sort((a, b) => (b.isGroup - a.isGroup) || a.name.localeCompare(b.name, 'sv'));
    renderCasts();
    await Promise.all(casts.map(c => castStatus(c)));
    renderCasts();
  } catch (e) { flash(e.message || String(e)); }
  $a('#cast-refresh').disabled = false;
}
async function castStatus(c) {
  try { Object.assign(c, await NetScan.castStatus({ host: c.host, port: c.port }), { error: false }); } catch { c.error = true; }
}
const volTimers = {};
function castSetVolume(c, level, muted) {
  clearTimeout(volTimers[c.id]);
  volTimers[c.id] = setTimeout(async () => {
    try { Object.assign(c, await NetScan.castVolume({ host: c.host, port: c.port, ...(level != null ? { level } : {}), ...(muted != null ? { muted } : {}) })); }
    catch (e) { flash(c.name + ': ' + (e.message || e)); }
    if (muted != null) renderCasts();
  }, 180);
}

/* ---------- Händelser ---------- */
let volDragging = false;
$a('#sp-login-btn').addEventListener('click', login);
$a('#sp-logout').addEventListener('click', logout);
$a('#sp-client').addEventListener('change', e => { auth.clientId = e.target.value.trim(); saveAuth(); });
$a('#np-play').addEventListener('click', () => act(() => sp(player?.is_playing ? '/me/player/pause' : '/me/player/play', 'PUT')));
$a('#np-next').addEventListener('click', () => act(() => sp('/me/player/next', 'POST'), 900));
$a('#np-prev').addEventListener('click', () => act(() => sp('/me/player/previous', 'POST'), 900));
$a('#np-vol').addEventListener('input', e => { volDragging = true; $a('#np-vol-v').textContent = e.target.value + ' %'; });
$a('#np-vol').addEventListener('change', e => { volDragging = false; act(() => sp('/me/player/volume?volume_percent=' + (+e.target.value), 'PUT'), 400); });
$a('#sp-devices').addEventListener('click', e => {
  const li = e.target.closest('[data-dev]'); if (!li) return;
  const d = devices.find(x => x.id === li.dataset.dev); if (!d || d.is_active) return;
  li.querySelector('.dev-sub').textContent = 'Flyttar musiken hit …';
  act(() => sp('/me/player', 'PUT', { device_ids: [d.id], play: true }), 1200);
});
$a('#cast-list').addEventListener('input', e => {
  const i = e.target.dataset.vol; if (i == null) return;
  e.target.nextElementSibling.textContent = e.target.value + ' %';
  castSetVolume(casts[i], e.target.value / 100);
});
// Spotify-enheten med samma namn som Cast-högtalaren, om Spotify känner till den
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
function spDeviceFor(c) { return devices.find(d => norm(d.name) === norm(c.name)); }
function explainCast(c) {
  $a('#cast-help').hidden = false;
  $a('#cast-help-name').textContent = c.name;
  $a('#cast-help').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$a('#cast-list').addEventListener('click', e => {
  const p = e.target.closest('[data-play]');
  if (p) {
    const c = casts[p.dataset.play], d = spDeviceFor(c);
    if (d) { p.textContent = 'Flyttar …'; p.disabled = true; act(() => sp('/me/player', 'PUT', { device_ids: [d.id], play: true }), 1500); }
    else explainCast(c);
    return;
  }
  const b = e.target.closest('[data-mute]'); if (!b) return;
  const c = casts[b.dataset.mute]; c.muted = !c.muted; renderCasts(); castSetVolume(c, null, c.muted);
});
$a('#cast-refresh').addEventListener('click', findCasts);
$a('#airplay-btn').addEventListener('click', async () => { try { await NetScan.airplayPicker(); } catch (e) { flash(e.message || String(e)); } });

function flash(msg) {
  let el = $a('#audio-flash');
  if (!el) { el = document.createElement('div'); el.id = 'audio-flash'; el.className = 'flash'; document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 3500);
}

/* Uppdatera bara när fliken visas */
function onShow() {
  render();
  clearInterval(pollTimer); pollTimer = setInterval(() => { if (!document.hidden && $a('#view-audio').classList.contains('active')) refresh(); }, 4000);
  refresh();
  if (!casts.length) findCasts();
  clearInterval(castTimer); castTimer = setInterval(() => { if (!document.hidden && $a('#view-audio').classList.contains('active')) Promise.all(casts.map(castStatus)).then(() => { if (!document.activeElement?.dataset?.vol) renderCasts(); }); }, 10000);
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => { if (t.dataset.view === 'audio') onShow(); else { clearInterval(pollTimer); clearInterval(castTimer); } }));
document.querySelectorAll('#view-audio [data-icon]').forEach(el => { el.innerHTML = svgIcon(el.dataset.icon); });
render();

/* ---------- Låtsasdata i webbläsaren ---------- */
const demoState = {
  is_playing: true, item: { name: 'Sommarnatt', artists: [{ name: 'Exempelbandet' }], album: { images: [] } },
  devices: [
    { id: 'g1', name: 'Alla högtalare', type: 'CastAudio', volume_percent: 45, is_active: true },
    { id: 's1', name: 'Ultra Slim Soundbar', type: 'CastVideo', volume_percent: 30, is_active: false },
    { id: 'm1', name: 'Marshall Vardagsrum', type: 'Speaker', volume_percent: 40, is_active: false },
    { id: 'p1', name: 'Henriks iPhone', type: 'Smartphone', volume_percent: 100, is_active: false }
  ]
};
async function demoApi(path, method, body) {
  await new Promise(r => setTimeout(r, 150));
  const st = demoState, active = st.devices.find(d => d.is_active);
  if (path === '/me/player') { if (method === 'PUT') st.devices.forEach(d => d.is_active = d.id === body.device_ids[0]); return { is_playing: st.is_playing, item: st.item, device: st.devices.find(d => d.is_active) }; }
  if (path === '/me/player/devices') return { devices: st.devices };
  if (path.endsWith('/pause')) st.is_playing = false;
  if (path.endsWith('/play')) st.is_playing = true;
  if (path.startsWith('/me/player/volume')) active.volume_percent = +new URLSearchParams(path.split('?')[1]).get('volume_percent');
  if (path.endsWith('/next')) st.item = { ...st.item, name: 'Nästa låt' };
  return null;
}
if (demo && !NetScan.castDevices) {
  const sp = [{ id: 'c1', name: 'Alla högtalare', host: '192.168.0.175', port: 32051, isGroup: true, model: 'Google Cast Group', level: .45, muted: false, app: 'Spotify', statusText: 'Sommarnatt' },
    { id: 'c2', name: 'Ultra Slim Soundbar', host: '192.168.0.169', port: 8009, isGroup: false, model: 'Samsung Soundbar', level: .3, muted: false },
    { id: 'c3', name: 'Marshall Vardagsrum', host: '192.168.0.171', port: 8009, isGroup: false, model: 'Stanmore III', level: .4, muted: false, app: 'Spotify', statusText: 'Sommarnatt' }];
  NetScan.castDevices = async () => ({ devices: sp.map(({ level, muted, app, statusText, ...d }) => d) });
  NetScan.castStatus = async ({ host }) => { const d = sp.find(x => x.host === host); return { level: d.level, muted: d.muted, app: d.app, statusText: d.statusText }; };
  NetScan.castVolume = async ({ host, level, muted }) => { const d = sp.find(x => x.host === host); if (level != null) d.level = level; if (muted != null) d.muted = muted; return { level: d.level, muted: d.muted }; };
  NetScan.airplayPicker = async () => flash('AirPlay-väljaren öppnas i appen.');
  NetScan.spotifyAuth = async () => ({});
  if (!window.SPOTIFY_CLIENT_ID) window.SPOTIFY_CLIENT_ID = 'demo';
}
}
