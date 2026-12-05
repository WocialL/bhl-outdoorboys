import Foundation
import Capacitor

@objc(SiatkaBlePlugin)
public class SiatkaBlePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SiatkaBlePlugin"
    public let jsName = "SiatkaBle"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLocalIdentity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "broadcastFrame", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendFrameToPeer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise)
    ]

    private var manager: SiatkaBleManager?

    override public func load() {
        super.load()
        let bleManager = SiatkaBleManager()
        bleManager.delegate = self
        manager = bleManager
    }

    @objc func start(_ call: CAPPluginCall) {
        let userId = call.getInt("userId")
        let callsign = call.getString("callsign")
        manager?.start(userId: userId, callsign: callsign) { status in
            call.resolve(status)
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        manager?.stop { status in
            call.resolve(status)
        }
    }

    @objc func setLocalIdentity(_ call: CAPPluginCall) {
        guard let userId = call.getInt("userId") else {
            call.reject("Wymagane jest pole userId.")
            return
        }
        let callsign = call.getString("callsign")
        manager?.setLocalIdentity(userId: userId, callsign: callsign) {
            call.resolve()
        }
    }

    @objc func broadcastFrame(_ call: CAPPluginCall) {
        guard let base64 = call.getString("base64"), !base64.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            call.reject("Wymagane jest pole base64.")
            return
        }
        manager?.broadcastFrame(base64: base64, peerId: nil) { result in
            switch result {
            case .success(let data):
                call.resolve(data)
            case .failure(let error):
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func sendFrameToPeer(_ call: CAPPluginCall) {
        guard let peerId = call.getString("peerId"), !peerId.isEmpty else {
            call.reject("Wymagane jest pole peerId.")
            return
        }
        guard let base64 = call.getString("base64"), !base64.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            call.reject("Wymagane jest pole base64.")
            return
        }
        manager?.broadcastFrame(base64: base64, peerId: peerId) { result in
            switch result {
            case .success(let data):
                call.resolve(data)
            case .failure(let error):
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        manager?.getStatus { status in
            call.resolve(status)
        }
    }
}

extension SiatkaBlePlugin: SiatkaBleManagerDelegate {
    func bleManager(_ manager: SiatkaBleManager, didUpdateStatus status: [String: Any]) {
        notifyListeners("stateChanged", data: status)
    }

    func bleManager(_ manager: SiatkaBleManager, didUpdatePeers peers: [[String: Any]]) {
        notifyListeners("peersChanged", data: ["peers": peers])
    }

    func bleManager(_ manager: SiatkaBleManager, didConnectPeer peer: [String: Any]) {
        notifyListeners("peerConnected", data: peer)
    }

    func bleManager(_ manager: SiatkaBleManager, didReceiveFrame payload: [String: Any]) {
        notifyListeners("frameReceived", data: payload)
    }

    func bleManager(_ manager: SiatkaBleManager, didReportError message: String) {
        notifyListeners("bleError", data: ["message": message])
    }
}
