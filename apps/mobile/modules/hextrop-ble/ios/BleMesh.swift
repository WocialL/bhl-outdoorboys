import CoreBluetooth
import Foundation

// Same GATT layout and record stream as Android (see Records.kt):
//   service: per room (UUID from JS); RX 5a7a0001-…: central -> peripheral, write with response;
//   TX 5a7a0002-…: peripheral -> central, notify. Records: [type u8][len u32 BE][payload], ID first.
// iOS cannot put manufacturer data into its own advertisement, so an Android peer cannot tell an iPhone's
// id before connecting; duplicates are resolved after the id exchange (the link whose central has the
// smaller id is kept), exactly as on Android.

private let rxUUID = CBUUID(string: "5A7A0001-5349-4154-4B41-000000000001")
private let txUUID = CBUUID(string: "5A7A0002-5349-4154-4B41-000000000001")
private let companyId: UInt16 = 0xFFFF
private let recID: UInt8 = 1
private let recData: UInt8 = 2
private let maxPayload = 256 * 1024
private let maxLinks = 7
private let setupTimeout: TimeInterval = 20
private let cooldownTime: TimeInterval = 15
private let yieldTime: TimeInterval = 8

private func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }
private func unhex(_ s: String) -> Data {
  var d = Data()
  var i = s.startIndex
  while i < s.endIndex, let j = s.index(i, offsetBy: 2, limitedBy: s.endIndex) {
    if let b = UInt8(s[i..<j], radix: 16) { d.append(b) }
    i = j
  }
  return d
}

private func encodeRecord(_ type: UInt8, _ payload: Data) -> Data {
  var d = Data([type])
  let n = UInt32(payload.count).bigEndian
  withUnsafeBytes(of: n) { d.append(contentsOf: $0) }
  d.append(payload)
  return d
}

private final class Deframer {
  private var buf = Data()
  /// nil on a protocol error
  func feed(_ chunk: Data) -> [(UInt8, Data)]? {
    buf.append(chunk)
    var out: [(UInt8, Data)] = []
    var pos = buf.startIndex
    while buf.endIndex - pos >= 5 {
      let type = buf[pos]
      let len = Int(buf[pos + 1]) << 24 | Int(buf[pos + 2]) << 16 | Int(buf[pos + 3]) << 8 | Int(buf[pos + 4])
      if len > maxPayload { return nil }
      if buf.endIndex - pos - 5 < len { break }
      out.append((type, buf.subdata(in: (pos + 5)..<(pos + 5 + len))))
      pos += 5 + len
    }
    buf = buf.subdata(in: pos..<buf.endIndex)
    return out
  }
}

private final class Chunk {
  let bytes: Data
  let done: ((String?) -> Void)?
  init(_ b: Data, _ d: ((String?) -> Void)?) { bytes = b; done = d }
}

private class Link {
  let key: String
  let ident: UUID
  let central: Bool // we are the central of this connection
  var payloadSize = 20
  var open = false
  var peerId: String?
  let deframer = Deframer()
  var out: [Chunk] = []
  var inFlight = false
  let created = Date()
  init(key: String, ident: UUID, central: Bool) { self.key = key; self.ident = ident; self.central = central }
}

private final class CentralLink: Link {
  let peripheral: CBPeripheral
  var rx: CBCharacteristic?
  init(_ p: CBPeripheral) {
    peripheral = p
    super.init(key: "c:\(p.identifier.uuidString)", ident: p.identifier, central: true)
  }
}

private final class ServerLink: Link {
  let peer: CBCentral
  init(_ c: CBCentral) {
    peer = c
    super.init(key: "s:\(c.identifier.uuidString)", ident: c.identifier, central: false)
    payloadSize = max(20, c.maximumUpdateValueLength)
  }
}

final class BleMesh: NSObject, CBCentralManagerDelegate, CBPeripheralManagerDelegate, CBPeripheralDelegate {
  private let q = DispatchQueue(label: "hextrop-ble")
  private let emit: (String, [String: Any]) -> Void
  private var central: CBCentralManager?
  private var periph: CBPeripheralManager?
  private var tx: CBMutableCharacteristic?
  private var service: CBUUID?
  private var localId = ""
  private var wanted = false
  private var serviceAdded = false
  private var links: [String: Link] = [:]
  private var peers: [String: Link] = [:]
  private var cooldown: [UUID: Date] = [:]
  private var firstSeen: [UUID: Date] = [:]
  private var timer: DispatchSourceTimer?
  private var lastState = ""

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
    super.init()
  }

  // MARK: public API

  func start(serviceUuid: String, id: String) {
    q.async {
      let s = CBUUID(string: serviceUuid)
      if self.wanted && (s != self.service || id.lowercased() != self.localId) { self.stopInternal() }
      self.service = s
      self.localId = id.lowercased()
      self.wanted = true
      if self.central == nil {
        self.central = CBCentralManager(delegate: self, queue: self.q)
        self.periph = CBPeripheralManager(delegate: self, queue: self.q)
      } else {
        self.startIfReady()
      }
      self.startTimer()
    }
  }

  func stop() {
    q.async {
      self.wanted = false
      self.stopInternal()
      self.reportState()
    }
  }

  func send(peerId: String, data: Data, done: @escaping (String?) -> Void) {
    q.async {
      guard let l = self.peers[peerId], l.open else { return done("not connected") }
      self.sendRecord(l, recData, data, done)
    }
  }

  // MARK: lifecycle

  private func startIfReady() {
    guard wanted, let svc = service else { return }
    if let c = central, c.state == .poweredOn, !c.isScanning {
      c.scanForPeripherals(withServices: [svc], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    }
    if let p = periph, p.state == .poweredOn, !serviceAdded {
      let txc = CBMutableCharacteristic(type: txUUID, properties: [.notify], value: nil, permissions: [.readable])
      let rxc = CBMutableCharacteristic(type: rxUUID, properties: [.write], value: nil, permissions: [.writeable])
      let s = CBMutableService(type: svc, primary: true)
      s.characteristics = [rxc, txc]
      tx = txc
      serviceAdded = true
      p.add(s) // advertising starts in didAdd
    }
    reportState()
  }

  private func stopInternal() {
    for l in Array(links.values) { drop(l, "stopped", cool: false) }
    central?.stopScan()
    periph?.stopAdvertising()
    periph?.removeAllServices()
    serviceAdded = false
    tx = nil
    timer?.cancel()
    timer = nil
  }

  private func startTimer() {
    guard timer == nil else { return }
    let t = DispatchSource.makeTimerSource(queue: q)
    t.schedule(deadline: .now() + 2, repeating: 2)
    t.setEventHandler { [weak self] in self?.tick() }
    t.resume()
    timer = t
  }

  private func tick() {
    let now = Date()
    for l in Array(links.values) where l.peerId == nil && now.timeIntervalSince(l.created) > setupTimeout {
      drop(l, "setup timeout")
    }
    cooldown = cooldown.filter { $0.value > now }
    firstSeen = firstSeen.filter { now.timeIntervalSince($0.value) < 120 }
  }

  private func reportState() {
    let st: String
    let cs = central?.state ?? .unknown
    switch cs {
    case .unsupported: st = "unsupported"
    case .unauthorized: st = "unauthorized"
    case .poweredOff: st = "off"
    case .poweredOn: st = wanted ? "on" : "idle"
    default: st = "idle"
    }
    let adv = periph?.isAdvertising ?? false
    let scan = central?.isScanning ?? false
    let key = "\(st)/\(adv)/\(scan)/\(peers.count)"
    if key == lastState { return }
    lastState = key
    emit("state", ["state": st, "advertising": adv, "scanning": scan, "peers": peers.count])
  }

  // MARK: central role

  func centralManagerDidUpdateState(_ c: CBCentralManager) {
    if c.state == .poweredOn {
      startIfReady()
    } else {
      for l in Array(links.values) where l is CentralLink { drop(l, "bluetooth \(c.state.rawValue)", cool: false) }
    }
    reportState()
  }

  func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
    guard wanted else { return }
    let id = p.identifier
    let now = Date()
    if links["c:\(id.uuidString)"] != nil { return }
    if let cd = cooldown[id], cd > now { return }
    if links.count >= maxLinks { return }
    let seen = firstSeen[id] ?? now
    firstSeen[id] = seen
    if let m = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data, m.count == 10,
       m[m.startIndex] == UInt8(companyId & 0xff), m[m.startIndex + 1] == UInt8(companyId >> 8) {
      let pid = hex(m.subdata(in: (m.startIndex + 2)..<m.endIndex))
      if pid == localId || peers[pid] != nil { return }
      if localId > pid && now.timeIntervalSince(seen) < yieldTime { return }
    }
    let l = CentralLink(p)
    links[l.key] = l
    p.delegate = self
    c.connect(p, options: nil)
  }

  func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
    guard let svc = service, links["c:\(p.identifier.uuidString)"] != nil else { return }
    p.discoverServices([svc])
  }

  func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    if let l = links["c:\(p.identifier.uuidString)"] { drop(l, "connect failed") }
  }

  func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
    if let l = links["c:\(p.identifier.uuidString)"] { drop(l, "disconnected", disconnect: false) }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    guard let l = links["c:\(p.identifier.uuidString)"] else { return }
    guard error == nil, let s = p.services?.first(where: { $0.uuid == service }) else { return drop(l, "no hextrop service") }
    p.discoverCharacteristics([rxUUID, txUUID], for: s)
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
    guard let l = links["c:\(p.identifier.uuidString)"] as? CentralLink else { return }
    let rx = s.characteristics?.first(where: { $0.uuid == rxUUID })
    let txc = s.characteristics?.first(where: { $0.uuid == txUUID })
    guard error == nil, let rx, let txc else { return drop(l, "no hextrop characteristics") }
    l.rx = rx
    p.setNotifyValue(true, for: txc)
  }

  func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor ch: CBCharacteristic, error: Error?) {
    guard let l = links["c:\(p.identifier.uuidString)"] else { return }
    guard error == nil, ch.isNotifying else { return drop(l, "subscribe failed") }
    l.payloadSize = max(20, min(512, p.maximumWriteValueLength(for: .withResponse)))
    l.open = true
    sendRecord(l, recID, unhex(localId), nil)
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor ch: CBCharacteristic, error: Error?) {
    guard let l = links["c:\(p.identifier.uuidString)"] else { return }
    chunkDone(l, error == nil)
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
    guard ch.uuid == txUUID, error == nil, let v = ch.value, let l = links["c:\(p.identifier.uuidString)"] else { return }
    onChunk(l, v)
  }

  // MARK: peripheral role

  func peripheralManagerDidUpdateState(_ p: CBPeripheralManager) {
    if p.state == .poweredOn {
      startIfReady()
    } else {
      serviceAdded = false
      for l in Array(links.values) where l is ServerLink { drop(l, "bluetooth \(p.state.rawValue)", cool: false) }
    }
    reportState()
  }

  func peripheralManager(_ p: CBPeripheralManager, didAdd s: CBService, error: Error?) {
    guard error == nil, let svc = service, wanted else { return }
    p.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [svc]])
  }

  func peripheralManagerDidStartAdvertising(_ p: CBPeripheralManager, error: Error?) {
    reportState()
  }

  func peripheralManager(_ p: CBPeripheralManager, central c: CBCentral, didSubscribeTo ch: CBCharacteristic) {
    guard wanted, ch.uuid == txUUID else { return }
    let key = "s:\(c.identifier.uuidString)"
    if links[key] != nil { return }
    let l = ServerLink(c)
    links[key] = l
    l.open = true
    sendRecord(l, recID, unhex(localId), nil)
  }

  func peripheralManager(_ p: CBPeripheralManager, central c: CBCentral, didUnsubscribeFrom ch: CBCharacteristic) {
    if let l = links["s:\(c.identifier.uuidString)"] { drop(l, "unsubscribed", disconnect: false) }
  }

  func peripheralManager(_ p: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
    guard let first = requests.first else { return }
    for r in requests where r.characteristic.uuid != rxUUID || r.offset != 0 {
      p.respond(to: first, withResult: r.offset != 0 ? .invalidOffset : .requestNotSupported)
      return
    }
    p.respond(to: first, withResult: .success)
    for r in requests {
      guard let v = r.value, let l = links["s:\(r.central.identifier.uuidString)"] else { continue }
      onChunk(l, v)
    }
  }

  func peripheralManagerIsReady(toUpdateSubscribers p: CBPeripheralManager) {
    // the notification queue drained: resume every server link that was waiting
    for l in links.values where l is ServerLink && l.inFlight {
      l.inFlight = false
      pump(l)
    }
  }

  // MARK: records

  private func sendRecord(_ l: Link, _ type: UInt8, _ payload: Data, _ done: ((String?) -> Void)?) {
    let rec = encodeRecord(type, payload)
    var i = rec.startIndex
    while i < rec.endIndex {
      let end = min(rec.endIndex, i + l.payloadSize)
      l.out.append(Chunk(rec.subdata(in: i..<end), end == rec.endIndex ? done : nil))
      i = end
    }
    pump(l)
  }

  private func pump(_ l: Link) {
    guard !l.inFlight, l.open, let c = l.out.first else { return }
    if let cl = l as? CentralLink {
      guard let rx = cl.rx else { return }
      l.inFlight = true
      cl.peripheral.writeValue(c.bytes, for: rx, type: .withResponse)
    } else if let sl = l as? ServerLink, let txc = tx, let p = periph {
      // updateValue returns false when the transmit queue is full; peripheralManagerIsReady resumes us
      while let c = sl.out.first {
        if !p.updateValue(c.bytes, for: txc, onSubscribedCentrals: [sl.peer]) {
          sl.inFlight = true
          return
        }
        sl.out.removeFirst()
        c.done?(nil)
      }
    }
  }

  private func chunkDone(_ l: Link, _ ok: Bool) {
    guard l.inFlight else { return }
    l.inFlight = false
    if !ok { return drop(l, "write error") }
    if !l.out.isEmpty { l.out.removeFirst().done?(nil) }
    pump(l)
  }

  private func onChunk(_ l: Link, _ chunk: Data) {
    guard let recs = l.deframer.feed(chunk) else { return drop(l, "bad stream") }
    for (type, payload) in recs {
      guard links[l.key] === l else { return }
      switch type {
      case recID: onId(l, payload)
      case recData:
        if let pid = l.peerId, peers[pid] === l {
          emit("message", ["peerId": pid, "data": payload.base64EncodedString()])
        }
      default: break // unknown record types are ignored
      }
    }
  }

  private func onId(_ l: Link, _ payload: Data) {
    guard payload.count == 8, l.peerId == nil else { return drop(l, "bad id") }
    let pid = hex(payload)
    if pid == localId { return drop(l, "self") }
    l.peerId = pid
    if let existing = peers[pid], existing !== l {
      let keepNew = l.central == (localId < pid)
      if !keepNew { return drop(l, "duplicate", cool: false) }
      drop(existing, "duplicate", cool: false)
    }
    peers[pid] = l
    emit("peerConnected", ["peerId": pid, "role": l.central ? "central" : "peripheral"])
    reportState()
  }

  private func drop(_ l: Link, _ reason: String, cool: Bool = true, disconnect: Bool = true) {
    guard links[l.key] === l else { return }
    links.removeValue(forKey: l.key)
    l.open = false
    let pending = l.out
    l.out = []
    pending.forEach { $0.done?(reason) }
    // A peripheral cannot disconnect a central on iOS; the central side drops it by the same rule.
    if disconnect, let cl = l as? CentralLink { central?.cancelPeripheralConnection(cl.peripheral) }
    if cool { cooldown[l.ident] = Date().addingTimeInterval(cooldownTime) }
    if let pid = l.peerId, peers[pid] === l {
      peers.removeValue(forKey: pid)
      emit("peerDisconnected", ["peerId": pid, "reason": reason])
      reportState()
    }
  }
}
