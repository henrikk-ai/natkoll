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
const state = { wifi: null, scan: load('lastScan'), names: load('names') || {}, scanning: false };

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
    save('lastScan', state.scan);
    renderResults();
  } catch (e) { alert('Skanningen misslyckades: ' + (e.message || e)); }
});

$('#filter').addEventListener('input', renderResults);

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
  $('#sum-meta').textContent = `${when} · ${sc.durationMs ? (sc.durationMs / 1000).toFixed(0) + ' s' : ''}`;

  const q = $('#filter').value.trim().toLowerCase();
  const list = sc.devices
    .filter(d => !q || [deviceName(d), d.ip, d.hostname, d.bonjourName, d.model, ...(d.services || []),
      ...(d.openPorts || []).map(p => p + ' ' + (PORT_NAMES[p] || ''))].join(' ').toLowerCase().includes(q))
    .sort((a, b) => ipNum(a.ip) - ipNum(b.ip));

  $('#device-list').innerHTML = list.map(d => {
    const tags = [];
    if (d.isSelf) tags.push('<span class="tag green">Du</span>');
    if (d.isGatewayGuess) tags.push('<span class="tag">Router?</span>');
    if ((d.openPorts || []).some(p => INVERTER_PORTS.includes(p))) tags.push('<span class="tag orange">Modbus</span>');
    const ports = [d.model, ...new Set((d.openPorts || []).map(p => PORT_NAMES[p] || p))].filter(Boolean).slice(0, 4).join(', ');
    return `<li class="dev" data-ip="${esc(d.ip)}">
      <div class="ico">${guessIcon(d)}</div>
      <div class="dev-main">
        <div class="dev-name">${esc(deviceName(d))}${tags.join('')}</div>
        <div class="dev-sub">${esc(d.ip)}${ports ? ' · ' + esc(ports) : ''}</div>
      </div><div class="chev">›</div></li>`;
  }).join('') || '<li class="muted small" style="padding:16px 2px">Inga träffar.</li>';
}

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
    <div class="section"><h4>Eget namn</h4>
      <div class="row"><input id="nick" class="input" placeholder="T.ex. Växelriktare" value="${esc(state.names[d.ip] || '')}">
      <button id="btn-nick" class="btn primary sm">Spara</button></div></div>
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
  $('#btn-nick').onclick = () => {
    const v = $('#nick').value.trim();
    if (v) state.names[d.ip] = v; else delete state.names[d.ip];
    save('names', state.names);
    renderResults();
    showSheet(false);
  };
}

function showSheet(on) { $('#sheet').hidden = !on; $('#sheet-bg').hidden = !on; }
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
    async scanPorts({ ip }) {
      await wait(700);
      const d = devices.find(x => x.ip === ip);
      return d ? { alive: true, openPorts: d.openPorts, latencyMs: d.latencyMs } : { alive: false, openPorts: [] };
    }
  };
}
