'use strict';

/* ---------- Plugin (native i appen, låtsasdata i webbläsaren) ---------- */
const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const NetScan = isNative ? window.Capacitor.registerPlugin('NetScan') : createMock();

const PORT_NAMES = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 81: 'HTTP', 110: 'POP3', 139: 'NetBIOS',
  143: 'IMAP', 443: 'HTTPS', 445: 'SMB', 502: 'Modbus', 515: 'LPD', 548: 'AFP', 554: 'RTSP', 631: 'IPP',
  1883: 'MQTT', 1900: 'UPnP', 3000: 'Web', 3389: 'RDP', 3689: 'DAAP', 5000: 'Web/UPnP', 5001: 'Web',
  5353: 'mDNS', 5900: 'VNC', 6607: 'Huawei', 7000: 'AirPlay', 8000: 'Web', 8008: 'Cast', 8009: 'Cast',
  8080: 'Web', 8081: 'Web', 8123: 'Home Assistant', 8443: 'HTTPS', 8484: 'Datalogger', 8883: 'MQTT TLS',
  8899: 'Datalogger', 9000: 'Web', 9100: 'Skrivare', 49152: 'UPnP', 62078: 'iPhone/iPad'
};
const WEB_PORTS = { 80: 'http', 81: 'http', 3000: 'http', 5000: 'http', 8000: 'http', 8080: 'http', 8081: 'http', 8123: 'http', 9000: 'http', 443: 'https', 5001: 'https', 8443: 'https' };
const INVERTER_PORTS = [502, 8899, 6607, 8484];
const FULL_PORTS = [21, 22, 23, 25, 53, 80, 81, 110, 139, 143, 443, 445, 502, 515, 548, 554, 631, 1883, 3000, 3389, 3689,
  5000, 5001, 5900, 6607, 7000, 8000, 8008, 8009, 8080, 8081, 8123, 8443, 8484, 8883, 8899, 9000, 9100, 49152, 62078];

/* ---------- Tillstånd ---------- */
const state = { wifi: null, scan: load('lastScan'), names: load('names') || {}, icons: load('icons') || {}, known: load('known') || {}, scanning: false };
const ICONS = ['📡', '📱', '💻', '🖥️', '📺', '🔊', '🖨️', '📷', '💡', '🔌', '☀️', '🔋', '🚗', '🎮', '⌚', '🏠', '🌡️', '🔒', '❓'];

function load(k) { try { return JSON.parse(localStorage.getItem('natkoll.' + k)); } catch { return null; } }
function save(k, v) { try { localStorage.setItem('natkoll.' + k, JSON.stringify(v)); } catch {} }

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ipNum = ip => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
const validIp = ip => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every(n => +n <= 255);

/* ---------- Flikar ---------- */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + t.dataset.view));
  window.scrollTo(0, 0);
}));

/* ---------- Wifi ---------- */
async function refreshWifi() {
  try {
    state.wifi = await withTimeout(NetScan.getWifiInfo(), 20000, 'Fick inget svar från iOS om wifi-nätverket.');
  } catch (e) {
    state.wifi = { error: e.message || String(e) };
  }
  renderWifi();
}

function withTimeout(promise, ms, message) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(message)), ms))]);
}

function renderWifi() {
  const w = state.wifi || {};
  $('#ov-title').textContent = w.ssid || (w.ip ? 'Mitt nätverk' : 'Nätkoll');
  $('#ov-eyebrow').textContent = w.ip ? `Wifi · ${w.ip}` : 'Wifi';
  let sub;
  if (w.error) sub = w.error;
  else if (!w.ip) sub = 'Anslut till ett wifi-nätverk för att skanna.';
  else if (w.ssid) sub = `Ansluten till "${w.ssid}"${w.bssid ? ' via ' + w.bssid : ''}.`;
  else if (w.locationAuthorized) sub = 'Ansluten till wifi. iOS lämnade inte ut nätverksnamnet.';
  else sub = 'Ansluten till wifi. Tillåt plats för Nätkoll i Inställningar för att se nätverksnamnet.';
  $('#ov-sub').textContent = sub;

  const rows = [
    ['Nätverk', w.ssid || '–'], ['Router (BSSID)', w.bssid || '–'], ['Min IP', w.ip || '–'],
    ['Nätmask', w.netmask ? `${w.netmask} (/${w.prefix})` : '–'], ['Trolig router-IP', w.gatewayGuess || '–'],
    ['Adresser att skanna', w.hostCount ?? '–'], ['Platsbehörighet', w.locationStatus || (w.locationAuthorized ? 'ja' : 'nej')],
    ['Wifi-status', w.wifiStatus || (w.error ? 'fel' : '–')]
  ];
  $('#wifi-dl').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
}

/* ---------- Skanning ---------- */
let progressListener = null;
async function runScan(opts = {}) {
  if (state.scanning) return null;
  state.scanning = true;
  setScanning(true);
  try {
    if (!progressListener && NetScan.addListener) {
      progressListener = await NetScan.addListener('scanProgress', p => {
        $('#progress-bar').style.width = Math.round(100 * p.done / Math.max(1, p.total)) + '%';
        $('#btn-scan').textContent = `Skannar … ${p.done}/${p.total}`;
      });
    }
    return await withTimeout(NetScan.scan(opts), 120000, 'Skanningen tog för lång tid.');
  } finally {
    state.scanning = false;
    setScanning(false);
  }
}

function setScanning(on) {
  document.body.classList.toggle('scanning', on);
  $('#progress').hidden = !on;
  $('#progress-bar').style.width = '0%';
  $('#btn-scan').disabled = on;
  $('#btn-inverter').disabled = on;
  $('#btn-scan').textContent = on ? 'Skannar …' : (state.scan ? 'Skanna igen' : 'Skanna nätverket');
}

$('#btn-scan').addEventListener('click', async () => {
  try {
    const res = await runScan();
    if (!res) return;
    state.scan = { ...res, at: Date.now(), ssid: state.wifi?.ssid };
    updateKnown(state.scan);
    save('lastScan', state.scan);
    renderResults();
  } catch (e) { alert('Skanningen misslyckades: ' + (e.message || e)); }
});

$('#filter').addEventListener('input', renderResults);

/* Kända enheter per nätverk, för att märka nya och visa offline */
function netKey(sc) { return (sc && sc.ssid) || state.wifi?.ssid || 'nät'; }
function updateKnown(sc) {
  const key = netKey(sc);
  const known = state.known[key] || (state.known[key] = {});
  const firstScan = Object.keys(known).length === 0;
  const now = Date.now();
  for (const d of sc.devices) {
    const k = known[d.ip];
    d.isNew = !k && !firstScan;
    known[d.ip] = { firstSeen: k ? k.firstSeen : now, lastSeen: now, label: deviceName(d), icon: guessIcon(d) };
  }
  save('known', state.known);
}
function offlineDevices(sc) {
  const known = state.known[netKey(sc)] || {};
  const online = new Set(sc.devices.map(d => d.ip));
  const monthAgo = Date.now() - 30 * 864e5;
  return Object.entries(known)
    .filter(([ip, k]) => !online.has(ip) && k.lastSeen > monthAgo)
    .map(([ip, k]) => ({ ip, ...k }));
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${m} min sedan`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} tim sedan`;
  return `${Math.round(h / 24)} dagar sedan`;
}

const MAC_LIKE = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;
const NAME_PRIORITY = ['friendly', 'airplay', 'googlecast', 'raop', 'spotify-connect', 'sonos', 'companion-link', 'smb', 'ipp', 'printer', 'hap', 'http'];

function cleanBonjour(n) {
  if (!n) return '';
  n = n.replace(/^[0-9A-F]{12}@/i, '').trim();        // AirPlay-högtalare: "MAC@Namn"
  return MAC_LIKE.test(n) ? '' : n;
}

function bestBonjourName(d) {
  const all = d.bonjourNames || {};
  for (const t of NAME_PRIORITY) { const n = cleanBonjour(all[t]); if (n) return n; }
  for (const v of Object.values(all)) { const n = cleanBonjour(v); if (n) return n; }
  return cleanBonjour(d.bonjourName);
}

function deviceName(d) {
  return state.names[d.ip] || bestBonjourName(d) || cleanHost(d.hostname) || d.model || (d.isSelf ? 'Den här iPhonen' : d.isGatewayGuess ? 'Router' : 'Okänd enhet');
}
function cleanHost(h) { return h ? h.replace(/\.(local|lan|home|localdomain|fritz\.box)\.?$/i, '') : ''; }

function guessIcon(d) {
  if (state.icons[d.ip]) return state.icons[d.ip];
  const p = new Set(d.openPorts || []), s = (d.services || []).join(' ') + ' ' + (d.bonjourName || '') + ' ' + (d.hostname || '');
  if (d.isSelf) return '📱';
  if (d.isGatewayGuess || p.has(53)) return '📡';
  if (INVERTER_PORTS.some(x => p.has(x))) return '☀️';
  if (/printer|ipp|pdl/i.test(s) || p.has(9100) || p.has(631)) return '🖨️';
  if (/sonos|spotify-connect|speaker|homepod|soundbar|s710/i.test(s + ' ' + (d.model || ''))) return '🔊';
  if (/raop/i.test(s) && !/airplay|googlecast/i.test(s)) return '🔊';
  if (/googlecast|airplay|raop|tv|roku|chromecast/i.test(s) || p.has(8008) || p.has(8009) || p.has(7000)) return '📺';
  if (p.has(62078) || /iphone|ipad/i.test(s)) return '📱';
  if (/macbook|imac|workstation|smb|afp|rfb|desktop|laptop|pc/i.test(s) || p.has(445) || p.has(3389)) return '💻';
  if (/hap|homekit|matter|hue|shelly|tasmota|esp/i.test(s) || p.has(1883)) return '💡';
  if (p.has(554)) return '📷';
  return '🔌';
}

function renderResults() {
  const sc = state.scan;
  $('#ov-empty').hidden = !!sc;
  $('#ov-results').hidden = !sc;
  $('#btn-scan').textContent = state.scanning ? 'Skannar …' : (sc ? 'Skanna igen' : 'Skanna nätverket');
  if (!sc) return;

  const when = new Date(sc.at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
  $('#sum-count').textContent = sc.devices.length;
  const newCount = sc.devices.filter(d => d.isNew).length;
  $('#sum-meta').textContent = [newCount ? `${newCount} ny${newCount > 1 ? 'a' : ''}` : '', when, sc.durationMs ? (sc.durationMs / 1000).toFixed(0) + ' s' : ''].filter(Boolean).join(' · ');

  const q = $('#filter').value.trim().toLowerCase();
  const list = sc.devices
    .filter(d => !q || [deviceName(d), d.ip, d.hostname, d.bonjourName, d.model, ...(d.services || []),
      ...(d.openPorts || []).map(p => p + ' ' + (PORT_NAMES[p] || ''))].join(' ').toLowerCase().includes(q))
    .sort((a, b) => ipNum(a.ip) - ipNum(b.ip));

  $('#device-list').innerHTML = list.map(d => {
    const tags = [];
    if (d.isNew) tags.push('<span class="tag new">Ny</span>');
    if (d.isSelf) tags.push('<span class="tag green">Du</span>');
    if (d.isGatewayGuess) tags.push('<span class="tag">Router?</span>');
    if ((d.openPorts || []).some(p => INVERTER_PORTS.includes(p))) tags.push('<span class="tag orange">Modbus</span>');
    if ((d.openPorts || []).some(p => WEB_PORTS[p])) tags.push('<span class="tag web">Webb</span>');
    const ports = [d.model, ...new Set((d.openPorts || []).map(p => PORT_NAMES[p] || p))].filter(Boolean).slice(0, 4).join(', ');
    return `<li class="dev" data-ip="${esc(d.ip)}">
      <div class="ico">${guessIcon(d)}</div>
      <div class="dev-main">
        <div class="dev-name">${esc(deviceName(d))}${tags.join('')}</div>
        <div class="dev-sub">${esc(d.ip)}${ports ? ' · ' + esc(ports) : ''}</div>
      </div><div class="chev">›</div></li>`;
  }).join('') || '<li class="muted small" style="padding:16px 2px">Inga träffar.</li>';

  const off = offlineDevices(sc).filter(o => !q || [o.label, o.ip].join(' ').toLowerCase().includes(q))
    .sort((a, b) => b.lastSeen - a.lastSeen);
  $('#offline-list').innerHTML = off.length ? `<li class="list-head">Offline (${off.length})</li>` + off.map(o => `
    <li class="dev off" data-off="${esc(o.ip)}">
      <div class="ico">${esc(state.icons[o.ip] || o.icon || '🔌')}</div>
      <div class="dev-main">
        <div class="dev-name">${esc(state.names[o.ip] || o.label)}</div>
        <div class="dev-sub">${esc(o.ip)} · sågs ${ago(o.lastSeen)}</div>
      </div><div class="chev">›</div></li>`).join('') : '';
}

$('#offline-list').addEventListener('click', e => {
  const li = e.target.closest('[data-off]');
  if (!li) return;
  const ip = li.dataset.off, k = (state.known[netKey(state.scan)] || {})[ip];
  if (!k) return;
  $('#sheet-body').innerHTML = `
    <h2>${esc(state.icons[ip] || k.icon || '🔌')} ${esc(state.names[ip] || k.label)}</h2>
    <div class="muted">${esc(ip)} · offline</div>
    <div class="section"><dl class="dl"><dt>Först sedd</dt><dd>${new Date(k.firstSeen).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}</dd>
      <dt>Senast sedd</dt><dd>${new Date(k.lastSeen).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}</dd></dl></div>
    <button id="btn-forget" class="btn secondary">Glöm enheten</button>
    <p class="note">Enheter känns igen på IP-adressen. Om routern ger en enhet en ny adress kan den visas som offline här och som ny i listan.</p>`;
  showSheet(true);
  $('#btn-forget').onclick = () => { delete state.known[netKey(state.scan)][ip]; save('known', state.known); renderResults(); showSheet(false); };
});

$('#device-list').addEventListener('click', e => {
  const li = e.target.closest('.dev');
  if (li) openDevice(state.scan.devices.find(d => d.ip === li.dataset.ip));
});

/* ---------- Enhetsdetalj ---------- */
function portChips(ports, ip) {
  if (!ports || !ports.length) return '<span class="muted small">Inga öppna portar hittades.</span>';
  return '<div class="ports">' + ports.map(p => {
    const label = `${p}${PORT_NAMES[p] ? ' ' + PORT_NAMES[p] : ''}`;
    const scheme = WEB_PORTS[p];
    return `<span class="port">${scheme ? `<a href="${scheme}://${ip}${(p === 80 || p === 443) ? '' : ':' + p}">${esc(label)} ↗</a>` : esc(label)}</span>`;
  }).join('') + '</div>';
}

function openDevice(d) {
  if (!d) return;
  const rows = [
    ['IP', d.ip], ['Modell', d.model], ['Värdnamn', d.hostname], ['Bonjour-namn', d.bonjourName],
    ['Svarstid', d.latencyMs != null ? d.latencyMs + ' ms' : null], ['Hittad via', (d.foundBy || []).join(', ')]
  ].filter(r => r[1]);
  $('#sheet-body').innerHTML = `
    <h2>${guessIcon(d)} ${esc(deviceName(d))}</h2>
    <div class="muted">${esc(d.ip)}</div>
    <div class="section"><dl class="dl">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
    ${d.services && d.services.length ? `<div class="section"><h4>Tjänster</h4><div class="ports">${d.services.map(s => `<span class="port">${esc(s)}</span>`).join('')}</div></div>` : ''}
    <div class="section"><h4>Öppna portar</h4><div id="dev-ports">${portChips(d.openPorts, d.ip)}</div>
      <button id="btn-deep" class="btn secondary">Djupare portskanning</button></div>
    <button id="btn-monitor" class="btn primary" style="margin-top:18px">Övervaka anslutningen</button>
    <div class="section"><h4>Eget namn</h4>
      <div class="row"><input id="nick" class="input" placeholder="T.ex. Växelriktare" value="${esc(state.names[d.ip] || '')}">
      <button id="btn-nick" class="btn primary sm">Spara</button></div></div>
    <div class="section"><h4>Ikon</h4>
      <div class="icon-grid">${ICONS.map(i => `<button class="icon-pick${guessIcon(d) === i ? ' on' : ''}" data-icon="${i}">${i}</button>`).join('')}
      <button class="icon-pick auto" data-icon="">Auto</button></div></div>
    <p class="note">iOS låter inte appar läsa andra enheters MAC-adress, så tillverkare kan inte visas. Namn kommer från Bonjour och routerns DNS.</p>`;
  showSheet(true);

  $('#btn-deep').onclick = async ev => {
    ev.target.disabled = true; ev.target.textContent = 'Skannar portar …';
    try {
      const r = await NetScan.scanPorts({ ip: d.ip, ports: FULL_PORTS, timeoutMs: 1200 });
      d.openPorts = r.openPorts;
      save('lastScan', state.scan);
      $('#dev-ports').innerHTML = portChips(r.openPorts, d.ip);
      renderResults();
    } catch (e) { alert(e.message || e); }
    ev.target.disabled = false; ev.target.textContent = 'Djupare portskanning';
  };
  $('#btn-monitor').onclick = () => openMonitor(d);
  document.querySelectorAll('.icon-pick').forEach(b => b.onclick = () => {
    if (b.dataset.icon) state.icons[d.ip] = b.dataset.icon; else delete state.icons[d.ip];
    save('icons', state.icons);
    renderResults();
    openDevice(d);
  });
  $('#btn-nick').onclick = () => {
    const v = $('#nick').value.trim();
    if (v) state.names[d.ip] = v; else delete state.names[d.ip];
    save('names', state.names);
    renderResults();
    showSheet(false);
  };
}

/* ---------- Övervakning ---------- */
let monitorTimer = null, monitorGen = 0;
function stopMonitor() { monitorGen++; if (monitorTimer) { clearTimeout(monitorTimer); monitorTimer = null; } }

function openMonitor(d) {
  stopMonitor();
  const samples = [];   // ms eller null (tapp)
  const port = (d.openPorts || [])[0];
  $('#sheet-body').innerHTML = `
    <h2>${guessIcon(d)} ${esc(deviceName(d))}</h2>
    <div class="muted">${esc(d.ip)} · pingar varannan sekund</div>
    <div class="mon-now"><span id="mon-cur">–</span><span class="muted"> ms</span></div>
    <svg id="mon-chart" class="mon-chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <div class="mon-stats" id="mon-stats"></div>
    <button id="btn-mon-stop" class="btn secondary">Stoppa</button>
    <p class="note">Röda staplar är svar som uteblev. Svarar enheten inte på ping används en anslutning mot port ${port || '–'} i stället.</p>`;
  showSheet(true);
  $('#btn-mon-stop').onclick = () => {
    if (monitorTimer) { stopMonitor(); $('#btn-mon-stop').textContent = 'Starta igen'; }
    else { $('#btn-mon-stop').textContent = 'Stoppa'; monitorTimer = setTimeout(tick, 0); }
  };

  const draw = () => {
    const ok = samples.filter(v => v != null);
    const max = Math.max(20, ...ok) * 1.15;
    const w = 300 / 60;
    $('#mon-chart').innerHTML = samples.map((v, i) => {
      const x = (60 - samples.length + i) * w;
      if (v == null) return `<rect x="${x + 0.5}" y="0" width="${w - 1}" height="100" fill="#F7D4D4"/>`;
      const h = Math.max(2, v / max * 100);
      return `<rect x="${x + 0.5}" y="${100 - h}" width="${w - 1}" height="${h}" rx="1" fill="#2F6BF2"/>`;
    }).join('');
    const last = samples[samples.length - 1];
    $('#mon-cur').textContent = last == null ? 'Inget svar' : Math.round(last);
    $('#mon-cur').style.color = last == null ? 'var(--orange)' : '';
    const lost = samples.length - ok.length;
    const avg = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
    $('#mon-stats').innerHTML = [
      ['Skickade', total], ['Tappade', `${lostTotal} (${total ? Math.round(100 * lostTotal / total) : 0} %)`],
      ['Snitt', avg != null ? avg.toFixed(1) + ' ms' : '–'],
      ['Min / max', ok.length ? `${Math.min(...ok).toFixed(1)} / ${Math.max(...ok).toFixed(1)} ms` : '–']
    ].map(([k, v]) => `<div><div class="muted small">${k}</div><b>${v}</b></div>`).join('');
  };

  let total = 0, lostTotal = 0;
  const tick = async () => {
    const gen = monitorGen;
    let ms = null;
    try {
      const r = await NetScan.ping({ ip: d.ip, timeoutMs: 1500, port });
      if (r.alive) ms = r.latencyMs;
    } catch {}
    if (gen !== monitorGen) return;
    total++; if (ms == null) lostTotal++;
    samples.push(ms); if (samples.length > 60) samples.shift();
    if ($('#mon-chart')) draw();
    if (!$('#sheet').hidden && $('#mon-chart')) monitorTimer = setTimeout(tick, 2000);
    else stopMonitor();
  };
  monitorTimer = setTimeout(tick, 0);
}

/* ---------- Wifi-kvalitet ---------- */
function routerTarget() {
  const devs = state.scan?.devices || [];
  const r = devs.find(d => d.isGatewayGuess) || devs.find(d => (d.openPorts || []).includes(53));
  const ip = r?.ip || state.wifi?.gatewayGuess;
  const port = r ? ([80, 443, 53].find(p => (r.openPorts || []).includes(p)) || (r.openPorts || [])[0]) : 80;
  return ip ? { ip, port } : null;
}

function rateQuality(lossPct, avgMs, mbps, bestMbps) {
  const rel = mbps != null && bestMbps > 5 ? mbps / bestMbps : null;
  if (lossPct >= 10 || avgMs >= 60 || (rel != null && rel < 0.25)) return ['Svag', 'var(--orange)'];
  if (lossPct >= 3 || avgMs >= 20 || (rel != null && rel < 0.6)) return ['Okej', '#C9A400'];
  return ['Bra', 'var(--green)'];
}

function openQuality() {
  const target = routerTarget();
  if (!target) { alert('Hittar ingen router. Kontrollera att du är ansluten till wifi.'); return; }
  stopMonitor();
  const gen = monitorGen;
  const pings = [], speeds = [];
  let best = 0, speedBusy = false, speedError = '';

  $('#sheet-body').innerHTML = `
    <h2>📶 Wifi-kvalitet</h2>
    <div class="muted">Mot routern ${esc(target.ip)}${state.wifi?.ssid ? ' · ' + esc(state.wifi.ssid) : ''}</div>
    <div class="q-rate" id="q-rate">Mäter …</div>
    <div class="mon-stats" id="q-stats"></div>
    <h4 class="q-h">Svarstid mot routern (senaste 30 s)</h4>
    <svg id="q-ping" class="mon-chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <h4 class="q-h">Nedladdning (Mbit/s)</h4>
    <svg id="q-speed" class="mon-chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <button id="btn-q-stop" class="btn secondary">Stoppa</button>
    <p class="note">iOS lämnar inte ut signalstyrkan i dBm, så betyget bygger på svarstid, tapp och hastighet jämfört med det bästa som uppmätts under mätningen. Hastigheten mäts med en kort nedladdning från Cloudflare var sjätte sekund, aldrig över mobildata. Håll skärmen tänd medan du mäter.</p>`;
  showSheet(true);
  $('#btn-q-stop').onclick = () => { stopMonitor(); $('#btn-q-stop').textContent = 'Stoppad'; $('#btn-q-stop').disabled = true; };

  const bars = (el, data, n, fmt) => {
    const ok = data.filter(v => v != null);
    const max = Math.max(fmt.min, ...ok) * 1.15, w = 300 / n;
    el.innerHTML = data.map((v, i) => {
      const x = (n - data.length + i) * w;
      if (v == null) return `<rect x="${x + 0.5}" y="0" width="${Math.max(1, w - 1)}" height="100" fill="#F7D4D4"/>`;
      const hgt = Math.max(2, v / max * 100);
      return `<rect x="${x + 0.5}" y="${100 - hgt}" width="${Math.max(1, w - 1)}" height="${hgt}" rx="1" fill="${fmt.color}"/>`;
    }).join('');
  };

  const draw = () => {
    if (!$('#q-ping')) return;
    const recent = pings.slice(-20), ok = recent.filter(v => v != null);
    const loss = recent.length ? 100 * (recent.length - ok.length) / recent.length : 0;
    const avg = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
    const jitter = ok.length > 1 ? ok.slice(1).reduce((a, v, i) => a + Math.abs(v - ok[i]), 0) / (ok.length - 1) : null;
    const lastSpeed = speeds.filter(v => v != null).slice(-1)[0] ?? null;
    if (recent.length >= 4) {
      const [label, color] = ok.length ? rateQuality(loss, avg, lastSpeed, best) : ['Ingen kontakt', 'var(--orange)'];
      $('#q-rate').textContent = label; $('#q-rate').style.color = color;
    }
    $('#q-stats').innerHTML = [
      ['Svarstid', avg != null ? avg.toFixed(0) + ' ms' : '–'],
      ['Jitter', jitter != null ? jitter.toFixed(0) + ' ms' : '–'],
      ['Tapp', recent.length ? loss.toFixed(0) + ' %' : '–'],
      ['Hastighet', lastSpeed != null ? lastSpeed.toFixed(0) + ' Mbit/s' : (speedError ? 'fel' : '…')]
    ].map(([k, v]) => `<div><div class="muted small">${k}</div><b>${v}</b></div>`).join('');
    bars($('#q-ping'), pings, 60, { min: 20, color: '#2F6BF2' });
    bars($('#q-speed'), speeds, 20, { min: 10, color: '#12A150' });
  };

  const pingTick = async () => {
    let ms = null;
    try { const r = await NetScan.ping({ ip: target.ip, timeoutMs: 800, port: target.port }); if (r.alive) ms = r.latencyMs; } catch {}
    if (gen !== monitorGen) return;
    pings.push(ms); if (pings.length > 60) pings.shift();
    draw();
    monitorTimer = setTimeout(pingTick, 500);
  };
  const speedTick = async () => {
    if (gen !== monitorGen) return;
    if (!speedBusy) {
      speedBusy = true;
      let v = null;
      try { v = (await NetScan.speedTest({ durationMs: 1000 })).mbps; speedError = ''; } catch (e) { speedError = e.message || String(e); }
      speedBusy = false;
      if (gen !== monitorGen) return;
      speeds.push(v); if (speeds.length > 20) speeds.shift();
      if (v != null) best = Math.max(best, v);
      draw();
    }
    setTimeout(speedTick, 6000);
  };
  pingTick();
  speedTick();
}
$('#btn-quality').addEventListener('click', openQuality);

function showSheet(on) { if (!on) stopMonitor(); $('#sheet').hidden = !on; $('#sheet-bg').hidden = !on; }
$('#sheet-bg').addEventListener('click', () => showSheet(false));
$('#sheet-close').addEventListener('click', () => showSheet(false));

/* ---------- Verktyg ---------- */
$('#btn-ip').addEventListener('click', async () => {
  const ip = $('#ip-input').value.trim();
  const out = $('#ip-result');
  if (!validIp(ip)) { out.innerHTML = '<span class="muted">Skriv en giltig IP-adress.</span>'; return; }
  out.innerHTML = '<span class="muted">Kollar …</span>';
  $('#btn-ip').disabled = true;
  try {
    const r = await NetScan.scanPorts({ ip, ports: FULL_PORTS, timeoutMs: 1200 });
    out.innerHTML = r.alive
      ? `<b style="color:var(--green)">Svarar</b>${r.latencyMs != null ? ` · ${r.latencyMs} ms` : ''}${portChips(r.openPorts, ip)}`
      : '<b style="color:var(--orange)">Inget svar.</b> <span class="muted small">Enheten kan vara avstängd, på ett annat nät eller blockera allt.</span>';
  } catch (e) { out.textContent = e.message || e; }
  $('#btn-ip').disabled = false;
});

$('#btn-inverter').addEventListener('click', async () => {
  const out = $('#inv-result');
  out.innerHTML = '<span class="muted">Söker igenom nätverket …</span>';
  try {
    const res = await runScan({ ports: [...INVERTER_PORTS, 80, 443], timeoutMs: 900 });
    if (!res) return;
    const hits = res.devices.filter(d => (d.openPorts || []).some(p => INVERTER_PORTS.includes(p)));
    out.innerHTML = hits.length
      ? hits.map(d => `<div style="margin-top:8px"><b>☀️ ${esc(deviceName(d))}</b> <span class="muted">${esc(d.ip)}</span>${portChips(d.openPorts, d.ip)}</div>`).join('')
      : `<span class="muted">Ingen enhet med Modbus- eller dataloggerport hittades bland ${res.devices.length} enheter. Kontrollera att växelriktaren är ansluten till samma nät och att Modbus TCP är aktiverat.</span>`;
  } catch (e) { out.textContent = e.message || e; }
});

$('#btn-wifi').addEventListener('click', refreshWifi);

/* ---------- Start ---------- */
renderResults();
refreshWifi();

/* ---------- Låtsasdata för förhandsvisning i webbläsare ---------- */
function createMock() {
  const listeners = [];
  const devices = [
    { ip: '192.168.1.1', hostname: 'router.lan', openPorts: [53, 80, 443], isGatewayGuess: true, latencyMs: 3, foundBy: ['ping', 'tcp'] },
    { ip: '192.168.1.23', bonjourName: 'Henriks iPhone', openPorts: [62078], isSelf: true, latencyMs: 0, foundBy: ['lokal'] },
    { ip: '192.168.1.31', bonjourName: 'Vardagsrum', services: ['googlecast'], openPorts: [8008, 8009], latencyMs: 12, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.1.44', hostname: 'HP-LaserJet.lan', services: ['ipp', 'printer'], openPorts: [80, 631, 9100], latencyMs: 8, foundBy: ['ping', 'tcp', 'bonjour'] },
    { ip: '192.168.1.57', hostname: 'SUN2000-HV2250', openPorts: [502, 6607], latencyMs: 21, foundBy: ['tcp'] },
    { ip: '192.168.1.62', bonjourName: 'Jennys MacBook Air', services: ['companion-link', 'smb'], openPorts: [445], latencyMs: 6, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.1.78', openPorts: [], latencyMs: 15, foundBy: ['ping'] }
  ];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    async getWifiInfo() {
      return { ssid: 'Brandasen211', bssid: 'A8:63:7D:94:95:E7', ip: '192.168.1.23', netmask: '255.255.255.0', prefix: 24, gatewayGuess: '192.168.1.1', hostCount: 254, locationAuthorized: true };
    },
    async addListener(ev, fn) { listeners.push(fn); return { remove() {} }; },
    async scan() {
      for (let i = 0; i <= 254; i += 17) { listeners.forEach(f => f({ done: Math.min(i, 254), total: 254 })); await wait(90); }
      return { devices: JSON.parse(JSON.stringify(devices)), durationMs: 9400 };
    },
    async ping({ ip }) {
      await wait(150);
      const d = devices.find(x => x.ip === ip);
      return d && Math.random() > 0.08 ? { alive: true, latencyMs: Math.round((d.latencyMs + Math.random() * 12) * 10) / 10 } : { alive: false };
    },
    async speedTest() { await wait(1000); return { mbps: Math.round(80 + Math.random() * 120) }; },
    async scanPorts({ ip }) {
      await wait(700);
      const d = devices.find(x => x.ip === ip);
      return d ? { alive: true, openPorts: d.openPorts, latencyMs: d.latencyMs } : { alive: false, openPorts: [] };
    }
  };
}
