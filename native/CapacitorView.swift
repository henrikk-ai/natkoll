// Ersätter Capacitors CapacitorView.swift (kopieras in av script/setup-native.mjs).
// Innehåller: SwiftUI-vyn, en bridge-controller som registrerar pluginet, och själva NetScan-pluginet.

import SwiftUI
import Capacitor
import CoreLocation
import NetworkExtension
import Darwin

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
        CAPPluginMethod(name: "speedTest", returnType: CAPPluginReturnPromise)
    ]

    /// Portar som används för att upptäcka enheter. Både "öppen" och "nekad" betyder att enheten finns.
    static let discoveryPorts = [80, 443, 22, 53, 445, 139, 62078, 8080, 554, 7000, 502, 8899, 1883, 9100]

    private var locationManager: CLLocationManager?
    private var pendingWifiCalls: [CAPPluginCall] = []
    private var scanRunning = false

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
