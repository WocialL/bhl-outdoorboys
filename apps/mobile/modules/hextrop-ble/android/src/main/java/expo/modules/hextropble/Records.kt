package expo.modules.hextropble

import java.io.ByteArrayOutputStream
import java.util.UUID

// GATT layout shared with iOS. The service UUID is per room (derived from the room secret in JS);
// the two characteristics are fixed.
//   RX: central -> peripheral, write with response
//   TX: peripheral -> central, notify (CCCD 0x2902)
// Each direction of a connection is a byte stream of records: [type u8][len u32 BE][payload],
// split into chunks of at most (ATT MTU - 3) bytes. The first record each side sends is ID (its 8-byte
// device id); DATA records carry opaque frames for the JS sync engine.
internal object Gatt {
  val RX: UUID = UUID.fromString("5a7a0001-5349-4154-4b41-000000000001")
  val TX: UUID = UUID.fromString("5a7a0002-5349-4154-4b41-000000000001")
  val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
  // Scan response carries our id so the peer can decide who connects (0xFFFF: reserved for internal use).
  const val COMPANY_ID = 0xFFFF
}

internal object Rec {
  const val ID = 1
  const val DATA = 2
  const val MAX_PAYLOAD = 256 * 1024
  const val HEADER = 5

  fun encode(type: Int, payload: ByteArray): ByteArray {
    val out = ByteArray(HEADER + payload.size)
    out[0] = type.toByte()
    val n = payload.size
    out[1] = (n ushr 24).toByte()
    out[2] = (n ushr 16).toByte()
    out[3] = (n ushr 8).toByte()
    out[4] = n.toByte()
    System.arraycopy(payload, 0, out, HEADER, n)
    return out
  }
}

internal class ProtocolError(msg: String) : Exception(msg)

/** Reassembles records from the chunks of one direction of one connection. */
internal class Deframer {
  private val buf = ByteArrayOutputStream()

  fun feed(chunk: ByteArray): List<Pair<Int, ByteArray>> {
    buf.write(chunk)
    val out = ArrayList<Pair<Int, ByteArray>>()
    var b = buf.toByteArray()
    var pos = 0
    while (b.size - pos >= Rec.HEADER) {
      val type = b[pos].toInt() and 0xff
      val len = ((b[pos + 1].toInt() and 0xff) shl 24) or ((b[pos + 2].toInt() and 0xff) shl 16) or
        ((b[pos + 3].toInt() and 0xff) shl 8) or (b[pos + 4].toInt() and 0xff)
      if (len < 0 || len > Rec.MAX_PAYLOAD) throw ProtocolError("record too large: $len")
      if (b.size - pos - Rec.HEADER < len) break
      out.add(type to b.copyOfRange(pos + Rec.HEADER, pos + Rec.HEADER + len))
      pos += Rec.HEADER + len
    }
    if (pos > 0) {
      buf.reset()
      buf.write(b, pos, b.size - pos)
    }
    return out
  }
}

internal fun ByteArray.hex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }

internal fun String.unhex(): ByteArray = ByteArray(length / 2) { substring(it * 2, it * 2 + 2).toInt(16).toByte() }
