// Körs efter `npx cap add ios`. Lägger in NetScan-pluginet, behörigheter och ikon i iOS-projektet.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const app = path.join(root, 'ios/App/App');
const pbx = path.join(root, 'ios/App/App.xcodeproj/project.pbxproj');
if (!fs.existsSync(app)) { console.error('Hittar inte ios/App/App – kör först: npx cap add ios'); process.exit(1); }

// 1. Swift: vy + plugin (ersätter Capacitors CapacitorView.swift, som redan finns i projektet)
fs.copyFileSync(path.join(root, 'native/CapacitorView.swift'), path.join(app, 'CapacitorView.swift'));

// 2. Entitlements (Access WiFi Information)
fs.copyFileSync(path.join(root, 'native/App.entitlements'), path.join(app, 'App.entitlements'));
let proj = fs.readFileSync(pbx, 'utf8');
if (!proj.includes('CODE_SIGN_ENTITLEMENTS')) {
  const before = proj;
  proj = proj.replace(/(\n(\s*)CODE_SIGN_STYLE = Automatic;)/g, '$1\n$2CODE_SIGN_ENTITLEMENTS = App/App.entitlements;');
  if (proj === before) { console.error('Kunde inte lägga till CODE_SIGN_ENTITLEMENTS'); process.exit(1); }
  fs.writeFileSync(pbx, proj);
}

// 3. Info.plist: behörighetstexter och Bonjour-tjänster
const plistPath = path.join(app, 'Info.plist');
let plist = fs.readFileSync(plistPath, 'utf8');
const bonjour = ['_http._tcp', '_https._tcp', '_ssh._tcp', '_smb._tcp', '_afpovertcp._tcp', '_rfb._tcp',
  '_airplay._tcp', '_raop._tcp', '_googlecast._tcp', '_spotify-connect._tcp', '_sonos._tcp',
  '_ipp._tcp', '_ipps._tcp', '_printer._tcp', '_pdl-datastream._tcp', '_hap._tcp',
  '_companion-link._tcp', '_device-info._tcp', '_workstation._tcp', '_mqtt._tcp',
  '_matter._tcp', '_home-assistant._tcp', '_amzn-wplay._tcp', '_esphomelib._tcp'];
const extra = `
	<key>NSLocalNetworkUsageDescription</key>
	<string>Nätkoll söker igenom ditt lokala nätverk för att hitta anslutna enheter.</string>
	<key>NSLocationWhenInUseUsageDescription</key>
	<string>iOS kräver platsbehörighet för att appen ska kunna visa namnet på wifi-nätverket du är ansluten till.</string>
	<key>NSBonjourServices</key>
	<array>
${bonjour.map(s => `		<string>${s}</string>`).join('\n')}
	</array>
	<key>ITSAppUsesNonExemptEncryption</key>
	<false/>
	<key>CFBundleURLTypes</key>
	<array>
		<dict>
			<key>CFBundleURLName</key>
			<string>se.kusing.natkoll.spotify</string>
			<key>CFBundleURLSchemes</key>
			<array><string>natkoll-spotify</string></array>
		</dict>
	</array>
	<key>LSApplicationQueriesSchemes</key>
	<array><string>spotify</string></array>
`;
if (!plist.includes('NSLocalNetworkUsageDescription')) {
  plist = plist.replace(/<\/dict>\s*<\/plist>\s*$/, extra + '</dict>\n</plist>\n');
  plist = plist.replace('<string>armv7</string>', '<string>arm64</string>');
  fs.writeFileSync(plistPath, plist);
}

// 4. Appikon
const icon = path.join(root, 'resources/icon-1024.png');
if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(app, 'Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));

console.log('✔ Nätkoll: plugin, entitlements, Info.plist och ikon på plats');
