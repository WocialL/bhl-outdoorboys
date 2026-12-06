import ExpoModulesCore

/// JS API of the BLE mesh; see BleMesh.swift. Mirrors the Android module exactly.
public class HextropBleModule: Module {
  private var mesh: BleMesh?

  private func getMesh() -> BleMesh {
    if let m = mesh { return m }
    let m = BleMesh { [weak self] name, body in self?.sendEvent(name, body) }
    mesh = m
    return m
  }

  public func definition() -> ModuleDefinition {
    Name("HextropBle")

    Events("peerConnected", "peerDisconnected", "message", "state")

    Function("isSupported") { () -> Bool in
      #if targetEnvironment(simulator)
      return false
      #else
      return true
      #endif
    }

    AsyncFunction("start") { (serviceUuid: String, localId: String) in
      self.getMesh().start(serviceUuid: serviceUuid, id: localId)
    }

    AsyncFunction("stop") {
      self.mesh?.stop()
    }

    AsyncFunction("send") { (peerId: String, data: String, promise: Promise) in
      guard let bytes = Data(base64Encoded: data) else {
        promise.reject("E_BLE_SEND", "invalid base64")
        return
      }
      self.getMesh().send(peerId: peerId, data: bytes) { err in
        if let err { promise.reject("E_BLE_SEND", err) } else { promise.resolve(nil) }
      }
    }

    OnDestroy {
      self.mesh?.stop()
    }
  }
}
