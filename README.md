# Nätkoll

Enkel nätverksskanner för iPhone (Capacitor + eget Swift-plugin).

**Gör:** visar wifi-namn, BSSID och IP · listar enheter i nätet (ping, TCP-portar, Bonjour, routerns DNS) · portskannar en enhet · letar efter växelriktare (Modbus 502, 8899, 6607, 8484) · egna namn på enheter.

**Kan inte (iOS-begränsning):** läsa andra enheters MAC-adress eller tillverkare.

## Kom igång

1. Skapa ett nytt GitHub-repo och lägg upp alla filer (även mappen `.github`).
2. I **App Store Connect → Appar → +**: skapa appen med paket-id `se.kusing.natkoll`
   (registrera id:t först under *Certificates, IDs & Profiles → Identifiers* och bocka i **Access WiFi Information**).
3. I **App Store Connect → Användare och åtkomst → Integrationer**: skapa en API-nyckel med rollen *App Manager*.
4. Lägg in dessa *Secrets* i repot (Settings → Secrets and variables → Actions):
   - `ASC_KEY_ID` – nyckelns ID
   - `ASC_ISSUER_ID` – Issuer ID
   - `ASC_KEY_P8` – hela innehållet i `.p8`-filen
   - `APPLE_TEAM_ID` – ditt team-ID (10 tecken)
5. Kör **Actions → Nätkoll testbygge** (kollar att allt kompilerar, inga secrets behövs).
6. Kör **Actions → Nätkoll till TestFlight**. Installera sedan via TestFlight-appen (intern testare = ingen granskning).

Vid första start frågar appen om **lokalt nätverk** och **plats** – godkänn båda (platsen behövs bara för att iOS ska lämna ut wifi-namnet).

## Filer

- `www/` – gränssnittet (öppna `index.html` i en webbläsare för att se det med låtsasdata)
- `native/CapacitorView.swift` – Swift-pluginet `NetScan`
- `native/App.entitlements` – Access WiFi Information
- `script/setup-native.mjs` – lägger in plugin, behörigheter och ikon efter `npx cap add ios`
- `.github/workflows/` – testbygge och TestFlight

Kräver Node 24 (Capacitor 9).
