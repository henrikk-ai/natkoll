// Ersätter Capacitors CapacitorView.swift (kopieras in av script/setup-native.mjs).
// Innehåller: SwiftUI-vyn, en bridge-controller som registrerar pluginet, och själva NetScan-pluginet.

import SwiftUI
import Capacitor
import CoreLocation
import NetworkExtension
import Darwin
import Network
import AuthenticationServices
import AVKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        NatkollBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

class NatkollBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NetScanPlugin())
    }
}

// MARK: - Plugin

@objc(NetScanPlugin)
public class NetScanPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "NetScanPlugin"
    public let jsName = "NetScan"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getWifiInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanPorts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speedTest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "spotifyAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "castDevices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "castStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "castVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "airplayPicker", returnType: CAPPluginReturnPromise)
    ]

    /// Portar som används för att upptäcka enheter. Både "öppen" och "nekad" betyder att enheten finns.
    static let discoveryPorts = [80, 443, 22, 53, 445, 139, 62078, 8080, 554, 7000, 502, 8899, 1883, 9100]

    private var locationManager: CLLocationManager?
    private var pendingWifiCalls: [CAPPluginCall] = []
    private var scanRunning = false
    var authSession: ASWebAuthenticationSession?
    var routePicker: AVRoutePickerView?
    var castBrowser: CastBrowser?

    override public func load() {
        // Höj gränsen för öppna filer så att många samtidiga anslutningsförsök ryms.
        var lim = rlimit()
        if getrlimit(RLIMIT_NOFILE, &lim) == 0 {
            let wanted = rlim_t(2048)
            lim.rlim_cur = min(wanted, lim.rlim_max)
            _ = setrlimit(RLIMIT_NOFILE, &lim)
        }
    }

    // MARK: getWifiInfo

    @objc func getWifiInfo(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.locationManager == nil {
                let m = CLLocationManager()
                m.delegate = self
                self.locationManager = m
            }
            if self.locationManager!.authorizationStatus == .notDetermined {
                self.pendingWifiCalls.append(call)
                self.locationManager!.requestWhenInUseAuthorization()
                // Om inget svar kommer: fortsätt ändå efter 15 s
                DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
                    if let i = self.pendingWifiCalls.firstIndex(where: { $0 === call }) {
                        self.pendingWifiCalls.remove(at: i)
                        self.fetchWifi(call)
                    }
                }
            } else {
                self.fetchWifi(call)
            }
        }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager.authorizationStatus != .notDetermined else { return }
        let calls = pendingWifiCalls
        pendingWifiCalls = []
        calls.forEach { fetchWifi($0) }
    }

    private func fetchWifi(_ call: CAPPluginCall) {
        let status = locationManager?.authorizationStatus ?? .notDetermined
        let authorized = status == .authorizedWhenInUse || status == .authorizedAlways
        let statusText: String
        switch status {
        case .notDetermined: statusText = "inte besvarad"
        case .denied: statusText = "nekad"
        case .restricted: statusText = "begränsad"
        default: statusText = "ja"
        }
        var result: JSObject = ["locationAuthorized": authorized, "locationStatus": statusText]

        if let iface = NetInfo.wifiInterface() {
            result["ip"] = NetInfo.ipString(iface.ip)
            result["netmask"] = NetInfo.ipString(iface.mask)
            result["prefix"] = iface.mask.nonzeroBitCount
            result["gatewayGuess"] = NetInfo.ipString((iface.ip & iface.mask) + 1)
            result["hostCount"] = NetInfo.hosts(ip: iface.ip, mask: iface.mask).count
        }

        // Svara alltid, även om iOS aldrig anropar fetchCurrent-blocket
        var done = false
        let finish: (JSObject) -> Void = { r in
            DispatchQueue.main.async {
                if done { return }
                done = true
                call.resolve(r)
            }
        }
        var timedOut = result
        timedOut["wifiStatus"] = "timeout"
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { finish(timedOut) }

        NEHotspotNetwork.fetchCurrent { network in
            var r = result
            if let n = network {
                r["ssid"] = n.ssid
                r["bssid"] = NetInfo.normalizeMac(n.bssid)
                r["wifiStatus"] = "ok"
            } else {
                r["wifiStatus"] = "inget svar"
            }
            finish(r)
        }
    }

    // MARK: scan

    @objc func scan(_ call: CAPPluginCall) {
        guard let iface = NetInfo.wifiInterface() else {
            call.reject("Inte ansluten till wifi.")
            return
        }
        if scanRunning {
            call.reject("En skanning pågår redan.")
            return
        }
        scanRunning = true

        let timeoutMs = call.getInt("timeoutMs") ?? 700
        var ports = NetScanPlugin.discoveryPorts
        if let custom = call.getArray("ports", Int.self), !custom.isEmpty { ports = custom }
        let hosts = NetInfo.hosts(ip: iface.ip, mask: iface.mask)
        let gateway = (iface.ip & iface.mask) + 1
        let started = Date()

        let bonjour = BonjourScanner()
        DispatchQueue.main.async { bonjour.start() }

        DispatchQueue.global(qos: .userInitiated).async {
            let store = ScanStore()

            // 1. Ping-svep (ICMP)
            let pings = Probe.pingSweep(hosts: hosts, timeout: 1.5)
            for (h, ms) in pings { store.mark(h, by: "ping", latency: ms) }
            self.notifyListeners("scanProgress", data: ["done": 0, "total": hosts.count])

            // 2. TCP-försök mot vanliga portar
            let queue = OperationQueue()
            queue.maxConcurrentOperationCount = 16
            let counter = Counter()
            for h in hosts {
                queue.addOperation {
                    let ip = NetInfo.ipString(h)
                    let r = Probe.tcp(ip: ip, ports: ports, timeoutMs: timeoutMs)
                    if r.alive { store.mark(h, by: "tcp", latency: r.latencyMs, openPorts: r.open) }
                    let done = counter.increment()
                    if done % 6 == 0 || done == hosts.count {
                        self.notifyListeners("scanProgress", data: ["done": done, "total": hosts.count])
                    }
                }
            }
            queue.waitUntilAllOperationsAreFinished()

            // 3. Låt Bonjour få minst 4 sekunder totalt
            let left = 4.0 - Date().timeIntervalSince(started)
            if left > 0 { Thread.sleep(forTimeInterval: left) }
            var bonjourHits: [String: BonjourScanner.Hit] = [:]
            DispatchQueue.main.sync {
                bonjour.stop()
                bonjourHits = bonjour.hits
            }
            for (ipStr, _) in bonjourHits {
                if let h = NetInfo.ipNumber(ipStr), hosts.contains(h) || h == iface.ip {
                    store.mark(h, by: "bonjour", latency: nil)
                }
            }
            store.mark(iface.ip, by: "lokal", latency: 0)

            // 4. Omvänd DNS (max ca 2,5 s)
            let alive = store.hosts()
            let names = NetInfo.reverseDNS(alive.map { NetInfo.ipString($0) }, timeout: 2.5)

            // 5. Bygg svar
            var devices: [JSValue] = []
            for h in alive.sorted() {
                let ip = NetInfo.ipString(h)
                let info = store.info(h)
                var d: JSObject = [
                    "ip": ip,
                    "openPorts": info.openPorts.sorted().map { $0 as JSValue },
                    "foundBy": info.foundBy.sorted().map { $0 as JSValue },
                    "isSelf": h == iface.ip,
                    "isGatewayGuess": h == gateway
                ]
                if let ms = info.latency { d["latencyMs"] = Int(ms.rounded()) }
                if let name = names[ip] { d["hostname"] = name }
                if let b = bonjourHits[ip] {
                    d["bonjourName"] = b.name
                    d["services"] = b.types.sorted().map { $0 as JSValue }
                    var names: JSObject = [:]
                    for (k, v) in b.names { names[k] = v }
                    d["bonjourNames"] = names
                    if let m = b.model { d["model"] = m }
                }
                devices.append(d as JSValue)
            }

            self.scanRunning = false
            call.resolve([
                "devices": devices,
                "durationMs": Int(Date().timeIntervalSince(started) * 1000),
                "scannedHosts": hosts.count
            ])
        }
    }

    // MARK: scanPorts

    @objc func scanPorts(_ call: CAPPluginCall) {
        guard let ip = call.getString("ip"), NetInfo.ipNumber(ip) != nil else {
            call.reject("Ogiltig IP-adress.")
            return
        }
        let ports = call.getArray("ports", Int.self) ?? NetScanPlugin.discoveryPorts
        let timeoutMs = call.getInt("timeoutMs") ?? 1200

        DispatchQueue.global(qos: .userInitiated).async {
            var open = Set<Int>()
            var alive = false
            var latency: Double?
            // Dela upp i block om 40 portar för att hålla nere antalet öppna sockets
            var i = 0
            while i < ports.count {
                let chunk = Array(ports[i..<min(i + 40, ports.count)])
                let r = Probe.tcp(ip: ip, ports: chunk, timeoutMs: timeoutMs)
                open.formUnion(r.open)
                if r.alive { alive = true }
                if let l = r.latencyMs { latency = min(latency ?? l, l) }
                i += 40
            }
            if !alive, let h = NetInfo.ipNumber(ip), let ms = Probe.pingSweep(hosts: [h], timeout: 1.0)[h] {
                alive = true
                latency = ms
            }
            var res: JSObject = ["alive": alive, "openPorts": open.sorted().map { $0 as JSValue }]
            if let l = latency { res["latencyMs"] = Int(l.rounded()) }
            call.resolve(res)
        }
    }
}

// MARK: - ping

extension NetScanPlugin {
    /// Ett enskilt ping (ICMP). Svarar enheten inte på ICMP provas en TCP-anslutning mot `port`.
    @objc func ping(_ call: CAPPluginCall) {
        guard let ip = call.getString("ip"), let h = NetInfo.ipNumber(ip) else {
            call.reject("Ogiltig IP-adress.")
            return
        }
        let timeoutMs = call.getInt("timeoutMs") ?? 1000
        let port = call.getInt("port")
        DispatchQueue.global(qos: .userInitiated).async {
            if let ms = Probe.pingSweep(hosts: [h], timeout: Double(timeoutMs) / 1000)[h] {
                call.resolve(["alive": true, "latencyMs": (ms * 10).rounded() / 10, "method": "icmp"])
                return
            }
            if let p = port {
                let r = Probe.tcp(ip: ip, ports: [p], timeoutMs: timeoutMs)
                if r.alive, let l = r.latencyMs {
                    call.resolve(["alive": true, "latencyMs": (l * 10).rounded() / 10, "method": "tcp"])
                    return
                }
            }
            call.resolve(["alive": false])
        }
    }
}

// MARK: - Hastighetstest

extension NetScanPlugin {
    /// Laddar ner under en kort stund och räknar ut hastigheten. Använder aldrig mobildata.
    @objc func speedTest(_ call: CAPPluginCall) {
        let seconds = Double(call.getInt("durationMs") ?? 1000) / 1000
        let urlString = call.getString("url") ?? "https://speed.cloudflare.com/__down?bytes=50000000"
        guard let url = URL(string: urlString) else {
            call.reject("Ogiltig adress.")
            return
        }
        SpeedTester(url: url, duration: seconds) { bytes, elapsed, error in
            if bytes == 0 || elapsed <= 0 {
                call.reject(error ?? "Ingen data togs emot.")
            } else {
                let mbps = Double(bytes) * 8 / elapsed / 1_000_000
                call.resolve(["mbps": (mbps * 10).rounded() / 10, "bytes": bytes, "seconds": elapsed])
            }
        }.run()
    }
}

final class SpeedTester: NSObject, URLSessionDataDelegate {
    private let url: URL
    private let duration: Double
    private let completion: (Int, Double, String?) -> Void
    private var session: URLSession?
    private var bytes = 0
    private var firstByte: Date?
    private var finished = false
    private var keepAlive: SpeedTester?
    private let lock = NSLock()

    init(url: URL, duration: Double, completion: @escaping (Int, Double, String?) -> Void) {
        self.url = url
        self.duration = duration
        self.completion = completion
    }

    func run() {
        keepAlive = self
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.timeoutIntervalForRequest = 8
        let s = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
        session = s
        s.dataTask(with: url).resume()
        DispatchQueue.global().asyncAfter(deadline: .now() + duration + 6) { [weak self] in
            self?.finish("Tidsgränsen nåddes.")
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        if firstByte == nil { firstByte = Date() }
        bytes += data.count
        let enough = Date().timeIntervalSince(firstByte!) >= duration
        lock.unlock()
        if enough { finish(nil) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        finish(error?.localizedDescription)
    }

    private func finish(_ error: String?) {
        lock.lock()
        if finished { lock.unlock(); return }
        finished = true
        let total = bytes
        let elapsed = firstByte.map { Date().timeIntervalSince($0) } ?? 0
        lock.unlock()
        session?.invalidateAndCancel()
        completion(total, elapsed, total > 0 ? nil : error)
        keepAlive = nil
    }
}

// MARK: - Spotify-inloggning

extension NetScanPlugin: ASWebAuthenticationPresentationContextProviding {
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    /// Öppnar Spotifys inloggningssida och returnerar adressen som Spotify skickar tillbaka.
    @objc func spotifyAuth(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), let scheme = call.getString("scheme") else {
            call.reject("Saknar inloggningsadress.")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { cb, err in
                if let cb = cb {
                    call.resolve(["url": cb.absoluteString])
                } else if let e = err as NSError?, e.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                    call.reject("Inloggningen avbröts.")
                } else {
                    call.reject(err?.localizedDescription ?? "Inloggningen misslyckades.")
                }
                self.authSession = nil
            }
            session.presentationContextProvider = self
            self.authSession = session
            if !session.start() { call.reject("Kunde inte öppna inloggningen.") }
        }
    }
}

// MARK: - AirPlay

extension NetScanPlugin {
    /// Visar iOS egen AirPlay-väljare (samma som i Kontrollcenter).
    @objc func airplayPicker(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.routePicker == nil, let view = self.bridge?.viewController?.view {
                let p = AVRoutePickerView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
                p.alpha = 0.01
                view.addSubview(p)
                self.routePicker = p
            }
            guard let button = self.routePicker?.subviews.compactMap({ $0 as? UIButton }).first else {
                call.reject("AirPlay-väljaren gick inte att öppna.")
                return
            }
            button.sendActions(for: .touchUpInside)
            call.resolve()
        }
    }
}

// MARK: - Google Cast

extension NetScanPlugin {
    /// Letar efter Cast-högtalare och grupper i nätverket i ett par sekunder.
    @objc func castDevices(_ call: CAPPluginCall) {
        let seconds = Double(call.getInt("timeoutMs") ?? 2500) / 1000
        DispatchQueue.main.async {
            let browser = CastBrowser()
            self.castBrowser = browser
            browser.start()
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
                browser.stop()
                let list: [JSValue] = browser.devices.values.sorted { $0.name < $1.name }.map { d in
                    var o: JSObject = ["id": d.id, "name": d.name, "host": d.host, "port": d.port, "isGroup": d.isGroup]
                    if let m = d.model { o["model"] = m }
                    return o as JSValue
                }
                self.castBrowser = nil
                call.resolve(["devices": list])
            }
        }
    }

    @objc func castStatus(_ call: CAPPluginCall) {
        guard let host = call.getString("host"), let port = call.getInt("port") else { call.reject("Saknar adress."); return }
        CastClient(host: host, port: port).request(["type": "GET_STATUS"]) { status, err in
            if let s = status { call.resolve(CastClient.summary(s)) } else { call.reject(err ?? "Inget svar.") }
        }
    }

    @objc func castVolume(_ call: CAPPluginCall) {
        guard let host = call.getString("host"), let port = call.getInt("port") else { call.reject("Saknar adress."); return }
        var volume: [String: Any] = [:]
        if let level = call.getDouble("level") { volume["level"] = max(0, min(1, level)) }
        if let muted = call.getBool("muted") { volume["muted"] = muted }
        CastClient(host: host, port: port).request(["type": "SET_VOLUME", "volume": volume]) { status, err in
            if let s = status { call.resolve(CastClient.summary(s)) } else { call.reject(err ?? "Inget svar.") }
        }
    }
}

final class CastBrowser: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
    struct Device { var id: String; var name: String; var model: String?; var host: String; var port: Int; var isGroup: Bool }
    private var browser: NetServiceBrowser?
    private var services: [NetService] = []
    private(set) var devices: [String: Device] = [:]

    func start() {
        let b = NetServiceBrowser()
        b.delegate = self
        b.searchForServices(ofType: "_googlecast._tcp.", inDomain: "local.")
        browser = b
    }
    func stop() { browser?.stop(); services.forEach { $0.stop() } }

    func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
        services.append(service)
        service.delegate = self
        service.resolve(withTimeout: 3)
    }

    func netServiceDidResolveAddress(_ sender: NetService) {
        var txt: [String: String] = [:]
        if let d = sender.txtRecordData() {
            for (k, v) in NetService.dictionary(fromTXTRecord: d) { txt[k] = String(data: v, encoding: .utf8) }
        }
        var ip: String?
        for data in sender.addresses ?? [] {
            guard data.count >= MemoryLayout<sockaddr_in>.size else { continue }
            var sin = sockaddr_in()
            data.withUnsafeBytes { raw in _ = memcpy(&sin, raw.baseAddress!, MemoryLayout<sockaddr_in>.size) }
            if sin.sin_family == sa_family_t(AF_INET) { ip = NetInfo.ipString(UInt32(bigEndian: sin.sin_addr.s_addr)); break }
        }
        guard let host = ip else { return }
        let model = txt["md"]
        let id = txt["id"] ?? sender.name
        devices[id] = Device(id: id, name: txt["fn"] ?? sender.name, model: model, host: host, port: sender.port, isGroup: model == "Google Cast Group")
    }
}

/// Minimal klient för Google Cast-protokollet (CastV2): TLS mot port 8009, längdprefixade protobuf-meddelanden med JSON.
final class CastClient {
    private let conn: NWConnection
    private var buffer: [UInt8] = []
    private let queue = DispatchQueue(label: "se.kusing.natkoll.cast")
    private var keepAlive: CastClient?

    init(host: String, port: Int) {
        let tls = NWProtocolTLS.Options()
        // Cast-enheter har självsignerade certifikat
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, _, complete in complete(true) }, DispatchQueue.global())
        let params = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        conn = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: UInt16(clamping: port)) ?? 8009, using: params)
    }

    func request(_ payload: [String: Any], done: @escaping ([String: Any]?, String?) -> Void) {
        keepAlive = self
        var finished = false
        let finish: ([String: Any]?, String?) -> Void = { r, e in
            if finished { return }
            finished = true
            self.conn.cancel()
            DispatchQueue.main.async { done(r, e) }
            self.keepAlive = nil
        }
        queue.asyncAfter(deadline: .now() + 5) { finish(nil, "Högtalaren svarade inte.") }
        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                self.send(ns: "urn:x-cast:com.google.cast.tp.connection", ["type": "CONNECT"])
                var p = payload
                p["requestId"] = 1
                self.send(ns: "urn:x-cast:com.google.cast.receiver", p)
                self.readLoop { msg in
                    if (msg["type"] as? String) == "RECEIVER_STATUS" { finish(msg, nil); return true }
                    return false
                }
            case .failed(let e): finish(nil, e.localizedDescription)
            case .cancelled: finish(nil, "Anslutningen stängdes.")
            default: break
            }
        }
        conn.start(queue: queue)
    }

    private func send(ns: String, _ obj: [String: Any]) {
        guard let json = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: json, encoding: .utf8) else { return }
        conn.send(content: CastClient.encode(src: "sender-0", dst: "receiver-0", ns: ns, payload: text), completion: .contentProcessed { _ in })
    }

    private func readLoop(_ handle: @escaping ([String: Any]) -> Bool) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, isComplete, error in
            if let d = data { self.buffer.append(contentsOf: d) }
            while self.buffer.count >= 4 {
                let len = Int(self.buffer[0]) << 24 | Int(self.buffer[1]) << 16 | Int(self.buffer[2]) << 8 | Int(self.buffer[3])
                guard self.buffer.count >= 4 + len else { break }
                let msg = Array(self.buffer[4..<(4 + len)])
                self.buffer.removeFirst(4 + len)
                if let text = CastClient.payload(msg), let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] {
                    if handle(obj) { return }
                }
            }
            if error == nil && !isComplete { self.readLoop(handle) }
        }
    }

    static func varint(_ value: Int) -> [UInt8] {
        var v = UInt64(value), out: [UInt8] = []
        repeat {
            var b = UInt8(v & 0x7F)
            v >>= 7
            if v != 0 { b |= 0x80 }
            out.append(b)
        } while v != 0
        return out
    }

    static func encode(src: String, dst: String, ns: String, payload: String) -> Data {
        var m: [UInt8] = [0x08, 0x00]
        for (tag, s) in [(UInt8(0x12), src), (UInt8(0x1A), dst), (UInt8(0x22), ns)] {
            let b = Array(s.utf8)
            m.append(tag); m += varint(b.count); m += b
        }
        m += [0x28, 0x00]
        let p = Array(payload.utf8)
        m.append(0x32); m += varint(p.count); m += p
        let n = UInt32(m.count)
        return Data([UInt8(n >> 24 & 0xFF), UInt8(n >> 16 & 0xFF), UInt8(n >> 8 & 0xFF), UInt8(n & 0xFF)] + m)
    }

    static func readVarint(_ m: [UInt8], _ i: inout Int) -> Int {
        var result = 0, shift = 0
        while i < m.count {
            let b = m[i]; i += 1
            result |= Int(b & 0x7F) << shift
            if b & 0x80 == 0 { break }
            shift += 7
            if shift > 56 { break }
        }
        return result
    }

    /// Plockar ut fält 6 (payload_utf8) ur ett CastMessage.
    static func payload(_ m: [UInt8]) -> String? {
        var i = 0
        var result: String?
        while i < m.count {
            let key = readVarint(m, &i)
            let field = key >> 3, wire = key & 7
            if wire == 0 {
                _ = readVarint(m, &i)
            } else if wire == 2 {
                let len = readVarint(m, &i)
                guard len >= 0, i + len <= m.count else { return result }
                if field == 6 { result = String(bytes: m[i..<(i + len)], encoding: .utf8) }
                i += len
            } else {
                return result
            }
        }
        return result
    }

    static func summary(_ msg: [String: Any]) -> JSObject {
        let status = msg["status"] as? [String: Any] ?? [:]
        let vol = status["volume"] as? [String: Any] ?? [:]
        var o: JSObject = [:]
        if let l = vol["level"] as? Double { o["level"] = l } else if let l = vol["level"] as? NSNumber { o["level"] = l.doubleValue }
        if let m = vol["muted"] as? Bool { o["muted"] = m }
        if let apps = status["applications"] as? [[String: Any]], let a = apps.first {
            if let n = a["displayName"] as? String { o["app"] = n }
            if let t = a["statusText"] as? String { o["statusText"] = t }
        }
        return o
    }
}

// MARK: - Hjälptyper

final class Counter {
    private var value = 0
    private let lock = NSLock()
    func increment() -> Int { lock.lock(); defer { lock.unlock() }; value += 1; return value }
}

final class ScanStore {
    struct Info { var foundBy = Set<String>(); var openPorts = Set<Int>(); var latency: Double? }
    private var data: [UInt32: Info] = [:]
    private let lock = NSLock()

    func mark(_ host: UInt32, by method: String, latency: Double?, openPorts: [Int] = []) {
        lock.lock(); defer { lock.unlock() }
        var info = data[host] ?? Info()
        info.foundBy.insert(method)
        info.openPorts.formUnion(openPorts)
        if let l = latency { info.latency = min(info.latency ?? l, l) }
        data[host] = info
    }
    func hosts() -> [UInt32] { lock.lock(); defer { lock.unlock() }; return Array(data.keys) }
    func info(_ h: UInt32) -> Info { lock.lock(); defer { lock.unlock() }; return data[h] ?? Info() }
}

// MARK: - Nätverksinfo

enum NetInfo {
    struct Interface { let ip: UInt32; let mask: UInt32 }

    /// IPv4-adress och nätmask för wifi-gränssnittet (en0), i värdordning.
    static func wifiInterface() -> Interface? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let ifa = ptr.pointee
            guard let sa = ifa.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            guard String(cString: ifa.ifa_name) == "en0" else { continue }
            let ip = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
            var mask: UInt32 = 0xFFFF_FF00
            if let m = ifa.ifa_netmask {
                mask = m.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
            }
            return Interface(ip: ip, mask: mask)
        }
        return nil
    }

    /// Alla värdadresser i nätet (utom egen adress). Stora nät begränsas till egen /24.
    static func hosts(ip: UInt32, mask: UInt32) -> [UInt32] {
        var network = ip & mask
        var broadcast = network | ~mask
        if broadcast &- network > 1024 || mask == 0 {
            network = ip & 0xFFFF_FF00
            broadcast = network | 0xFF
        }
        guard broadcast > network + 1 else { return [] }
        return (network + 1 ..< broadcast).filter { $0 != ip }
    }

    static func ipString(_ v: UInt32) -> String {
        "\(v >> 24 & 255).\(v >> 16 & 255).\(v >> 8 & 255).\(v & 255)"
    }

    static func ipNumber(_ s: String) -> UInt32? {
        let parts = s.split(separator: ".").compactMap { UInt32($0) }
        guard parts.count == 4, parts.allSatisfy({ $0 <= 255 }) else { return nil }
        return parts[0] << 24 | parts[1] << 16 | parts[2] << 8 | parts[3]
    }

    static func normalizeMac(_ s: String) -> String {
        s.split(separator: ":").map { p -> String in
            let up = p.uppercased()
            return up.count == 1 ? "0" + up : up
        }.joined(separator: ":")
    }

    static func sockaddrIn(_ ip: String, port: Int = 0) -> sockaddr_in {
        var a = sockaddr_in()
        a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        a.sin_family = sa_family_t(AF_INET)
        a.sin_port = in_port_t(UInt16(port).bigEndian)
        _ = inet_pton(AF_INET, ip, &a.sin_addr)
        return a
    }

    /// Slår upp värdnamn via routerns DNS. Svar som kommer efter timeout ignoreras.
    static func reverseDNS(_ ips: [String], timeout: Double) -> [String: String] {
        final class Box { var names: [String: String] = [:]; let lock = NSLock() }
        let box = Box()
        let group = DispatchGroup()
        for ip in ips {
            group.enter()
            DispatchQueue.global(qos: .utility).async {
                defer { group.leave() }
                var addr = sockaddrIn(ip)
                let hostLen = Int(NI_MAXHOST)
                var host = [CChar](repeating: 0, count: hostLen)
                let r = withUnsafePointer(to: &addr) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        getnameinfo($0, socklen_t(MemoryLayout<sockaddr_in>.size), &host, socklen_t(hostLen), nil, 0, NI_NAMEREQD)
                    }
                }
                if r == 0 {
                    let name = String(cString: host)
                    if !name.isEmpty && name != ip {
                        box.lock.lock(); box.names[ip] = name; box.lock.unlock()
                    }
                }
            }
        }
        _ = group.wait(timeout: .now() + timeout)
        box.lock.lock(); defer { box.lock.unlock() }
        return box.names
    }
}

// MARK: - Sonder

enum Probe {
    struct TCPResult { var alive = false; var open: [Int] = []; var latencyMs: Double? }

    /// Försöker ansluta till flera portar samtidigt. "Nekad" (RST) räknas som att enheten lever.
    static func tcp(ip: String, ports: [Int], timeoutMs: Int) -> TCPResult {
        var result = TCPResult()
        let start = Date()
        var fds: [pollfd] = []
        var portFor: [Int32: Int] = [:]

        func hit(open port: Int?) {
            result.alive = true
            if let p = port { result.open.append(p) }
            if result.latencyMs == nil { result.latencyMs = Date().timeIntervalSince(start) * 1000 }
        }

        for port in ports {
            let fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
            if fd < 0 { continue }
            var one: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
            let flags = fcntl(fd, F_GETFL, 0)
            _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)

            var addr = NetInfo.sockaddrIn(ip, port: port)
            let r = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            if r == 0 { hit(open: port); close(fd); continue }
            let err = errno
            if err == ECONNREFUSED { hit(open: nil); close(fd); continue }
            if err != EINPROGRESS { close(fd); continue }
            fds.append(pollfd(fd: fd, events: Int16(POLLOUT), revents: 0))
            portFor[fd] = port
        }

        let deadline = start.addingTimeInterval(Double(timeoutMs) / 1000)
        while !fds.isEmpty {
            let remaining = Int32(deadline.timeIntervalSinceNow * 1000)
            if remaining <= 0 { break }
            let count = nfds_t(fds.count)
            let n = poll(&fds, count, remaining)
            if n <= 0 { break }
            var keep: [pollfd] = []
            for p in fds {
                if p.revents != 0 {
                    var soErr: Int32 = 0
                    var len = socklen_t(MemoryLayout<Int32>.size)
                    getsockopt(p.fd, SOL_SOCKET, SO_ERROR, &soErr, &len)
                    if soErr == 0 { hit(open: portFor[p.fd]) }
                    else if soErr == ECONNREFUSED { hit(open: nil) }
                    close(p.fd)
                } else {
                    keep.append(p)
                }
            }
            fds = keep
        }
        for p in fds { close(p.fd) }
        return result
    }

    /// Skickar ICMP echo till alla adresser och samlar in svar. Returnerar svarstid i ms per adress.
    static func pingSweep(hosts: [UInt32], timeout: Double) -> [UInt32: Double] {
        let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_ICMP)
        guard fd >= 0 else { return [:] }
        defer { close(fd) }
        let flags = fcntl(fd, F_GETFL, 0)
        _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)

        let wanted = Set(hosts)
        let ident = UInt16.random(in: 1...0xFFFE)
        var sentAt: [UInt32: Date] = [:]
        var replies: [UInt32: Double] = [:]

        func receiveAvailable() {
            let bufSize = 1500
            var buf = [UInt8](repeating: 0, count: bufSize)
            while true {
                var from = sockaddr_in()
                var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
                let n = withUnsafeMutablePointer(to: &from) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        recvfrom(fd, &buf, bufSize, 0, $0, &fromLen)
                    }
                }
                if n <= 0 { return }
                var offset = 0
                if buf[0] >> 4 == 4 { offset = Int(buf[0] & 0x0F) * 4 } // IP-huvud ingår
                guard n > offset, buf[offset] == 0 else { continue } // 0 = echo reply
                let h = UInt32(bigEndian: from.sin_addr.s_addr)
                if wanted.contains(h), replies[h] == nil, let t = sentAt[h] {
                    replies[h] = Date().timeIntervalSince(t) * 1000
                }
            }
        }

        for (i, h) in hosts.enumerated() {
            var pkt = [UInt8](repeating: 0, count: 16)
            pkt[0] = 8 // echo request
            pkt[4] = UInt8(ident >> 8); pkt[5] = UInt8(ident & 0xFF)
            pkt[6] = UInt8((i >> 8) & 0xFF); pkt[7] = UInt8(i & 0xFF)
            let sum = checksum(pkt)
            pkt[2] = UInt8(sum >> 8); pkt[3] = UInt8(sum & 0xFF)

            var addr = NetInfo.sockaddrIn(NetInfo.ipString(h))
            sentAt[h] = Date()
            _ = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    sendto(fd, pkt, pkt.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            if i % 16 == 15 { usleep(3000); receiveAvailable() }
        }

        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline && replies.count < wanted.count {
            var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ms = Int32(max(1, deadline.timeIntervalSinceNow * 1000))
            if poll(&p, 1, ms) > 0 { receiveAvailable() }
        }
        return replies
    }

    private static func checksum(_ data: [UInt8]) -> UInt16 {
        var sum: UInt32 = 0
        var i = 0
        while i + 1 < data.count {
            sum += UInt32(data[i]) << 8 | UInt32(data[i + 1])
            i += 2
        }
        if i < data.count { sum += UInt32(data[i]) << 8 }
        while sum >> 16 != 0 { sum = (sum & 0xFFFF) + (sum >> 16) }
        return ~UInt16(sum)
    }
}

// MARK: - Bonjour

final class BonjourScanner: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
    struct Hit { var name: String; var types: Set<String>; var names: [String: String] = [:]; var model: String? }

    static let types = [
        "_http._tcp.", "_https._tcp.", "_ssh._tcp.", "_smb._tcp.", "_afpovertcp._tcp.", "_rfb._tcp.",
        "_airplay._tcp.", "_raop._tcp.", "_googlecast._tcp.", "_spotify-connect._tcp.", "_sonos._tcp.",
        "_ipp._tcp.", "_ipps._tcp.", "_printer._tcp.", "_pdl-datastream._tcp.", "_hap._tcp.",
        "_companion-link._tcp.", "_device-info._tcp.", "_workstation._tcp.", "_mqtt._tcp.",
        "_matter._tcp.", "_home-assistant._tcp.", "_amzn-wplay._tcp.", "_esphomelib._tcp."
    ]

    private var browsers: [NetServiceBrowser] = []
    private var services: [NetService] = []
    private(set) var hits: [String: Hit] = [:]

    func start() {
        for t in BonjourScanner.types {
            let b = NetServiceBrowser()
            b.delegate = self
            b.searchForServices(ofType: t, inDomain: "local.")
            browsers.append(b)
        }
    }

    func stop() {
        browsers.forEach { $0.stop() }
        services.forEach { $0.stop() }
    }

    func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
        services.append(service)
        service.delegate = self
        service.resolve(withTimeout: 3)
    }

    func netServiceDidResolveAddress(_ sender: NetService) {
        let type = sender.type
            .replacingOccurrences(of: "._tcp.", with: "")
            .replacingOccurrences(of: "._udp.", with: "")
            .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        for data in sender.addresses ?? [] {
            guard data.count >= MemoryLayout<sockaddr_in>.size else { continue }
            var sin = sockaddr_in()
            data.withUnsafeBytes { raw in
                _ = memcpy(&sin, raw.baseAddress!, MemoryLayout<sockaddr_in>.size)
            }
            guard sin.sin_family == sa_family_t(AF_INET) else { continue }
            let ip = NetInfo.ipString(UInt32(bigEndian: sin.sin_addr.s_addr))
            var hit = hits[ip] ?? Hit(name: sender.name, types: [])
            hit.types.insert(type)
            hit.names[type] = sender.name
            // TXT-posten innehåller ofta det vänliga namnet (fn) och modellen (md/am/model)
            if let txt = sender.txtRecordData() {
                let dict = NetService.dictionary(fromTXTRecord: txt)
                func value(_ k: String) -> String? {
                    guard let d = dict[k], let v = String(data: d, encoding: .utf8), !v.isEmpty else { return nil }
                    return v
                }
                if let fn = value("fn") { hit.names["friendly"] = fn }
                let modelKeys: [String]
                switch type {
                case "googlecast": modelKeys = ["md"]
                case "airplay", "raop": modelKeys = ["am", "model"]
                case "ipp", "ipps", "printer", "pdl-datastream": modelKeys = ["ty", "product"]
                default: modelKeys = ["model"]
                }
                if hit.model == nil || type == "device-info" || type == "googlecast" {
                    if let m = modelKeys.compactMap({ value($0) }).first { hit.model = m }
                }
            }
            hits[ip] = hit
        }
    }
}
