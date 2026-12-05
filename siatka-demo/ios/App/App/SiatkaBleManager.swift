import Foundation
import CoreBluetooth

enum SiatkaBleUUIDs {
    static let service = CBUUID(string: "7A1D0001-5A7A-4B0E-9E11-51A7CA000001")
    static let rxCharacteristic = CBUUID(string: "7A1D0002-5A7A-4B0E-9E11-51A7CA000001")
    static let txCharacteristic = CBUUID(string: "7A1D0003-5A7A-4B0E-9E11-51A7CA000001")
    static let identityCharacteristic = CBUUID(string: "7A1D0004-5A7A-4B0E-9E11-51A7CA000001")
}

protocol SiatkaBleManagerDelegate: AnyObject {
    func bleManager(_ manager: SiatkaBleManager, didUpdateStatus status: [String: Any])
    func bleManager(_ manager: SiatkaBleManager, didUpdatePeers peers: [[String: Any]])
    func bleManager(_ manager: SiatkaBleManager, didConnectPeer peer: [String: Any])
    func bleManager(_ manager: SiatkaBleManager, didReceiveFrame payload: [String: Any])
    func bleManager(_ manager: SiatkaBleManager, didReportError message: String)
}

final class SiatkaBleManager: NSObject {
    private enum PacketConstants {
        static let magic0: UInt8 = 0x53 // 'S'
        static let magic1: UInt8 = 0x4B // 'K'
        static let headerSize = 10
        static let maxChunkPayload = 168
        static let reconnectCooldownSec: TimeInterval = 2.5
        static let reassemblyTtlSec: TimeInterval = 25.0
        static let maxSeenMessageIds = 128
    }

    private final class CentralPeerLink {
        let id: String
        var peripheral: CBPeripheral
        var rssi: Int?
        var remoteUserId: Int?
        var remoteCallsign: String?
        var rxCharacteristic: CBCharacteristic?
        var txCharacteristic: CBCharacteristic?
        var identityCharacteristic: CBCharacteristic?
        var isReady = false
        var lastSeenAt: Date
        var lastDisconnectAt: Date?
        var writeQueue: [Data] = []
        var isWriting = false

        init(id: String, peripheral: CBPeripheral, rssi: Int?) {
            self.id = id
            self.peripheral = peripheral
            self.rssi = rssi
            self.lastSeenAt = Date()
        }
    }

    private final class SubscribedCentralLink {
        let id: String
        let central: CBCentral
        var subscribedAt: Date

        init(central: CBCentral) {
            self.id = "central:\(central.identifier.uuidString)"
            self.central = central
            self.subscribedAt = Date()
        }
    }

    private struct OutgoingNotifyItem {
        let central: CBCentral
        let data: Data
    }

    private struct ReassemblyBuffer {
        let totalChunks: Int
        var chunks: [Int: Data]
        let createdAt: Date
    }

    weak var delegate: SiatkaBleManagerDelegate?

    private let bleQueue = DispatchQueue(label: "pl.siatka.ble.p2p", qos: .userInitiated)
    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?

    private var isRunning = false
    private var localUserId = 1
    private var localCallsign = "Ratownik #1"

    private var txCharacteristic: CBMutableCharacteristic?
    private var identityCharacteristic: CBMutableCharacteristic?
    private var serviceAdded = false
    private var isAddingService = false

    private var centralPeers: [UUID: CentralPeerLink] = [:]
    private var subscribedCentrals: [UUID: SubscribedCentralLink] = [:]
    private var notifyQueue: [OutgoingNotifyItem] = []

    private var reassemblyBuffers: [String: ReassemblyBuffer] = [:]
    private var seenMessageIds: [UInt32] = []

    func start(userId: Int?, callsign: String?, completion: @escaping ([String: Any]) -> Void) {
        bleQueue.async { [weak self] in
            guard let self else { return }
            if let userId {
                self.localUserId = userId
            }
            if let callsign, !callsign.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                self.localCallsign = callsign
            } else {
                self.localCallsign = "Ratownik #\(self.localUserId)"
            }

            self.isRunning = true
            self.ensureManagersInitialized()
            self.syncRadioActivity()
            let status = self.buildStatusDictionary()
            DispatchQueue.main.async {
                completion(status)
            }
            self.emitStatus()
        }
    }

    func stop(completion: @escaping ([String: Any]) -> Void) {
        bleQueue.async { [weak self] in
            guard let self else { return }
            self.isRunning = false
            self.centralManager?.stopScan()
            self.peripheralManager?.stopAdvertising()
            for link in self.centralPeers.values {
                link.writeQueue.removeAll()
                link.isWriting = false
                if link.peripheral.state == .connected || link.peripheral.state == .connecting {
                    self.centralManager?.cancelPeripheralConnection(link.peripheral)
                }
            }
            self.centralPeers.removeAll()
            self.subscribedCentrals.removeAll()
            self.notifyQueue.removeAll()
            self.reassemblyBuffers.removeAll()

            let status = self.buildStatusDictionary()
            DispatchQueue.main.async {
                completion(status)
            }
            self.emitPeers()
            self.emitStatus()
        }
    }

    func setLocalIdentity(userId: Int, callsign: String?, completion: @escaping () -> Void) {
        bleQueue.async { [weak self] in
            guard let self else { return }
            self.localUserId = userId
            if let callsign, !callsign.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                self.localCallsign = callsign
            } else {
                self.localCallsign = "Ratownik #\(userId)"
            }
            if self.isRunning, let peripheralManager = self.peripheralManager, peripheralManager.state == .poweredOn, self.serviceAdded {
                peripheralManager.stopAdvertising()
                self.startAdvertisingIfPossible()
            }
            DispatchQueue.main.async {
                completion()
            }
            self.emitStatus()
        }
    }

    func getStatus(completion: @escaping ([String: Any]) -> Void) {
        bleQueue.async { [weak self] in
            guard let self else { return }
            let status = self.buildStatusDictionary()
            DispatchQueue.main.async {
                completion(status)
            }
        }
    }

    func broadcastFrame(base64: String, peerId: String?, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        bleQueue.async { [weak self] in
            guard let self else { return }
            guard let payload = Data(base64Encoded: base64.trimmingCharacters(in: .whitespacesAndNewlines)), !payload.isEmpty else {
                let err = NSError(domain: "SiatkaBle", code: 400, userInfo: [NSLocalizedDescriptionKey: "Nieprawidłowa ramka Base64 do wysłania przez BLE."])
                DispatchQueue.main.async { completion(.failure(err)) }
                return
            }

            let messageId = UInt32.random(in: 1...UInt32.max)
            self.recordSeenMessageId(messageId)

            var targetCount = 0

            for link in self.centralPeers.values where link.isReady && link.peripheral.state == .connected {
                if let peerId, peerId != link.id { continue }
                guard let rxChar = link.rxCharacteristic else { continue }
                let available = link.peripheral.maximumWriteValueLength(for: .withResponse) - PacketConstants.headerSize
                let maxPayload = max(10, min(available, PacketConstants.maxChunkPayload))
                let packets = self.makePackets(payload: payload, messageId: messageId, maxPayloadSize: maxPayload)
                link.writeQueue.append(contentsOf: packets)
                self.drainWriteQueue(for: link, rxChar: rxChar)
                targetCount += 1
            }

            for subscriber in self.subscribedCentrals.values {
                if let peerId, peerId != subscriber.id { continue }
                let available = subscriber.central.maximumUpdateValueLength - PacketConstants.headerSize
                let maxPayload = max(10, min(available, PacketConstants.maxChunkPayload))
                let packets = self.makePackets(payload: payload, messageId: messageId, maxPayloadSize: maxPayload)
                for packet in packets {
                    self.notifyQueue.append(OutgoingNotifyItem(central: subscriber.central, data: packet))
                }
                targetCount += 1
            }

            self.drainNotifyQueue()

            let result: [String: Any] = [
                "messageId": Int(messageId),
                "byteLength": payload.count,
                "peerCount": targetCount
            ]
            DispatchQueue.main.async {
                completion(.success(result))
            }
        }
    }

    // MARK: - Setup & Radio Lifecycle

    private func ensureManagersInitialized() {
        if centralManager == nil {
            centralManager = CBCentralManager(
                delegate: self,
                queue: bleQueue,
                options: [CBCentralManagerOptionShowPowerAlertKey: true]
            )
        }
        if peripheralManager == nil {
            peripheralManager = CBPeripheralManager(
                delegate: self,
                queue: bleQueue,
                options: [CBPeripheralManagerOptionShowPowerAlertKey: true]
            )
        }
    }

    private func syncRadioActivity() {
        guard isRunning else { return }

        if let centralManager, centralManager.state == .poweredOn, !centralManager.isScanning {
            centralManager.scanForPeripherals(
                withServices: [SiatkaBleUUIDs.service],
                options: [CBCentralManagerScanOptionAllowDuplicatesKey: true]
            )
        }

        if let peripheralManager, peripheralManager.state == .poweredOn {
            if !serviceAdded && !isAddingService {
                setupPeripheralService(on: peripheralManager)
            } else if serviceAdded && !peripheralManager.isAdvertising {
                startAdvertisingIfPossible()
            }
        }
    }

    private func setupPeripheralService(on manager: CBPeripheralManager) {
        isAddingService = true
        manager.removeAllServices()

        let rxChar = CBMutableCharacteristic(
            type: SiatkaBleUUIDs.rxCharacteristic,
            properties: [.write, .writeWithoutResponse],
            value: nil,
            permissions: [.writeable]
        )

        let txChar = CBMutableCharacteristic(
            type: SiatkaBleUUIDs.txCharacteristic,
            properties: [.notify],
            value: nil,
            permissions: [.readable]
        )

        let identityChar = CBMutableCharacteristic(
            type: SiatkaBleUUIDs.identityCharacteristic,
            properties: [.read],
            value: nil,
            permissions: [.readable]
        )

        let service = CBMutableService(type: SiatkaBleUUIDs.service, primary: true)
        service.characteristics = [rxChar, txChar, identityChar]

        txCharacteristic = txChar
        identityCharacteristic = identityChar
        manager.add(service)
    }

    private func startAdvertisingIfPossible() {
        guard isRunning, let peripheralManager, peripheralManager.state == .poweredOn, serviceAdded else { return }
        let localName = "SIATKA-\(localUserId)"
        peripheralManager.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [SiatkaBleUUIDs.service],
            CBAdvertisementDataLocalNameKey: localName
        ])
    }

    // MARK: - Packet Framing & Reassembly

    private func makePackets(payload: Data, messageId: UInt32, maxPayloadSize: Int) -> [Data] {
        let chunkSize = max(1, maxPayloadSize)
        let totalChunks = max(1, Int(ceil(Double(payload.count) / Double(chunkSize))))
        var packets: [Data] = []
        packets.reserveCapacity(totalChunks)

        for chunkIndex in 0..<totalChunks {
            let start = chunkIndex * chunkSize
            let end = min(start + chunkSize, payload.count)
            let slice = payload.subdata(in: start..<end)

            var packet = Data(capacity: PacketConstants.headerSize + slice.count)
            packet.append(PacketConstants.magic0)
            packet.append(PacketConstants.magic1)
            appendUInt32(messageId, to: &packet)
            appendUInt16(UInt16(chunkIndex), to: &packet)
            appendUInt16(UInt16(totalChunks), to: &packet)
            packet.append(slice)
            packets.append(packet)
        }
        return packets
    }

    private func appendUInt32(_ value: UInt32, to data: inout Data) {
        var bigEndian = value.bigEndian
        withUnsafeBytes(of: &bigEndian) { data.append(contentsOf: $0) }
    }

    private func appendUInt16(_ value: UInt16, to data: inout Data) {
        var bigEndian = value.bigEndian
        withUnsafeBytes(of: &bigEndian) { data.append(contentsOf: $0) }
    }

    private func handleIncomingChunk(_ rawData: Data, linkId: String, peerId: String, rssi: Int?, fromUserId: Int?, fromCallsign: String?, transport: String) {
        let bytes = [UInt8](rawData)
        guard bytes.count >= PacketConstants.headerSize else { return }
        guard bytes[0] == PacketConstants.magic0, bytes[1] == PacketConstants.magic1 else { return }

        let messageId = (UInt32(bytes[2]) << 24)
            | (UInt32(bytes[3]) << 16)
            | (UInt32(bytes[4]) << 8)
            | UInt32(bytes[5])
        let chunkIndex = Int((UInt16(bytes[6]) << 8) | UInt16(bytes[7]))
        let totalChunks = Int((UInt16(bytes[8]) << 8) | UInt16(bytes[9]))

        guard totalChunks > 0, chunkIndex >= 0, chunkIndex < totalChunks else { return }
        let chunkPayload = Data(bytes[PacketConstants.headerSize..<bytes.count])

        if seenMessageIds.contains(messageId) {
            return
        }

        pruneExpiredBuffers()

        let bufferKey = "\(linkId):\(messageId)"
        if totalChunks == 1 {
            emitAssembledPayload(
                chunkPayload,
                messageId: messageId,
                peerId: peerId,
                rssi: rssi,
                fromUserId: fromUserId,
                fromCallsign: fromCallsign,
                transport: transport
            )
            return
        }

        var buffer = reassemblyBuffers[bufferKey] ?? ReassemblyBuffer(totalChunks: totalChunks, chunks: [:], createdAt: Date())
        buffer.chunks[chunkIndex] = chunkPayload
        reassemblyBuffers[bufferKey] = buffer

        guard buffer.chunks.count == buffer.totalChunks else { return }
        reassemblyBuffers.removeValue(forKey: bufferKey)

        var assembled = Data()
        for index in 0..<buffer.totalChunks {
            guard let part = buffer.chunks[index] else { return }
            assembled.append(part)
        }

        emitAssembledPayload(
            assembled,
            messageId: messageId,
            peerId: peerId,
            rssi: rssi,
            fromUserId: fromUserId,
            fromCallsign: fromCallsign,
            transport: transport
        )
    }

    private func emitAssembledPayload(_ data: Data, messageId: UInt32, peerId: String, rssi: Int?, fromUserId: Int?, fromCallsign: String?, transport: String) {
        guard !data.isEmpty else { return }
        if seenMessageIds.contains(messageId) { return }
        recordSeenMessageId(messageId)

        var payload: [String: Any] = [
            "base64": data.base64EncodedString(),
            "byteLength": data.count,
            "messageId": Int(messageId),
            "fromPeerId": peerId,
            "transport": transport
        ]
        if let rssi { payload["rssi"] = rssi }
        if let fromUserId { payload["fromUserId"] = fromUserId }
        if let fromCallsign { payload["fromCallsign"] = fromCallsign }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didReceiveFrame: payload)
        }
    }

    private func recordSeenMessageId(_ messageId: UInt32) {
        if !seenMessageIds.contains(messageId) {
            seenMessageIds.append(messageId)
            if seenMessageIds.count > PacketConstants.maxSeenMessageIds {
                seenMessageIds.removeFirst(seenMessageIds.count - PacketConstants.maxSeenMessageIds)
            }
        }
    }

    private func pruneExpiredBuffers() {
        let cutoff = Date().addingTimeInterval(-PacketConstants.reassemblyTtlSec)
        reassemblyBuffers = reassemblyBuffers.filter { $0.value.createdAt > cutoff }
    }

    // MARK: - Outgoing Queues

    private func drainWriteQueue(for link: CentralPeerLink, rxChar: CBCharacteristic) {
        guard !link.isWriting, !link.writeQueue.isEmpty, link.peripheral.state == .connected else { return }
        let packet = link.writeQueue.removeFirst()
        link.isWriting = true
        link.peripheral.writeValue(packet, for: rxChar, type: .withResponse)
    }

    private func drainNotifyQueue() {
        guard let peripheralManager, peripheralManager.state == .poweredOn, let txCharacteristic else { return }
        while !notifyQueue.isEmpty {
            let item = notifyQueue[0]
            if subscribedCentrals[item.central.identifier] == nil {
                notifyQueue.removeFirst()
                continue
            }
            let sent = peripheralManager.updateValue(item.data, for: txCharacteristic, onSubscribedCentrals: [item.central])
            if sent {
                notifyQueue.removeFirst()
            } else {
                // CoreBluetooth transmit queue is temporarily full; peripheralManagerIsReady(toUpdateSubscribers:) will resume.
                break
            }
        }
    }

    // MARK: - Identity & Status Snapshots

    private func encodedIdentityData() -> Data {
        let info: [String: Any] = [
            "userId": localUserId,
            "callsign": localCallsign
        ]
        return (try? JSONSerialization.data(withJSONObject: info)) ?? Data()
    }

    private func authorizationLabel() -> String {
        switch CBManager.authorization {
        case .allowedAlways: return "allowed"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "not_determined"
        @unknown default: return "unknown"
        }
    }

    private func stateLabel(_ state: CBManagerState?) -> String {
        guard let state else { return "uninitialized" }
        switch state {
        case .poweredOn: return "powered_on"
        case .poweredOff: return "powered_off"
        case .unauthorized: return "unauthorized"
        case .unsupported: return "unsupported"
        case .resetting: return "resetting"
        case .unknown: return "unknown"
        @unknown default: return "unknown"
        }
    }

    private func buildPeersArray() -> [[String: Any]] {
        var result: [[String: Any]] = []

        for link in centralPeers.values.sorted(by: { ($0.rssi ?? -999) > ($1.rssi ?? -999) }) {
            let state: String
            if link.isReady && link.peripheral.state == .connected {
                state = "connected"
            } else if link.peripheral.state == .connecting || link.peripheral.state == .connected {
                state = "connecting"
            } else {
                state = "discovered"
            }

            var item: [String: Any] = [
                "peerId": link.id,
                "role": "central",
                "state": state,
                "callsign": link.remoteCallsign ?? link.peripheral.name ?? "iPhone \(link.id.prefix(6))"
            ]
            if let rssi = link.rssi { item["rssi"] = rssi }
            if let remoteUserId = link.remoteUserId { item["userId"] = remoteUserId }
            result.append(item)
        }

        for subscriber in subscribedCentrals.values {
            var item: [String: Any] = [
                "peerId": subscriber.id,
                "role": "peripheral",
                "state": "connected",
                "callsign": "iPhone (Subskrybent BLE)"
            ]
            item["mtu"] = subscriber.central.maximumUpdateValueLength
            result.append(item)
        }

        return result
    }

    private func buildStatusDictionary() -> [String: Any] {
        return [
            "isRunning": isRunning,
            "isScanning": centralManager?.isScanning ?? false,
            "isAdvertising": peripheralManager?.isAdvertising ?? false,
            "centralState": stateLabel(centralManager?.state),
            "peripheralState": stateLabel(peripheralManager?.state),
            "authorization": authorizationLabel(),
            "localUserId": localUserId,
            "localCallsign": localCallsign,
            "peers": buildPeersArray()
        ]
    }

    private func emitStatus() {
        let status = buildStatusDictionary()
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didUpdateStatus: status)
        }
    }

    private func emitPeers() {
        let peers = buildPeersArray()
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didUpdatePeers: peers)
        }
    }

    private func emitPeerConnected(_ link: CentralPeerLink) {
        var peer: [String: Any] = [
            "peerId": link.id,
            "role": "central",
            "state": "connected",
            "callsign": link.remoteCallsign ?? link.peripheral.name ?? "iPhone \(link.id.prefix(6))"
        ]
        if let rssi = link.rssi { peer["rssi"] = rssi }
        if let userId = link.remoteUserId { peer["userId"] = userId }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didConnectPeer: peer)
        }
    }

    private func emitSubscribedPeerConnected(_ subscriber: SubscribedCentralLink) {
        let peer: [String: Any] = [
            "peerId": subscriber.id,
            "role": "peripheral",
            "state": "connected",
            "callsign": "iPhone (Subskrybent BLE)"
        ]
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didConnectPeer: peer)
        }
    }

    private func emitError(_ message: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.bleManager(self, didReportError: message)
        }
    }
}

// MARK: - CBCentralManagerDelegate

extension SiatkaBleManager: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if isRunning && central.state == .poweredOn {
            syncRadioActivity()
        } else if central.state == .poweredOff {
            emitError("Bluetooth w iPhone’ie jest wyłączony.")
        } else if central.state == .unauthorized {
            emitError("Brak zgody na Bluetooth w Ustawieniach iOS.")
        }
        emitStatus()
    }

    func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        guard isRunning else { return }
        let rssiValue = RSSI.intValue == 127 ? nil : RSSI.intValue
        let advName = advertisementData[CBAdvertisementDataLocalNameKey] as? String

        let link: CentralPeerLink
        if let existing = centralPeers[peripheral.identifier] {
            link = existing
            link.peripheral = peripheral
            link.lastSeenAt = Date()
            if let rssiValue { link.rssi = rssiValue }
            if let advName, link.remoteCallsign == nil { link.remoteCallsign = advName }
        } else {
            link = CentralPeerLink(id: peripheral.identifier.uuidString, peripheral: peripheral, rssi: rssiValue)
            link.remoteCallsign = advName ?? peripheral.name
            centralPeers[peripheral.identifier] = link
            emitPeers()
        }

        if peripheral.state == .disconnected {
            if let lastDisconnect = link.lastDisconnectAt,
               Date().timeIntervalSince(lastDisconnect) < PacketConstants.reconnectCooldownSec {
                return
            }
            peripheral.delegate = self
            central.connect(peripheral, options: nil)
            emitPeers()
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard let link = centralPeers[peripheral.identifier] else { return }
        link.isReady = false
        link.rxCharacteristic = nil
        link.txCharacteristic = nil
        link.identityCharacteristic = nil
        peripheral.delegate = self
        peripheral.discoverServices([SiatkaBleUUIDs.service])
        emitPeers()
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if let link = centralPeers[peripheral.identifier] {
            link.isReady = false
            link.isWriting = false
            link.writeQueue.removeAll()
            link.lastDisconnectAt = Date()
        }
        if let error {
            emitError("Błąd połączenia BLE: \(error.localizedDescription)")
        }
        emitPeers()
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if let link = centralPeers[peripheral.identifier] {
            link.isReady = false
            link.isWriting = false
            link.writeQueue.removeAll()
            link.rxCharacteristic = nil
            link.txCharacteristic = nil
            link.lastDisconnectAt = Date()
        }
        emitPeers()
        emitStatus()
    }
}

// MARK: - CBPeripheralDelegate

extension SiatkaBleManager: CBPeripheralDelegate {
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error {
            emitError("Nie udało się odczytać usług GATT: \(error.localizedDescription)")
            return
        }
        guard let services = peripheral.services else { return }
        for service in services where service.uuid == SiatkaBleUUIDs.service {
            peripheral.discoverCharacteristics(
                [SiatkaBleUUIDs.rxCharacteristic, SiatkaBleUUIDs.txCharacteristic, SiatkaBleUUIDs.identityCharacteristic],
                for: service
            )
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        if let error {
            emitError("Błąd odczytu charakterystyk GATT: \(error.localizedDescription)")
            return
        }
        guard let link = centralPeers[peripheral.identifier], let characteristics = service.characteristics else { return }

        for characteristic in characteristics {
            if characteristic.uuid == SiatkaBleUUIDs.rxCharacteristic {
                link.rxCharacteristic = characteristic
            } else if characteristic.uuid == SiatkaBleUUIDs.txCharacteristic {
                link.txCharacteristic = characteristic
                peripheral.setNotifyValue(true, for: characteristic)
            } else if characteristic.uuid == SiatkaBleUUIDs.identityCharacteristic {
                link.identityCharacteristic = characteristic
                peripheral.readValue(for: characteristic)
            }
        }

        if link.rxCharacteristic != nil && !link.isReady {
            link.isReady = true
            emitPeers()
            emitStatus()
            emitPeerConnected(link)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        if let error {
            emitError("Błąd odbioru danych BLE: \(error.localizedDescription)")
            return
        }
        guard let link = centralPeers[peripheral.identifier], let data = characteristic.value else { return }

        if characteristic.uuid == SiatkaBleUUIDs.identityCharacteristic {
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let userId = json["userId"] as? Int {
                    link.remoteUserId = userId
                }
                if let callsign = json["callsign"] as? String {
                    link.remoteCallsign = callsign
                }
                emitPeers()
            }
            return
        }

        if characteristic.uuid == SiatkaBleUUIDs.txCharacteristic {
            handleIncomingChunk(
                data,
                linkId: "peripheral:\(peripheral.identifier.uuidString)",
                peerId: link.id,
                rssi: link.rssi,
                fromUserId: link.remoteUserId,
                fromCallsign: link.remoteCallsign,
                transport: "BLE_NOTIFY"
            )
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let link = centralPeers[peripheral.identifier] else { return }
        link.isWriting = false
        if let error {
            link.writeQueue.removeAll()
            emitError("Błąd zapisu ramki BLE: \(error.localizedDescription)")
            return
        }
        if let rxChar = link.rxCharacteristic {
            drainWriteQueue(for: link, rxChar: rxChar)
        }
    }
}

// MARK: - CBPeripheralManagerDelegate

extension SiatkaBleManager: CBPeripheralManagerDelegate {
    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if isRunning && peripheral.state == .poweredOn {
            syncRadioActivity()
        } else if peripheral.state == .poweredOff {
            serviceAdded = false
            isAddingService = false
        }
        emitStatus()
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        isAddingService = false
        if let error {
            serviceAdded = false
            emitError("Nie można uruchomić serwera GATT: \(error.localizedDescription)")
            emitStatus()
            return
        }
        serviceAdded = true
        startAdvertisingIfPossible()
        emitStatus()
    }

    func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
        if let error {
            emitError("Nie można rozgłaszać BLE: \(error.localizedDescription)")
        }
        emitStatus()
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didSubscribeTo characteristic: CBCharacteristic) {
        guard characteristic.uuid == SiatkaBleUUIDs.txCharacteristic else { return }
        let subscriber = SubscribedCentralLink(central: central)
        subscribedCentrals[central.identifier] = subscriber
        emitPeers()
        emitStatus()
        emitSubscribedPeerConnected(subscriber)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom characteristic: CBCharacteristic) {
        guard characteristic.uuid == SiatkaBleUUIDs.txCharacteristic else { return }
        subscribedCentrals.removeValue(forKey: central.identifier)
        notifyQueue.removeAll { $0.central.identifier == central.identifier }
        emitPeers()
        emitStatus()
    }

    func peripheralManagerIsReady(toUpdateSubscribers peripheral: CBPeripheralManager) {
        drainNotifyQueue()
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        guard request.characteristic.uuid == SiatkaBleUUIDs.identityCharacteristic else {
            peripheral.respond(to: request, withResult: .attributeNotFound)
            return
        }
        let data = encodedIdentityData()
        if request.offset > data.count {
            peripheral.respond(to: request, withResult: .invalidOffset)
            return
        }
        request.value = data.subdata(in: request.offset..<data.count)
        peripheral.respond(to: request, withResult: .success)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        guard let firstRequest = requests.first else { return }
        for request in requests {
            guard request.characteristic.uuid == SiatkaBleUUIDs.rxCharacteristic else {
                peripheral.respond(to: firstRequest, withResult: .attributeNotFound)
                return
            }
            if let data = request.value {
                handleIncomingChunk(
                    data,
                    linkId: "central:\(request.central.identifier.uuidString)",
                    peerId: "central:\(request.central.identifier.uuidString)",
                    rssi: nil,
                    fromUserId: nil,
                    fromCallsign: nil,
                    transport: "BLE_WRITE"
                )
            }
        }
        peripheral.respond(to: firstRequest, withResult: .success)
    }
}
