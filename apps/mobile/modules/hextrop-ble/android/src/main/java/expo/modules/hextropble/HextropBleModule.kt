package expo.modules.hextropble

import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS API of the BLE mesh: start(serviceUuid, localId), stop(), send(peerId, base64).
 * Events: peerConnected {peerId, role}, peerDisconnected {peerId, reason}, message {peerId, data}, state {...}.
 * Frames are opaque here; the JS sync engine verifies everything it receives.
 */
class HextropBleModule : Module() {
  private var mesh: BleMesh? = null

  private fun mesh(): BleMesh = mesh ?: BleMesh(context) { name, body -> sendEvent(name, body) }.also { mesh = it }

  private val context get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("HextropBle")

    Events("peerConnected", "peerDisconnected", "message", "state")

    Function("isSupported") { mesh().isSupported() }

    AsyncFunction("start") { serviceUuid: String, localId: String ->
      mesh().start(serviceUuid, localId)
      Unit
    }

    AsyncFunction("stop") {
      mesh?.stop()
      Unit
    }

    AsyncFunction("send") { peerId: String, data: String, promise: Promise ->
      val bytes = Base64.decode(data, Base64.NO_WRAP)
      mesh().send(peerId, bytes) { err -> if (err == null) promise.resolve(null) else promise.reject("E_BLE_SEND", err, null) }
    }

    OnDestroy {
      mesh?.destroy()
      mesh = null
    }
  }
}
