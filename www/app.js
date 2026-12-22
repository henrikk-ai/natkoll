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
  8899: 'Datalogger', 9000: 'Web', 9100: 'Skrivare', 49152: 'UPnP', 62078: 'Apple-enhet'
};
const WEB_PORTS = { 80: 'http', 81: 'http', 3000: 'http', 5000: 'http', 8000: 'http', 8080: 'http', 8081: 'http', 8123: 'http', 9000: 'http', 443: 'https', 5001: 'https', 8443: 'https' };
const INVERTER_PORTS = [502, 8899, 6607, 8484];
const FULL_PORTS = [21, 22, 23, 25, 53, 80, 81, 110, 139, 143, 443, 445, 502, 515, 548, 554, 631, 1883, 3000, 3389, 3689,
  5000, 5001, 5900, 6607, 7000, 8000, 8008, 8009, 8080, 8081, 8123, 8443, 8484, 8883, 8899, 9000, 9100, 49152, 62078];

/* ---------- Ikoner (egna linjeikoner, 24×24) ---------- */
const ICON = {
  router: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 13V9.5M17 13V9.5M7 16.5h.01M10.5 16.5h.01"/><path d="M9.2 7a4 4 0 0 1 5.6 0M6.8 4.6a7.4 7.4 0 0 1 10.4 0"/>',
  mesh: '<rect x="6" y="3" width="12" height="15" rx="3"/><path d="M10 18v3M14 18v3"/><path d="M9.4 9.4a3.7 3.7 0 0 1 5.2 0M11.3 12h1.4"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>',
  tv: '<rect x="2.5" y="5" width="19" height="12" rx="1.5"/><path d="M8 20.5h8M9 2.5l3 2.5 3-2.5"/>',
  speaker: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><circle cx="12" cy="14.5" r="3.5"/><path d="M12 7h.01"/>',
  printer: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1.5"/><path d="M7 14h10v7H7z"/>',
  camera: '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="M15.5 10l6-3v10l-6-3"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  plug: '<path d="M9 2v5M15 2v5"/><path d="M6 7h12v4a6 6 0 0 1-12 0z"/><path d="M12 17v5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  battery: '<rect x="2.5" y="7" width="17" height="10" rx="2"/><path d="M22 10.5v3M7 10v4M11 10v4"/>',
  car: '<path d="M5 11l2-5h10l2 5"/><rect x="3" y="11" width="18" height="6" rx="1.5"/><path d="M6 17v2M18 17v2M7 14h.01M17 14h.01"/>',
  game: '<rect x="2.5" y="7" width="19" height="10" rx="5"/><path d="M7 12h4M9 10v4M15.5 11h.01M17.5 13h.01"/>',
  watch: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-3.5h4L15 6M9 18l1 3.5h4l1-3.5"/>',
  house: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  thermo: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  lock: '<rect x="4.5" y="10" width="15" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unknown: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.6M12 17h.01"/>',
  wave: '<path d="M2 12h3l2-6 4 12 3-9 2 3h6"/>',
  airplay: '<path d="M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2"/><path d="M12 14l5 7H7z"/>',
  volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>'
};
const PICKABLE = ['router', 'mesh', 'phone', 'laptop', 'desktop', 'tv', 'speaker', 'printer', 'camera', 'bulb', 'plug', 'sun', 'battery', 'car', 'game', 'watch', 'house', 'thermo', 'lock', 'unknown'];
const EMOJI_TO_KEY = { '📡': 'router', '📱': 'phone', '💻': 'laptop', '🖥️': 'desktop', '📺': 'tv', '🔊': 'speaker', '🖨️': 'printer', '📷': 'camera', '💡': 'bulb', '🔌': 'plug', '☀️': 'sun', '🔋': 'battery', '🚗': 'car', '🎮': 'game', '⌚': 'watch', '🏠': 'house', '🌡️': 'thermo', '🔒': 'lock', '❓': 'unknown' };
const svgIcon = (key, cls = 'svg-i') => `<svg viewBox="0 0 24 24" class="${cls}">${ICON[key] || ICON.unknown}</svg>`;

const GROUPS = [
  ['Nätverk', ['router', 'mesh']],
  ['Energi', ['sun', 'battery']],
  ['Ljud och bild', ['tv', 'speaker']],
  ['Datorer och mobiler', ['phone', 'laptop', 'desktop', 'watch', 'game']],
  ['Smarta hem', ['bulb', 'camera', 'thermo', 'lock', 'house', 'car']],
  ['Skrivare', ['printer']],
  ['Övrigt', ['plug', 'unknown']]
];

/* ---------- Tillstånd ---------- */
const state = { wifi: null, scan: load('lastScan'), names: load('names') || {}, icons: load('icons') || {}, known: load('known') || {}, scanning: false };
for (const [ip, v] of Object.entries(state.icons)) if (EMOJI_TO_KEY[v]) state.icons[ip] = EMOJI_TO_KEY[v];

function load(k) { try { return JSON.parse(localStorage.getItem('natkoll.' + k)); } catch { return null; } }
function save(k, v) { try { localStorage.setItem('natkoll.' + k, JSON.stringify(v)); } catch {} }

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ipNum = ip => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
const validIp = ip => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every(n => +n <= 255);
const fmtTime = t => new Date(t).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });

function withTimeout(promise, ms, message) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(message)), ms))]);
}

/* ---------- Flikar ---------- */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + t.dataset.view));
  window.scrollTo(0, 0);
}));
document.querySelectorAll('[data-icon]').forEach(el => { if (ICON[el.dataset.icon] && !el.classList.contains('icon-pick')) el.innerHTML = svgIcon(el.dataset.icon); });

/* ---------- Wifi ---------- */
async function refreshWifi() {
  try {
    state.wifi = await withTimeout(NetScan.getWifiInfo(), 20000, 'Fick inget svar från iOS om wifi-nätverket.');
  } catch (e) {
    state.wifi = { error: e.message || String(e) };
  }
  renderWifi();
}

function renderWifi() {
  const w = state.wifi || {};
  $('#ov-title').textContent = w.ssid || (w.ip ? 'Mitt nätverk' : 'Nätkoll');
  let sub;
  if (w.error) sub = w.error;
  else if (!w.ip) sub = 'Anslut till ett wifi-nätverk för att skanna.';
  else if (w.ssid) sub = `Din iPhone har ${w.ip}${w.bssid ? ', ansluten via ' + w.bssid : ''}.`;
  else if (w.locationAuthorized) sub = `Din iPhone har ${w.ip}. iOS lämnade inte ut nätverksnamnet.`;
  else sub = `Din iPhone har ${w.ip}. Tillåt plats för Nätkoll i Inställningar för att se nätverksnamnet.`;
  $('#ov-sub').textContent = sub;

  const rows = [
    ['Nätverk', w.ssid || '–'], ['Router (BSSID)', w.bssid || '–'], ['Min IP', w.ip || '–'],
    ['Nätmask', w.netmask ? `${w.netmask} (/${w.prefix})` : '–'], ['Trolig router-IP', w.gatewayGuess || '–'],
    ['Adresser att skanna', w.hostCount ?? '–'], ['Platsbehörighet', w.locationStatus || (w.locationAuthorized ? 'ja' : 'nej')],
    ['Wifi-status', w.wifiStatus || (w.error ? 'fel' : '–')]
  ];
  $('#wifi-dl').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  renderMap();
}

/* ---------- Skanning ---------- */
let progressListener = null;
async function runScan(opts = {}) {
  if (state.scanning) return null;
  state.scanning = true;
  setScanning(true);
  try {
    if (!progressListener && NetScan.addListener) {
      progressListener = await NetScan.addListener('scanProgress', p => setProgress(p.done / Math.max(1, p.total)));
    }
    return await withTimeout(NetScan.scan(opts), 120000, 'Skanningen tog för lång tid.');
  } finally {
    state.scanning = false;
    setScanning(false);
  }
}

function setProgress(f) { $('#scan-progress').style.strokeDashoffset = String(182.2 * (1 - Math.min(1, f))); }
function setScanning(on) {
  document.body.classList.toggle('scanning', on);
  $('#btn-scan').disabled = on;
  $('#btn-inverter').disabled = on;
  $('#scan-label').textContent = on ? 'Skannar' : 'Skanna';
  setProgress(0);
  renderMap();
}

$('#btn-scan').addEventListener('click', async () => {
  document.querySelector('.tab[data-view=overview]').click();
  try {
    const res = await runScan();
    if (!res) return;
    state.scan = { ...res, at: Date.now(), ssid: state.wifi?.ssid };
    updateKnown(state.scan);
    save('lastScan', state.scan);
    renderResults(true);
  } catch (e) { alert('Skanningen misslyckades: ' + (e.message || e)); }
});

$('#filter').addEventListener('input', () => renderResults());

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
    known[d.ip] = { firstSeen: k ? k.firstSeen : now, lastSeen: now, label: deviceName(d), icon: iconKey(d) };
  }
  save('known', state.known);
}
function offlineDevices(sc) {
  const known = state.known[netKey(sc)] || {};
  const online = new Set(sc.devices.map(d => d.ip));
  const monthAgo = Date.now() - 30 * 864e5;
  return Object.entries(known)
    .filter(([ip, k]) => !online.has(ip) && k.lastSeen > monthAgo)
    .map(([ip, k]) => ({ ip, ...k, icon: EMOJI_TO_KEY[k.icon] || k.icon }));
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${m} min sedan`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} tim sedan`;
  return `${Math.round(h / 24)} dagar sedan`;
}

/* ---------- Namn, modell och typ ---------- */
const MAC_LIKE = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;
const NAME_PRIORITY = ['friendly', 'airplay', 'googlecast', 'raop', 'spotify-connect', 'sonos', 'companion-link', 'smb', 'ipp', 'printer', 'hap', 'http'];

function cleanBonjour(n) {
  if (!n) return '';
  n = n.replace(/^[0-9A-F]{12}@/i, '').trim();
  return MAC_LIKE.test(n) ? '' : n;
}
function bestBonjourName(d) {
  const all = d.bonjourNames || {};
  for (const t of NAME_PRIORITY) { const n = cleanBonjour(all[t]); if (n) return n; }
  for (const v of Object.values(all)) { const n = cleanBonjour(v); if (n) return n; }
  return cleanBonjour(d.bonjourName);
}
function prettyModel(m) {
  if (!m || /^[\d,.\s]+$/.test(m)) return '';
  const map = [[/^AppleTV/i, 'Apple TV'], [/^AudioAccessory/i, 'HomePod'], [/^MacBookPro/i, 'MacBook Pro'], [/^MacBookAir/i, 'MacBook Air'],
    [/^iMac/i, 'iMac'], [/^Macmini/i, 'Mac mini'], [/^iPhone/i, 'iPhone'], [/^iPad/i, 'iPad']];
  for (const [re, name] of map) if (re.test(m)) return name;
  return m;
}
function deviceName(d) {
  return state.names[d.ip] || bestBonjourName(d) || cleanHost(d.hostname) || prettyModel(d.model) || (d.isSelf ? 'Den här iPhonen' : d.isGatewayGuess ? 'Router' : 'Okänd enhet');
}
function cleanHost(h) { return h ? h.replace(/\.(local|lan|home|localdomain|fritz\.box)\.?$/i, '') : ''; }

function iconKey(d) {
  if (state.icons[d.ip]) return state.icons[d.ip];
  const p = new Set(d.openPorts || []);
  const s = [(d.services || []).join(' '), deviceName(d), d.hostname, d.model, Object.values(d.bonjourNames || {}).join(' ')].join(' ');
  if (d.isSelf) return 'phone';
  if (d.isGatewayGuess || p.has(53)) return 'router';
  if (/mesh|extender|repeater|covr|deco|eero|orbi|access ?point/i.test(s)) return 'mesh';
  if (INVERTER_PORTS.some(x => p.has(x)) || /sun2000|inverter|växelriktare|solis|sungrow|fronius|growatt/i.test(s)) return 'sun';
  if (/printer|ipp|pdl|laserjet|deskjet|epson|brother|canon/i.test(s) || p.has(9100) || p.has(631)) return 'printer';
  if (/sonos|spotify-connect|speaker|högtalare|cast group|homepod|soundbar|marshall|bose|audio/i.test(s)) return 'speaker';
  if (/raop/i.test(s) && !/airplay|googlecast/i.test(s)) return 'speaker';
  if (/googlecast|airplay|raop|apple ?tv|\btv\b|roku|chromecast|bravia|samsung tv/i.test(s) || p.has(8008) || p.has(8009) || p.has(7000)) return 'tv';
  if (/iphone|ipad|android|pixel|galaxy/i.test(s) || p.has(62078)) return 'phone';
  if (/macbook|laptop|thinkpad/i.test(s)) return 'laptop';
  if (/imac|mac mini|workstation|smb|afp|rfb|desktop|\bpc\b/i.test(s) || p.has(445) || p.has(3389)) return 'desktop';
  if (/camera|kamera|cam\b|vmb|arlo|reolink|hikvision/i.test(s) || p.has(554)) return 'camera';
  if (/hap|homekit|matter|hue|shelly|tasmota|esp|tradfri|ikea/i.test(s) || p.has(1883)) return 'bulb';
  return d.openPorts && d.openPorts.length ? 'plug' : 'unknown';
}
const groupOf = key => (GROUPS.find(g => g[1].includes(key)) || GROUPS[GROUPS.length - 1])[0];

/* ---------- Kartan ---------- */
const R_MIN = 34, R_MAX = 132;
function radiusFor(ms) {
  if (ms == null) return R_MAX;
  const t = Math.min(1, Math.log10(1 + Math.max(0, ms)) / Math.log10(201));
  return R_MIN + t * (R_MAX - R_MIN - 14);
}
function hashAngle(ip) {
  let h = 2166136261;
  for (const c of ip) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 3600) / 3600 * Math.PI * 2;
}
let lastMapIps = new Set();
function renderMap(animate = false) {
  const devs = (state.scan?.devices || []).filter(d => !d.isGatewayGuess);
  const router = state.scan?.devices.find(d => d.isGatewayGuess);
  const rings = [5, 20, 100];
  let svg = `<defs><radialGradient id="sweepGrad" cx="0" cy="0" r="150" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FFC21A" stop-opacity=".0"/><stop offset="1" stop-color="#FFC21A" stop-opacity=".35"/></radialGradient></defs>`;
  svg += `<line class="axis" x1="-${R_MAX}" y1="0" x2="${R_MAX}" y2="0"/><line class="axis" x1="0" y1="-${R_MAX}" x2="0" y2="${R_MAX}"/>`;
  for (const ms of rings) {
    const r = radiusFor(ms);
    svg += `<circle class="ring" r="${r.toFixed(1)}"/><text class="ring-label" x="${(r * 0.72 + 3).toFixed(1)}" y="${(r * 0.72 - 3).toFixed(1)}">${ms} ms</text>`;
  }
  svg += `<circle class="ring outer" r="${R_MAX}"/>`;
  svg += `<path class="sweep" d="M0 0 L${R_MAX} 0 A${R_MAX} ${R_MAX} 0 0 0 ${(R_MAX * Math.cos(-0.7)).toFixed(1)} ${(R_MAX * Math.sin(-0.7)).toFixed(1)} Z" ${state.scanning ? '' : 'opacity="0"'}/>`;

  // Placera enheterna och undvik krockar
  const placed = [];
  const blips = devs.map(d => {
    const r = d.isSelf ? R_MIN + 6 : radiusFor(d.latencyMs);
    let a = hashAngle(d.ip), x, y, tries = 0;
    do {
      x = r * Math.cos(a); y = r * Math.sin(a);
      if (placed.every(p => Math.hypot(p.x - x, p.y - y) > 26)) break;
      a += 0.37; tries++;
    } while (tries < 17);
    placed.push({ x, y });
    return { d, x, y };
  });
  for (const { d, x, y } of blips) {
    const cls = ['blip', d.isSelf && 'self', d.isNew && 'new', animate && !lastMapIps.has(d.ip) && 'pop'].filter(Boolean).join(' ');
    const label = deviceName(d);
    const short = label.length > 16 ? label.slice(0, 15) + '…' : label;
    const anchor = x < -20 ? 'end' : x > 20 ? 'start' : 'middle';
    const tx = anchor === 'end' ? x - 14 : anchor === 'start' ? x + 14 : x;
    const ty = anchor === 'middle' ? (y < 0 ? y - 16 : y + 22) : y + 3.5;
    svg += `<g class="${cls}" data-ip="${esc(d.ip)}" style="transform-origin:${x.toFixed(1)}px ${y.toFixed(1)}px">
      <circle class="dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11"/>
      <svg class="glyph svg-i" x="${(x - 7).toFixed(1)}" y="${(y - 7).toFixed(1)}" width="14" height="14" viewBox="0 0 24 24" style="stroke-width:2">${ICON[iconKey(d)]}</svg>
      <text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}">${esc(short)}</text></g>`;
  }
  // Routern i mitten
  svg += `<g class="blip hub-g" ${router ? `data-ip="${esc(router.ip)}"` : ''}>
    <circle class="hub" r="17"/><path class="hub-cross" d="M-7 0h14M0 -7v14"/></g>`;
  $('#map').innerHTML = svg;
  lastMapIps = new Set(devs.map(d => d.ip));
  $('#map-cap').textContent = state.scan ? 'Routern i mitten. Närmare mitten betyder snabbare svar.' : 'Routern hamnar i mitten och enheterna runt omkring.';
}
$('#map').addEventListener('click', e => {
  const g = e.target.closest('[data-ip]');
  if (g) openDevice(state.scan.devices.find(d => d.ip === g.dataset.ip));
});

/* ---------- Listan ---------- */
function renderResults(animate = false) {
  const sc = state.scan;
  $('#ov-empty').hidden = !!sc;
  $('#ov-results').hidden = !sc;
  renderMap(animate);
  if (!sc) return;

  const newCount = sc.devices.filter(d => d.isNew).length;
  $('#sum-count').textContent = sc.devices.length;
  $('#sum-text').textContent = sc.devices.length === 1 ? 'enhet' : 'enheter';
  $('#sum-meta').innerHTML = (newCount ? `<span class="new">${newCount} ny${newCount > 1 ? 'a' : ''}</span>` : '') + 'Skannat ' + esc(fmtTime(sc.at));

  const q = $('#filter').value.trim().toLowerCase();
  const match = d => !q || [deviceName(d), d.ip, d.hostname, d.model, ...(d.services || []),
    ...(d.openPorts || []).map(p => p + ' ' + (PORT_NAMES[p] || ''))].join(' ').toLowerCase().includes(q);
  const byGroup = {};
  for (const d of sc.devices.filter(match)) (byGroup[groupOf(iconKey(d))] ||= []).push(d);

  let html = '';
  for (const [name] of GROUPS) {
    const list = (byGroup[name] || []).sort((a, b) => (b.isGatewayGuess - a.isGatewayGuess) || ipNum(a.ip) - ipNum(b.ip));
    if (!list.length) continue;
    html += `<section class="group"><h2>${name}<small>${list.length}</small></h2><ul>${list.map(row).join('')}</ul></section>`;
  }
  const off = offlineDevices(sc).filter(o => !q || [o.label, o.ip].join(' ').toLowerCase().includes(q)).sort((a, b) => b.lastSeen - a.lastSeen);
  if (off.length) html += `<section class="group"><h2>Offline<small>${off.length}</small></h2><ul>${off.map(o => `
    <li class="dev off" data-off="${esc(o.ip)}">
      <div class="ico">${svgIcon(state.icons[o.ip] || o.icon)}</div>
      <div class="dev-main"><div class="dev-name">${esc(state.names[o.ip] || o.label)}</div>
      <div class="dev-sub">${esc(o.ip)}, sågs ${ago(o.lastSeen)}</div></div><div class="chev">›</div></li>`).join('')}</ul></section>`;
  $('#groups').innerHTML = html || '<p class="empty">Inga träffar.</p>';
}

function row(d) {
  const tags = [];
  if (d.isNew) tags.push('<span class="tag new">Ny</span>');
  if (d.isSelf) tags.push('<span class="tag you">Du</span>');
  if ((d.openPorts || []).some(p => INVERTER_PORTS.includes(p))) tags.push('<span class="tag modbus">Modbus</span>');
  if ((d.openPorts || []).some(p => WEB_PORTS[p])) tags.push('<span class="tag">Webb</span>');
  const extra = [prettyModel(d.model), ...new Set((d.openPorts || []).filter(p => !WEB_PORTS[p] && p !== 62078).map(p => PORT_NAMES[p] || p))]
    .filter(Boolean).slice(0, 3).join(', ');
  return `<li class="dev" data-ip="${esc(d.ip)}">
    <div class="ico">${svgIcon(iconKey(d))}</div>
    <div class="dev-main"><div class="dev-name">${esc(deviceName(d))}${tags.join('')}</div>
    <div class="dev-sub">${esc(d.ip)}${extra ? '  ' + esc(extra) : ''}</div></div><div class="chev">›</div></li>`;
}

$('#groups').addEventListener('click', e => {
  const li = e.target.closest('.dev');
  if (!li) return;
  if (li.dataset.ip) return openDevice(state.scan.devices.find(d => d.ip === li.dataset.ip));
  openOffline(li.dataset.off);
});

function openOffline(ip) {
  const k = (state.known[netKey(state.scan)] || {})[ip];
  if (!k) return;
  $('#sheet-body').innerHTML = `
    <div class="sheet-head"><div class="ico">${svgIcon(state.icons[ip] || EMOJI_TO_KEY[k.icon] || k.icon)}</div>
      <div><h2>${esc(state.names[ip] || k.label)}</h2><div class="meta">${esc(ip)}, offline</div></div></div>
    <div class="section"><dl class="dl"><dt>Först sedd</dt><dd>${fmtTime(k.firstSeen)}</dd><dt>Senast sedd</dt><dd>${fmtTime(k.lastSeen)}</dd></dl></div>
    <button id="btn-forget" class="btn ghost">Glöm enheten</button>
    <p class="note">Enheter känns igen på IP-adressen. Om routern ger en enhet en ny adress kan den visas som offline här och som ny i listan.</p>`;
  showSheet(true);
  $('#btn-forget').onclick = () => { delete state.known[netKey(state.scan)][ip]; save('known', state.known); renderResults(); showSheet(false); };
}

/* ---------- Enhetsdetalj ---------- */
function portChips(ports, ip) {
  if (!ports || !ports.length) return '<span class="note">Inga öppna portar hittades.</span>';
  return '<div class="ports">' + ports.map(p => {
    const label = `${p}${PORT_NAMES[p] ? ' ' + PORT_NAMES[p] : ''}`;
    const scheme = WEB_PORTS[p];
    return `<span class="port">${scheme ? `<a href="${scheme}://${ip}${(p === 80 || p === 443) ? '' : ':' + p}">${esc(label)}</a>` : esc(label)}</span>`;
  }).join('') + '</div>';
}

function openDevice(d) {
  if (!d) return;
  const rows = [
    ['Modell', prettyModel(d.model)], ['Värdnamn', d.hostname], ['Bonjour-namn', d.bonjourName],
    ['Svarstid', d.latencyMs != null ? d.latencyMs + ' ms' : null], ['Hittad via', (d.foundBy || []).join(', ')]
  ].filter(r => r[1]);
  const cur = iconKey(d);
  $('#sheet-body').innerHTML = `
    <div class="sheet-head"><div class="ico">${svgIcon(cur)}</div>
      <div><h2>${esc(deviceName(d))}</h2><div class="meta">${esc(d.ip)}</div></div></div>
    <button id="btn-monitor" class="btn signal">Övervaka anslutningen</button>
    <div class="section"><dl class="dl">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
    ${d.services && d.services.length ? `<div class="section"><h3>Tjänster</h3><div class="ports">${d.services.map(s => `<span class="port">${esc(s)}</span>`).join('')}</div></div>` : ''}
    <div class="section"><h3>Öppna portar</h3><div id="dev-ports">${portChips(d.openPorts, d.ip)}</div>
      <button id="btn-deep" class="btn ghost">Djupare portskanning</button></div>
    <div class="section"><h3>Eget namn</h3>
      <div class="row"><input id="nick" class="input" placeholder="T.ex. Växelriktare" value="${esc(state.names[d.ip] || '')}">
      <button id="btn-nick" class="btn sm">Spara</button></div></div>
    <div class="section"><h3>Ikon</h3>
      <div class="icon-grid">${PICKABLE.map(k => `<button class="icon-pick${state.icons[d.ip] === k ? ' on' : ''}" data-icon="${k}" aria-label="${k}">${svgIcon(k)}</button>`).join('')}
      <button class="icon-pick auto${state.icons[d.ip] ? '' : ' on'}" data-icon="">Auto</button></div></div>
    <p class="note">iOS låter inte appar läsa andra enheters MAC-adress, så tillverkare kan inte visas. Namnen kommer från enheternas egna annonseringar och routerns DNS.</p>`;
  showSheet(true);

  $('#btn-monitor').onclick = () => openMonitor(d);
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

/* ---------- Diagram ---------- */
function bars(el, data, n, { min, color }) {
  const ok = data.filter(v => v != null);
  const max = Math.max(min, ...ok) * 1.15, w = 300 / n;
  el.innerHTML = data.map((v, i) => {
    const x = (n - data.length + i) * w;
    if (v == null) return `<rect x="${x + 0.5}" y="0" width="${Math.max(1, w - 1)}" height="100" fill="#F9D9CC"/>`;
    const hgt = Math.max(2, v / max * 100);
    return `<rect x="${x + 0.5}" y="${100 - hgt}" width="${Math.max(1, w - 1)}" height="${hgt}" rx="1" fill="${color}"/>`;
  }).join('');
}
const stats = items => items.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');

/* ---------- Övervakning ---------- */
let monitorTimer = null, monitorGen = 0;
function stopMonitor() { monitorGen++; if (monitorTimer) { clearTimeout(monitorTimer); monitorTimer = null; } }

function openMonitor(d) {
  stopMonitor();
  const samples = [];
  const port = (d.openPorts || [])[0];
  let total = 0, lostTotal = 0;
  $('#sheet-body').innerHTML = `
    <div class="sheet-head"><div class="ico">${svgIcon(iconKey(d))}</div>
      <div><h2>${esc(deviceName(d))}</h2><div class="meta">${esc(d.ip)}, pingas varannan sekund</div></div></div>
    <div class="big-read"><span id="mon-cur">–</span> <small>ms</small></div>
    <svg id="mon-chart" class="chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <div class="stats" id="mon-stats"></div>
    <button id="btn-mon-stop" class="btn ghost">Stoppa</button>
    <p class="note">Ljusröda staplar är svar som uteblev. Svarar enheten inte på ping används en anslutning mot port ${port || '–'} i stället.</p>`;
  showSheet(true);
  $('#btn-mon-stop').onclick = () => {
    if (monitorTimer) { stopMonitor(); $('#btn-mon-stop').textContent = 'Starta igen'; }
    else { $('#btn-mon-stop').textContent = 'Stoppa'; monitorTimer = setTimeout(tick, 0); }
  };
  const draw = () => {
    const ok = samples.filter(v => v != null);
    const last = samples[samples.length - 1];
    $('#mon-cur').textContent = last == null ? 'Inget svar' : Math.round(last);
    $('#mon-cur').style.color = last == null ? 'var(--warn)' : '';
    const avg = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
    bars($('#mon-chart'), samples, 60, { min: 20, color: '#16202C' });
    $('#mon-stats').innerHTML = stats([
      ['Skickade', total], ['Tappade', `${total ? Math.round(100 * lostTotal / total) : 0} %`],
      ['Snitt', avg != null ? avg.toFixed(1) + ' ms' : '–'],
      ['Max', ok.length ? Math.max(...ok).toFixed(0) + ' ms' : '–']
    ]);
  };
  const tick = async () => {
    const gen = monitorGen;
    let ms = null;
    try { const r = await NetScan.ping({ ip: d.ip, timeoutMs: 1500, port }); if (r.alive) ms = r.latencyMs; } catch {}
    if (gen !== monitorGen) return;
    total++; if (ms == null) lostTotal++;
    samples.push(ms); if (samples.length > 60) samples.shift();
    if ($('#mon-chart')) { draw(); monitorTimer = setTimeout(tick, 2000); } else stopMonitor();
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
  if (lossPct >= 10 || avgMs >= 60 || (rel != null && rel < 0.25)) return ['Svag', 'var(--warn)'];
  if (lossPct >= 3 || avgMs >= 20 || (rel != null && rel < 0.6)) return ['Okej', '#B07B00'];
  return ['Bra', 'var(--ok)'];
}
function openQuality() {
  const target = routerTarget();
  if (!target) { alert('Hittar ingen router. Kontrollera att du är ansluten till wifi.'); return; }
  stopMonitor();
  const gen = monitorGen;
  const pings = [], speeds = [];
  let best = 0, speedError = '';
  $('#sheet-body').innerHTML = `
    <div class="sheet-head"><div class="ico">${svgIcon('wave')}</div>
      <div><h2>Wifi-kvalitet</h2><div class="meta">Mot routern ${esc(target.ip)}</div></div></div>
    <div class="big-read" id="q-rate">Mäter …</div>
    <div class="stats" id="q-stats"></div>
    <div class="chart-h">Svarstid mot routern, senaste 30 sekunderna</div>
    <svg id="q-ping" class="chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <div class="chart-h">Nedladdning i Mbit/s</div>
    <svg id="q-speed" class="chart" viewBox="0 0 300 100" preserveAspectRatio="none"></svg>
    <button id="btn-q-stop" class="btn ghost">Stoppa</button>
    <p class="note">iOS lämnar inte ut signalstyrkan i dBm, så betyget bygger på svarstid, tapp och hastighet jämfört med det bästa som uppmätts under mätningen. Hastigheten mäts med en kort nedladdning från Cloudflare var sjätte sekund, aldrig över mobildata. Håll skärmen tänd medan du mäter.</p>`;
  showSheet(true);
  $('#btn-q-stop').onclick = () => { stopMonitor(); $('#btn-q-stop').textContent = 'Stoppad'; $('#btn-q-stop').disabled = true; };

  const draw = () => {
    if (!$('#q-ping')) return;
    const recent = pings.slice(-20), ok = recent.filter(v => v != null);
    const loss = recent.length ? 100 * (recent.length - ok.length) / recent.length : 0;
    const avg = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
    const jitter = ok.length > 1 ? ok.slice(1).reduce((a, v, i) => a + Math.abs(v - ok[i]), 0) / (ok.length - 1) : null;
    const lastSpeed = speeds.filter(v => v != null).slice(-1)[0] ?? null;
    if (recent.length >= 4) {
      const [label, color] = ok.length ? rateQuality(loss, avg, lastSpeed, best) : ['Ingen kontakt', 'var(--warn)'];
      $('#q-rate').textContent = label; $('#q-rate').style.color = color;
    }
    $('#q-stats').innerHTML = stats([
      ['Svarstid', avg != null ? avg.toFixed(0) + ' ms' : '–'], ['Jitter', jitter != null ? jitter.toFixed(0) + ' ms' : '–'],
      ['Tapp', recent.length ? loss.toFixed(0) + ' %' : '–'],
      ['Hastighet', lastSpeed != null ? lastSpeed.toFixed(0) + ' Mbit/s' : (speedError ? 'fel' : '…')]
    ]);
    bars($('#q-ping'), pings, 60, { min: 20, color: '#16202C' });
    bars($('#q-speed'), speeds, 20, { min: 10, color: '#E0A400' });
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
    let v = null;
    try { v = (await NetScan.speedTest({ durationMs: 1000 })).mbps; speedError = ''; } catch (e) { speedError = e.message || String(e); }
    if (gen !== monitorGen) return;
    speeds.push(v); if (speeds.length > 20) speeds.shift();
    if (v != null) best = Math.max(best, v);
    draw();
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
  if (!validIp(ip)) { out.innerHTML = '<span class="note">Skriv en giltig IP-adress, till exempel 192.168.0.50.</span>'; return; }
  out.innerHTML = '<span class="note">Kollar …</span>';
  $('#btn-ip').disabled = true;
  try {
    const r = await NetScan.scanPorts({ ip, ports: FULL_PORTS, timeoutMs: 1200 });
    out.innerHTML = r.alive
      ? `<b style="color:var(--ok)">Svarar</b>${r.latencyMs != null ? `, ${r.latencyMs} ms` : ''}${portChips(r.openPorts, ip)}`
      : '<b style="color:var(--warn)">Inget svar.</b> <span class="note">Enheten kan vara avstängd, på ett annat nät eller blockera allt.</span>';
  } catch (e) { out.textContent = e.message || e; }
  $('#btn-ip').disabled = false;
});

$('#btn-inverter').addEventListener('click', async () => {
  const out = $('#inv-result');
  out.innerHTML = '<span class="note">Söker igenom nätverket …</span>';
  try {
    const res = await runScan({ ports: [...INVERTER_PORTS, 80, 443], timeoutMs: 900 });
    if (!res) return;
    const hits = res.devices.filter(d => (d.openPorts || []).some(p => INVERTER_PORTS.includes(p)));
    out.innerHTML = hits.length
      ? hits.map(d => `<div style="margin-top:8px"><b>${esc(deviceName(d))}</b> <span class="note">${esc(d.ip)}</span>${portChips(d.openPorts, d.ip)}</div>`).join('')
      : `<span class="note">Ingen enhet med Modbus- eller dataloggerport hittades bland ${res.devices.length} enheter. Kontrollera att växelriktaren är ansluten till samma nät och att Modbus TCP är aktiverat.</span>`;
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
    { ip: '192.168.0.1', bonjourNames: { http: 'D-Link mesh BAS' }, openPorts: [53, 80, 443, 1883], isGatewayGuess: true, latencyMs: 3, foundBy: ['ping', 'tcp'] },
    { ip: '192.168.0.104', hostname: 'vmb4540', openPorts: [554], latencyMs: 9, foundBy: ['tcp'] },
    { ip: '192.168.0.119', bonjourNames: { airplay: 'Underhållningsrum' }, services: ['airplay', 'raop'], model: 'AppleTV11,1', openPorts: [7000, 62078], latencyMs: 6, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.0.166', bonjourNames: { http: 'D-Link mesh extender 1' }, openPorts: [80, 443], latencyMs: 14, foundBy: ['ping', 'tcp'] },
    { ip: '192.168.0.169', bonjourNames: { googlecast: 'S710D-5792', friendly: 'Ultra Slim Soundbar' }, services: ['googlecast'], openPorts: [8008, 8009, 8080], latencyMs: 22, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.0.171', bonjourNames: { raop: '3058901CED4F@Marshall Vardagsrum' }, services: ['raop', 'spotify-connect'], openPorts: [80], latencyMs: 31, foundBy: ['bonjour'] },
    { ip: '192.168.0.175', bonjourNames: { googlecast: 'Alla högtalare' }, services: ['googlecast'], model: 'Google Cast Group', openPorts: [8008], latencyMs: 35, foundBy: ['bonjour'] },
    { ip: '192.168.0.183', hostname: 'SUN2000-HV2250', openPorts: [502, 6607], latencyMs: 48, foundBy: ['tcp'] },
    { ip: '192.168.0.188', bonjourNames: { 'companion-link': 'Jennys MacBook Air' }, services: ['companion-link', 'smb'], openPorts: [445], latencyMs: 7, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.0.190', bonjourNames: { hap: 'Shelly Plug Garage' }, services: ['hap'], openPorts: [80], latencyMs: 64, foundBy: ['bonjour', 'tcp'] },
    { ip: '192.168.0.198', hostname: 'iphone-henrik', openPorts: [62078], isSelf: true, latencyMs: 0, foundBy: ['lokal'] }
  ];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    async getWifiInfo() {
      return { ssid: 'Brandasen211', bssid: 'A8:63:7D:94:95:E7', ip: '192.168.0.198', netmask: '255.255.255.0', prefix: 24, gatewayGuess: '192.168.0.1', hostCount: 254, locationAuthorized: true, locationStatus: 'ja', wifiStatus: 'ok' };
    },
    async addListener(ev, fn) { listeners.push(fn); return { remove() {} }; },
    async scan() {
      for (let i = 0; i <= 254; i += 17) { listeners.forEach(f => f({ done: Math.min(i, 254), total: 254 })); await wait(90); }
      return { devices: JSON.parse(JSON.stringify(devices)), durationMs: 4100 };
    },
    async ping({ ip }) {
      await wait(150);
      const d = devices.find(x => x.ip === ip);
      return d && Math.random() > 0.06 ? { alive: true, latencyMs: Math.round((d.latencyMs + 1 + Math.random() * 10) * 10) / 10 } : { alive: false };
    },
    async speedTest() { await wait(1000); return { mbps: Math.round(90 + Math.random() * 110) }; },
    async scanPorts({ ip }) {
      await wait(700);
      const d = devices.find(x => x.ip === ip);
      return d ? { alive: true, openPorts: d.openPorts, latencyMs: d.latencyMs } : { alive: false, openPorts: [] };
    }
  };
}
