package expo.modules.hextropble

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelUuid
import android.os.SystemClock
import android.util.Log
import java.util.UUID

private const val TAG = "HextropBle"
private const val MAX_LINKS = 7
private const val SETUP_TIMEOUT_MS = 20_000L
private const val COOLDOWN_MS = 15_000L
// A peer with a smaller id connects to us; if it has not done so this long after we first saw it
// (it may not see our advertisement), we connect to it ourselves.
private const val YIELD_MS = 8_000L

/**
 * Every phone is both a GATT server (peripheral, advertising the room's service) and a GATT client
 * (central, scanning for it). Each connection becomes a link once both sides have exchanged ids; if two
 * phones end up connected twice (each as central), the link whose central has the smaller id is kept.
 * All state lives on one thread; Bluetooth callbacks are posted to it.
 */
@SuppressLint("MissingPermission") // checked in start(); a revoked permission surfaces as SecurityException
internal class BleMesh(private val ctx: Context, private val emit: (String, Map<String, Any?>) -> Unit) {
  private val thread = HandlerThread("hextrop-ble").apply { start() }
  private val h = Handler(thread.looper)
  private val manager = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?
  private val adapter: BluetoothAdapter? get() = manager?.adapter

  private var wanted = false
  private var running = false
  private var service: UUID? = null
  private var localId = ""
  private var server: BluetoothGattServer? = null
  private var txChar: BluetoothGattCharacteristic? = null
  private var advertising = false
  private var scanning = false

  private val links = HashMap<String, Link>() // "c:<addr>" (we are central) / "s:<addr>" (we are peripheral)
  private val peers = HashMap<String, Link>() // peer id -> the link in use
  private val cooldown = HashMap<String, Long>() // address -> do not connect before
  private val firstSeen = HashMap<String, Long>()
  private var lastState = ""

  // ---- link ---------------------------------------------------------------------------------------

  private class Chunk(val bytes: ByteArray, val done: ((String?) -> Unit)?)

  private abstract inner class Link(val key: String, val address: String, val central: Boolean) {
    var mtu = 23
    var open = false
    var peerId: String? = null
    val deframer = Deframer()
    val out = ArrayDeque<Chunk>()
    var inFlight = false
    val created = SystemClock.elapsedRealtime()

    abstract fun writeChunk(b: ByteArray): Boolean
    abstract fun disconnect()

    fun sendRecord(type: Int, payload: ByteArray, done: ((String?) -> Unit)?) {
      Log.d(TAG, "out $key type=$type len=${payload.size} mtu=$mtu queued=${out.size}")
      val rec = Rec.encode(type, payload)
      val size = (mtu - 3).coerceIn(20, 512)
      var i = 0
      while (i < rec.size) {
        val end = minOf(rec.size, i + size)
        out.addLast(Chunk(rec.copyOfRange(i, end), if (end == rec.size) done else null))
        i = end
      }
      pump()
    }

    fun pump() {
      if (inFlight || !open) return
      val c = out.firstOrNull() ?: return
      inFlight = true
      val ok = try { writeChunk(c.bytes) } catch (e: SecurityException) { false }
      if (!ok) {
        inFlight = false
        drop(this, "write failed")
      }
    }

    /** The previous chunk was acknowledged (write response / notification sent). */
    fun chunkDone(success: Boolean) {
      if (!inFlight) return
      inFlight = false
      if (!success) {
        Log.w(TAG, "chunk failed on $key")
        return drop(this, "write error")
      }
      out.removeFirstOrNull()?.done?.invoke(null)
      pump()
    }

    fun failAll(reason: String) {
      while (out.isNotEmpty()) out.removeFirst().done?.invoke(reason)
    }
  }

  private inner class CentralLink(val device: BluetoothDevice) : Link("c:${device.address}", device.address, true) {
    var gatt: BluetoothGatt? = null
    var rx: BluetoothGattCharacteristic? = null

    override fun writeChunk(b: ByteArray): Boolean {
      val g = gatt ?: return false
      val c = rx ?: return false
      return if (Build.VERSION.SDK_INT >= 33) {
        g.writeCharacteristic(c, b, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
      } else {
        @Suppress("DEPRECATION")
        c.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        @Suppress("DEPRECATION")
        c.value = b
        @Suppress("DEPRECATION")
        g.writeCharacteristic(c)
      }
    }

    override fun disconnect() {
      try {
        gatt?.disconnect()
        gatt?.close() // always close: leaked client interfaces cause status 133 later
      } catch (_: SecurityException) {}
      gatt = null
    }
  }

  private inner class ServerLink(val device: BluetoothDevice) : Link("s:${device.address}", device.address, false) {
    override fun writeChunk(b: ByteArray): Boolean {
      val s = server ?: return false
      val c = txChar ?: return false
      return if (Build.VERSION.SDK_INT >= 33) {
        s.notifyCharacteristicChanged(device, c, false, b) == BluetoothStatusCodes.SUCCESS
      } else {
        @Suppress("DEPRECATION")
        c.value = b
        @Suppress("DEPRECATION")
        s.notifyCharacteristicChanged(device, c, false)
      }
    }

    override fun disconnect() {
      try { server?.cancelConnection(device) } catch (_: SecurityException) {}
    }
  }

  // ---- public API (any thread) --------------------------------------------------------------------

  fun start(serviceUuid: String, id: String) = h.post {
    val s = UUID.fromString(serviceUuid)
    if (running && (s != service || id != localId)) stopInternal()
    service = s
    localId = id.lowercase()
    wanted = true
    startInternal()
  }

  fun stop() = h.post {
    wanted = false
    stopInternal()
    reportState()
  }

  fun send(peerId: String, data: ByteArray, done: (String?) -> Unit) = h.post {
    val l = peers[peerId]
    if (l == null || !l.open) {
      Log.w(TAG, "send to $peerId: not connected (peers=${peers.keys})")
      done("not connected")
    } else {
      l.sendRecord(Rec.DATA, data, done)
    }
  }

  fun destroy() {
    h.post {
      wanted = false
      stopInternal()
      try { ctx.unregisterReceiver(btReceiver) } catch (_: Exception) {}
      thread.quitSafely()
    }
  }

  fun isSupported(): Boolean = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) && adapter != null

  // ---- lifecycle ----------------------------------------------------------------------------------

  private val btReceiver = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
      val st = i.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
      h.post {
        when (st) {
          BluetoothAdapter.STATE_ON -> if (wanted) startInternal()
          BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> stopInternal()
        }
        reportState()
      }
    }
  }

  init {
    val f = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED)
    if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(btReceiver, f, Context.RECEIVER_EXPORTED) else ctx.registerReceiver(btReceiver, f)
  }

  private fun hasPermissions(): Boolean {
    val need = if (Build.VERSION.SDK_INT >= 31) {
      listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT)
    } else {
      listOf(Manifest.permission.ACCESS_FINE_LOCATION)
    }
    return need.all { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
  }

  private fun startInternal() {
    if (running) return reportState()
    val a = adapter
    if (a == null || !isSupported() || !hasPermissions() || !a.isEnabled) return reportState()
    val svc = service ?: return
    try {
      val srv = manager!!.openGattServer(ctx, serverCallback) ?: return reportState()
      server = srv
      val tx = BluetoothGattCharacteristic(Gatt.TX, BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0)
      tx.addDescriptor(BluetoothGattDescriptor(Gatt.CCCD, BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE))
      val rx = BluetoothGattCharacteristic(Gatt.RX, BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE)
      val gs = BluetoothGattService(svc, BluetoothGattService.SERVICE_TYPE_PRIMARY)
      gs.addCharacteristic(rx)
      gs.addCharacteristic(tx)
      txChar = tx
      running = true
      srv.addService(gs) // advertising starts in onServiceAdded
      startScan()
      h.postDelayed(tick, 2_000)
    } catch (e: SecurityException) {
      Log.w(TAG, "start: $e")
      stopInternal()
    }
    reportState()
  }

  private fun stopInternal() {
    h.removeCallbacks(tick)
    for (l in links.values.toList()) drop(l, "stopped", cool = false)
    try {
      if (scanning) adapter?.bluetoothLeScanner?.stopScan(scanCallback)
      if (advertising) adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
      server?.close()
    } catch (_: Exception) {}
    scanning = false
    advertising = false
    server = null
    txChar = null
    running = false
  }

  private fun reportState() {
    val a = adapter
    val state = when {
      a == null || !isSupported() -> "unsupported"
      !hasPermissions() -> "unauthorized"
      !a.isEnabled -> "off"
      running -> "on"
      else -> "idle"
    }
    val key = "$state/$advertising/$scanning/${peers.size}"
    if (key == lastState) return
    lastState = key
    emit("state", mapOf("state" to state, "advertising" to advertising, "scanning" to scanning, "peers" to peers.size))
  }

  /** Periodic housekeeping: drop links stuck in setup. */
  private val tick: Runnable = object : Runnable {
    override fun run() {
      val now = SystemClock.elapsedRealtime()
      for (l in links.values.toList()) {
        if (l.peerId != null || now - l.created < SETUP_TIMEOUT_MS) continue
        // A server link that never subscribed is often just the other side of our own central connection:
        // forget it without cancelling the (shared) device connection.
        if (l is ServerLink) drop(l, "setup timeout", cool = false, disconnect = false) else drop(l, "setup timeout")
      }
      cooldown.entries.removeAll { it.value < now }
      firstSeen.entries.removeAll { now - it.value > 120_000 }
      if (running) h.postDelayed(this, 2_000)
    }
  }

  // ---- advertising --------------------------------------------------------------------------------

  private fun startAdvertising() {
    val adv = adapter?.bluetoothLeAdvertiser ?: return reportState()
    val settings = AdvertiseSettings.Builder()
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
      .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
      .setConnectable(true)
      .build()
    // 31-byte budget: flags (3) + 128-bit service UUID (18). The id goes into the scan response.
    val data = AdvertiseData.Builder().addServiceUuid(ParcelUuid(service)).setIncludeDeviceName(false).build()
    val resp = AdvertiseData.Builder().addManufacturerData(Gatt.COMPANY_ID, localId.unhex()).setIncludeDeviceName(false).build()
    adv.startAdvertising(settings, data, resp, advertiseCallback)
  }

  private val advertiseCallback = object : AdvertiseCallback() {
    override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
      h.post { advertising = true; reportState() }
    }

    override fun onStartFailure(errorCode: Int) {
      Log.w(TAG, "advertise failed: $errorCode")
      h.post { advertising = errorCode == AdvertiseCallback.ADVERTISE_FAILED_ALREADY_STARTED; reportState() }
    }
  }

  // ---- scanning / central -------------------------------------------------------------------------

  private fun startScan() {
    val sc = adapter?.bluetoothLeScanner ?: return
    val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(service)).build()
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
    sc.startScan(listOf(filter), settings, scanCallback)
    scanning = true
  }

  private val scanCallback = object : ScanCallback() {
    override fun onScanResult(callbackType: Int, result: ScanResult) {
      h.post { onSeen(result) }
    }

    override fun onBatchScanResults(results: MutableList<ScanResult>) {
      h.post { results.forEach { onSeen(it) } }
    }

    override fun onScanFailed(errorCode: Int) {
      Log.w(TAG, "scan failed: $errorCode")
      h.post { scanning = false; reportState() }
    }
  }

  private fun onSeen(r: ScanResult) {
    if (!running) return
    val dev = r.device
    val addr = dev.address
    val now = SystemClock.elapsedRealtime()
    if (links.containsKey("c:$addr") || links["s:$addr"]?.peerId != null) return
    if ((cooldown[addr] ?: 0) > now) return
    if (links.size >= MAX_LINKS) return
    val seen = firstSeen.getOrPut(addr) { now }
    val pid = r.scanRecord?.getManufacturerSpecificData(Gatt.COMPANY_ID)?.takeIf { it.size == 8 }?.hex()
    if (pid != null) {
      if (pid == localId || peers.containsKey(pid)) return
      if (localId > pid && now - seen < YIELD_MS) return // the smaller id connects
    }
    connect(dev)
  }

  private fun connect(dev: BluetoothDevice) {
    val l = CentralLink(dev)
    links[l.key] = l
    try {
      l.gatt = dev.connectGatt(ctx, false, CentralCallback(l), BluetoothDevice.TRANSPORT_LE)
      if (l.gatt == null) drop(l, "connectGatt null")
    } catch (e: SecurityException) {
      drop(l, "no permission")
    }
  }

  private inner class CentralCallback(val l: CentralLink) : BluetoothGattCallback() {
    private fun alive() = links[l.key] === l

    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = post {
      if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
        drop(l, "disconnected status=$status") // includes the infamous 133: close and cool down
      } else if (newState == BluetoothProfile.STATE_CONNECTED) {
        if (!gatt.requestMtu(517)) gatt.discoverServices()
      }
    }

    override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) = post {
      if (status == BluetoothGatt.GATT_SUCCESS) l.mtu = mtu
      if (!gatt.discoverServices()) drop(l, "discover failed")
    }

    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = post {
      val svc = gatt.getService(service)
      val rx = svc?.getCharacteristic(Gatt.RX)
      val tx = svc?.getCharacteristic(Gatt.TX)
      val cccd = tx?.getDescriptor(Gatt.CCCD)
      if (status != BluetoothGatt.GATT_SUCCESS || rx == null || tx == null || cccd == null) return@post drop(l, "no hextrop service")
      l.rx = rx
      gatt.setCharacteristicNotification(tx, true)
      val ok = if (Build.VERSION.SDK_INT >= 33) {
        gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothStatusCodes.SUCCESS
      } else {
        @Suppress("DEPRECATION")
        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        @Suppress("DEPRECATION")
        gatt.writeDescriptor(cccd)
      }
      if (!ok) drop(l, "subscribe failed")
    }

    override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) = post {
      if (status != BluetoothGatt.GATT_SUCCESS) return@post drop(l, "subscribe status=$status")
      l.open = true
      l.sendRecord(Rec.ID, localId.unhex(), null)
    }

    override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) = post {
      l.chunkDone(status == BluetoothGatt.GATT_SUCCESS)
    }

    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
      if (characteristic.uuid == Gatt.TX) {
        val copy = value.copyOf()
        post { onChunk(l, copy) }
      }
    }

    @Deprecated("Android 12 and older")
    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      @Suppress("DEPRECATION")
      val v = characteristic.value ?: return
      onCharacteristicChanged(gatt, characteristic, v)
    }

    private fun post(f: () -> Unit) {
      h.post { if (alive()) f() }
    }
  }

  // ---- GATT server / peripheral -------------------------------------------------------------------

  private val serverCallback = object : BluetoothGattServerCallback() {
    override fun onServiceAdded(status: Int, svc: BluetoothGattService) {
      h.post { if (running && status == BluetoothGatt.GATT_SUCCESS) startAdvertising() else Log.w(TAG, "addService status=$status") }
    }

    override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
      h.post {
        val key = "s:${device.address}"
        if (newState == BluetoothProfile.STATE_CONNECTED) {
          // Also fires when WE connected to that device as central; such a link never subscribes and is
          // dropped by the setup timeout without touching the device connection.
          if (!links.containsKey(key) && running) links[key] = ServerLink(device)
        } else {
          links[key]?.let { drop(it, "peer disconnected", disconnect = false) }
        }
      }
    }

    override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
      h.post { links["s:${device.address}"]?.mtu = mtu }
    }

    override fun onDescriptorWriteRequest(device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?) {
      if (responseNeeded) try { server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null) } catch (_: SecurityException) {}
      val enable = descriptor.uuid == Gatt.CCCD && value != null && value.isNotEmpty() && value[0].toInt() != 0
      h.post {
        val key = "s:${device.address}"
        val l = links[key] ?: ServerLink(device).also { if (running) links[key] = it }
        if (links[key] !== l) return@post
        if (enable && !l.open) {
          l.open = true
          l.sendRecord(Rec.ID, localId.unhex(), null)
        } else if (!enable && descriptor.uuid == Gatt.CCCD) {
          drop(l, "unsubscribed")
        }
      }
    }

    override fun onDescriptorReadRequest(device: BluetoothDevice, requestId: Int, offset: Int, descriptor: BluetoothGattDescriptor) {
      val on = links["s:${device.address}"]?.open == true
      val v = if (on) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
      try { server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, v) } catch (_: SecurityException) {}
    }

    override fun onCharacteristicWriteRequest(device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?) {
      val ok = characteristic.uuid == Gatt.RX && !preparedWrite && offset == 0 && value != null
      if (responseNeeded) {
        try {
          server?.sendResponse(device, requestId, if (ok) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null)
        } catch (_: SecurityException) {}
      }
      if (!ok) return
      val copy = value!!.copyOf()
      h.post { links["s:${device.address}"]?.let { onChunk(it, copy) } }
    }

    override fun onNotificationSent(device: BluetoothDevice, status: Int) {
      h.post { links["s:${device.address}"]?.chunkDone(status == BluetoothGatt.GATT_SUCCESS) }
    }
  }

  // ---- records ------------------------------------------------------------------------------------

  private fun onChunk(l: Link, chunk: ByteArray) {
    val recs = try { l.deframer.feed(chunk) } catch (e: ProtocolError) { return drop(l, e.message ?: "bad stream") }
    for ((type, payload) in recs) {
      Log.d(TAG, "in ${l.key} type=$type len=${payload.size} peer=${l.peerId}")
      if (links[l.key] !== l) return
      when (type) {
        Rec.ID -> onId(l, payload)
        Rec.DATA -> {
          val pid = l.peerId ?: continue
          if (peers[pid] === l) emit("message", mapOf("peerId" to pid, "data" to android.util.Base64.encodeToString(payload, android.util.Base64.NO_WRAP)))
        }
        // unknown record types are ignored (forward compatibility)
      }
    }
  }

  private fun onId(l: Link, payload: ByteArray) {
    if (payload.size != 8 || l.peerId != null) return drop(l, "bad id")
    val pid = payload.hex()
    if (pid == localId) return drop(l, "self")
    l.peerId = pid
    val existing = peers[pid]
    if (existing != null && existing !== l) {
      // Same peer twice: both sides keep the link whose central has the smaller id.
      val keepNew = l.central == (localId < pid)
      // A dropped server link is only forgotten: the peer closes its client side, and cancelling here could
      // tear down the device connection the kept link shares.
      if (!keepNew) return drop(l, "duplicate", cool = false, disconnect = l.central)
      drop(existing, "duplicate", cool = false, disconnect = existing.central)
    }
    peers[pid] = l
    Log.i(TAG, "peer $pid on ${l.key} (${if (l.central) "central" else "peripheral"}) mtu=${l.mtu}")
    emit("peerConnected", mapOf("peerId" to pid, "role" to if (l.central) "central" else "peripheral"))
    reportState()
  }

  private fun drop(l: Link, reason: String, cool: Boolean = true, disconnect: Boolean = true) {
    if (links[l.key] !== l) return
    links.remove(l.key)
    Log.i(TAG, "drop ${l.key} (${l.peerId}): $reason")
    l.open = false
    l.failAll(reason)
    if (disconnect || l is CentralLink) l.disconnect()
    if (cool) cooldown[l.address] = SystemClock.elapsedRealtime() + COOLDOWN_MS
    val pid = l.peerId
    if (pid != null && peers[pid] === l) {
      peers.remove(pid)
      emit("peerDisconnected", mapOf("peerId" to pid, "reason" to reason))
      reportState()
    }
  }
}
