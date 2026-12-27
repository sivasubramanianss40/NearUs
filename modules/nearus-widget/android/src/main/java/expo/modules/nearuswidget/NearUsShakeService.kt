package expo.modules.nearuswidget

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlin.math.sqrt

object NearUsShakeBridge {
  @Volatile
  var appInForeground: Boolean = false

  @Volatile
  var listener: ((Double) -> Unit)? = null

  fun emit(gForce: Double): Boolean {
    if (!appInForeground) return false
    val cb = listener ?: return false
    return try {
      cb(gForce)
      true
    } catch (_: Throwable) {
      false
    }
  }
}

object NearUsShakeManager {
  const val PREFS = "nearus_shake_guard"
  const val KEY_ENABLED = "enabled"

  const val GUARD_CHANNEL_ID = "nearus_shake_guard"
  const val PROMPT_CHANNEL_ID = "nearus_shake_prompt"
  const val GUARD_NOTIFICATION_ID = 94201
  const val PROMPT_NOTIFICATION_ID = 94202

  const val ACTION_STOP = "expo.modules.nearuswidget.SHAKE_GUARD_STOP"
  const val ACTION_SEND_SOS = "expo.modules.nearuswidget.SHAKE_SEND_SOS"

  fun isEnabled(context: Context): Boolean {
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)
  }

  fun setEnabled(context: Context, enabled: Boolean) {
    val appCtx = context.applicationContext
    appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .apply()
    if (enabled) {
      start(appCtx)
    } else {
      stop(appCtx)
    }
  }

  fun start(context: Context) {
    val appCtx = context.applicationContext
    if (!isEnabled(appCtx)) return
    val intent = Intent(appCtx, NearUsShakeService::class.java)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        appCtx.startForegroundService(intent)
      } else {
        appCtx.startService(intent)
      }
    } catch (_: Throwable) {
      // Android may block starting FGS from certain background states; next foreground open starts it.
    }
  }

  fun stop(context: Context) {
    val appCtx = context.applicationContext
    try {
      appCtx.stopService(Intent(appCtx, NearUsShakeService::class.java))
    } catch (_: Throwable) {}
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    try {
      nm?.cancel(GUARD_NOTIFICATION_ID)
      nm?.cancel(PROMPT_NOTIFICATION_ID)
    } catch (_: Throwable) {}
  }

  fun pendingFlags(): Int {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
  }

  fun smallIconRes(context: Context): Int {
    val mono = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (mono != 0) return mono
    val appIcon = context.applicationInfo.icon
    return if (appIcon != 0) appIcon else android.R.drawable.ic_menu_compass
  }

  fun ensureChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val guard = NotificationChannel(
      GUARD_CHANNEL_ID,
      "Shake SOS Guard",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Keeps Shake-to-SOS ready even when NearUs is closed."
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      enableLights(false)
      lockscreenVisibility = Notification.VISIBILITY_SECRET
    }

    val prompt = NotificationChannel(
      PROMPT_CHANNEL_ID,
      "Shake SOS Prompt",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Single-tap confirmation prompt when a firm shake is detected."
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 220, 110, 220)
      enableLights(true)
      lightColor = Color.parseColor("#EF4444")
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }

    nm.createNotificationChannel(guard)
    nm.createNotificationChannel(prompt)
  }

  fun vibrateBrief(context: Context) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator?.vibrate(
          VibrationEffect.createWaveform(longArrayOf(0, 220, 110, 260), -1),
        )
      } else {
        @Suppress("DEPRECATION")
        val v = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          v.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 220, 110, 260), -1))
        } else {
          @Suppress("DEPRECATION")
          v.vibrate(longArrayOf(0, 220, 110, 260), -1)
        }
      }
    } catch (_: Throwable) {}
  }

  fun showShakePromptNotification(context: Context) {
    ensureChannels(context)
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val partner = NearUsBackgroundSender.partnerFirstName(context)

    val openPromptIntent = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://?shakeSos=1")).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val openPromptPending = PendingIntent.getActivity(context, 2001, openPromptIntent, pendingFlags())

    val sendSosIntent = Intent(context, NearUsShakeActionReceiver::class.java).apply {
      action = ACTION_SEND_SOS
    }
    val sendSosPending = PendingIntent.getBroadcast(context, 2002, sendSosIntent, pendingFlags())

    val call112Intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val call112Pending = PendingIntent.getActivity(context, 2003, call112Intent, pendingFlags())

    val notification = NotificationCompat.Builder(context, PROMPT_CHANNEL_ID)
      .setSmallIcon(smallIconRes(context))
      .setColor(Color.parseColor("#EF4444"))
      .setContentTitle("Shake detected — Turn on SOS?")
      .setContentText("Tap Send SOS now to alert $partner with your location.")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setTimeoutAfter(45_000L)
      .setContentIntent(openPromptPending)
      .addAction(0, "Send SOS now", sendSosPending)
      .addAction(0, "Call 112", call112Pending)
      .build()

    nm.notify(PROMPT_NOTIFICATION_ID, notification)
  }
}

class NearUsShakeService : Service(), SensorEventListener {
  private var sensorManager: SensorManager? = null
  private var registered = false
  private var screenReceiverRegistered = false
  private var firstSpikeAt = 0L
  private var lastEmitAt = 0L
  private var wakeLock: PowerManager.WakeLock? = null

  private val screenReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (!NearUsShakeManager.isEnabled(applicationContext)) return
      // Some OEMs silently detach sensor listeners during Doze; re-bind cleanly on wake/unlock.
      reregisterAccelerometer()
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    startGuardForeground()
    registerScreenReceiver()
    registerAccelerometer()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!NearUsShakeManager.isEnabled(applicationContext)) {
      stopSelf()
      return START_NOT_STICKY
    }
    startGuardForeground()
    registerScreenReceiver()
    reregisterAccelerometer()
    return START_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    if (!NearUsShakeManager.isEnabled(applicationContext)) return
    // Schedule an immediate restart if the user swipes NearUs away from Recents.
    try {
      val restartIntent = Intent(applicationContext, NearUsShakeService::class.java)
      val pi = PendingIntent.getService(
        applicationContext,
        2099,
        restartIntent,
        NearUsShakeManager.pendingFlags(),
      )
      val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      am.set(
        AlarmManager.ELAPSED_REALTIME_WAKEUP,
        SystemClock.elapsedRealtime() + 1_500L,
        pi,
      )
    } catch (_: Throwable) {}
  }

  private fun acquireBriefWakeLock() {
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      if (wakeLock == null) {
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nearus:shake_spike")
        wakeLock?.setReferenceCounted(false)
      }
      // Held ONLY for 4s after a shake spike (never 24/7) so Doze cannot stall the 2nd spike/alert.
      wakeLock?.acquire(4_000L)
    } catch (_: Throwable) {}
  }

  private fun registerScreenReceiver() {
    if (screenReceiverRegistered) return
    try {
      val filter = IntentFilter().apply {
        addAction(Intent.ACTION_SCREEN_ON)
        addAction(Intent.ACTION_USER_PRESENT)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        registerReceiver(screenReceiver, filter)
      }
      screenReceiverRegistered = true
    } catch (_: Throwable) {}
  }

  private fun reregisterAccelerometer() {
    if (registered) {
      try {
        sensorManager?.unregisterListener(this)
      } catch (_: Throwable) {}
      registered = false
    }
    registerAccelerometer()
  }

  private fun startGuardForeground() {
    NearUsShakeManager.ensureChannels(applicationContext)
    val openHomeIntent = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://")).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val openHomePending = PendingIntent.getActivity(this, 2010, openHomeIntent, NearUsShakeManager.pendingFlags())

    val stopIntent = Intent(this, NearUsShakeActionReceiver::class.java).apply {
      action = NearUsShakeManager.ACTION_STOP
    }
    val stopPending = PendingIntent.getBroadcast(this, 2011, stopIntent, NearUsShakeManager.pendingFlags())

    val notification = NotificationCompat.Builder(this, NearUsShakeManager.GUARD_CHANNEL_ID)
      .setSmallIcon(NearUsShakeManager.smallIconRes(this))
      .setColor(Color.parseColor("#2DD4BF"))
      .setContentTitle("NearUs Shake Guard active")
      .setContentText("Shake firmly anytime for a single-tap SOS prompt.")
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setVisibility(NotificationCompat.VISIBILITY_SECRET)
      .setContentIntent(openHomePending)
      .addAction(0, "Turn off", stopPending)
      .build()

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(
          NearUsShakeManager.GUARD_NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
        )
      } else {
        startForeground(NearUsShakeManager.GUARD_NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      stopSelf()
    }
  }

  private fun registerAccelerometer() {
    if (registered) return
    val mgr = getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
    val accel = mgr.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
    sensorManager = mgr
    registered = mgr.registerListener(this, accel, SensorManager.SENSOR_DELAY_UI)
  }

  override fun onSensorChanged(event: SensorEvent?) {
    if (event == null || !NearUsShakeManager.isEnabled(applicationContext)) return
    val x = event.values[0]
    val y = event.values[1]
    val z = event.values[2]
    val gForce = sqrt((x * x + y * y + z * z).toDouble()).toFloat() / SensorManager.GRAVITY_EARTH
    if (gForce < 2.65f) return

    val now = System.currentTimeMillis()
    if (now - lastEmitAt < 6_000L) return

    if (firstSpikeAt == 0L || now - firstSpikeAt > 1_200L) {
      firstSpikeAt = now
      acquireBriefWakeLock()
      return
    }
    if (now - firstSpikeAt < 160L) return

    firstSpikeAt = 0L
    lastEmitAt = now
    acquireBriefWakeLock()
    NearUsShakeManager.vibrateBrief(applicationContext)

    // Foreground: pop the in-app single-tap SOS modal instantly.
    val handledInApp = NearUsShakeBridge.emit(gForce.toDouble())
    if (!handledInApp) {
      // Closed / screen off: pop a high-priority heads-up & lockscreen notification with "Send SOS now".
      NearUsShakeManager.showShakePromptNotification(applicationContext)
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

  override fun onDestroy() {
    if (screenReceiverRegistered) {
      try {
        unregisterReceiver(screenReceiver)
      } catch (_: Throwable) {}
      screenReceiverRegistered = false
    }
    if (registered) {
      try {
        sensorManager?.unregisterListener(this)
      } catch (_: Throwable) {}
      registered = false
    }
    try {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    } catch (_: Throwable) {}
    super.onDestroy()
  }
}

class NearUsShakeActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val appCtx = context.applicationContext
    when (intent.action) {
      NearUsShakeManager.ACTION_STOP -> {
        NearUsShakeManager.setEnabled(appCtx, false)
      }
      NearUsShakeManager.ACTION_SEND_SOS -> {
        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        try { nm?.cancel(NearUsShakeManager.PROMPT_NOTIFICATION_ID) } catch (_: Throwable) {}
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
          try {
            NearUsBackgroundSender.sendSos(appCtx, fallbackOpenApp = true)
          } finally {
            pending.finish()
          }
        }
      }
    }
  }
}
