package expo.modules.nearuswidget

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.glance.appwidget.updateAll
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.sqrt

class NearUsWidgetModule : Module() {
  private var alarmPlayer: MediaPlayer? = null
  private var sensorManager: SensorManager? = null
  private var shakeEnabled: Boolean = false
  private var isInForeground: Boolean = true
  private var shakeRegistered: Boolean = false
  private var firstSpikeAt: Long = 0L
  private var lastShakeEmitAt: Long = 0L

  private val shakeListener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent?) {
      if (event == null || !shakeEnabled || !isInForeground) return
      val x = event.values[0]
      val y = event.values[1]
      val z = event.values[2]
      val gForce = sqrt((x * x + y * y + z * z).toDouble()).toFloat() / SensorManager.GRAVITY_EARTH
      if (gForce < 2.65f) return

      val now = System.currentTimeMillis()
      if (now - lastShakeEmitAt < 6000L) return

      if (firstSpikeAt == 0L || now - firstSpikeAt > 1200L) {
        firstSpikeAt = now
        return
      }
      // Require at least 160ms between spikes so a single bump/drop never falsely triggers.
      if (now - firstSpikeAt < 160L) return

      firstSpikeAt = 0L
      lastShakeEmitAt = now
      sendEvent("onShakeSos", mapOf("gForce" to gForce.toDouble()))
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
  }

  private fun syncShakeListener(context: Context?) {
    val shouldRun = shakeEnabled && isInForeground && context != null
    if (shouldRun && !shakeRegistered) {
      val mgr = context?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
      val accel = mgr.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
      sensorManager = mgr
      shakeRegistered = mgr.registerListener(shakeListener, accel, SensorManager.SENSOR_DELAY_UI)
    } else if (!shouldRun && shakeRegistered) {
      try {
        sensorManager?.unregisterListener(shakeListener)
      } catch (_: Throwable) {}
      shakeRegistered = false
      firstSpikeAt = 0L
    }
  }

  private suspend fun refreshAll(context: Context) {
    NearUsGlanceWidget().updateAll(context)
    NearUsOrbitWidget().updateAll(context)
    NearUsEmergencyWidget().updateAll(context)
    NearUsLastMetWidget().updateAll(context)
    NearUsQuickWidget().updateAll(context)
  }

  private fun stopAlarmLocked() {
    try {
      alarmPlayer?.stop()
    } catch (_: Throwable) {}
    try {
      alarmPlayer?.release()
    } catch (_: Throwable) {}
    alarmPlayer = null
  }

  private fun startAlarm(context: Context) {
    synchronized(this) {
      stopAlarmLocked()
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      val rawId = context.resources.getIdentifier("nearus_emergency", "raw", context.packageName)
      val uri: Uri = if (rawId != 0) {
        Uri.parse("android.resource://${context.packageName}/$rawId")
      } else {
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
          ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
          ?: return
      }

      try {
        val player = MediaPlayer().apply {
          setAudioAttributes(attrs)
          setDataSource(context, uri)
          isLooping = true
          prepare()
          start()
        }
        alarmPlayer = player
      } catch (_: Throwable) {
        stopAlarmLocked()
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("NearUsWidget")

    Events("onQuickBarAction", "onShakeSos")

    OnCreate {
      NearUsQuickBarBridge.listener = { action ->
        sendEvent("onQuickBarAction", mapOf("action" to action))
      }
      isInForeground = true
      syncShakeListener(appContext.reactContext?.applicationContext)
    }

    OnActivityEntersForeground {
      isInForeground = true
      syncShakeListener(appContext.reactContext?.applicationContext)
    }

    OnActivityEntersBackground {
      isInForeground = false
      syncShakeListener(null)
    }

    OnDestroy {
      NearUsQuickBarBridge.listener = null
      isInForeground = false
      syncShakeListener(null)
      synchronized(this) { stopAlarmLocked() }
    }

    AsyncFunction("update") Coroutine { partnerName: String?, lastTouch: String?, showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      val preferences = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
      preferences.edit()
        .putString(NearUsGlanceWidget.PARTNER_NAME, partnerName.orEmpty())
        .putString(NearUsGlanceWidget.LAST_TOUCH, lastTouch.orEmpty())
        .putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails)
        .apply()
      refreshAll(context)
    }

    AsyncFunction("updateOrbit") Coroutine { distanceText: String?, updatedText: String?, togetherText: String?, showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      val preferences = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
      preferences.edit()
        .putString(NearUsGlanceWidget.ORBIT_DISTANCE, distanceText.orEmpty())
        .putString(NearUsGlanceWidget.ORBIT_UPDATED, updatedText.orEmpty())
        .putString(NearUsGlanceWidget.TOGETHER_TEXT, togetherText.orEmpty())
        .putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails)
        .apply()
      NearUsOrbitWidget().updateAll(context)
    }

    AsyncFunction("updateLastMet") Coroutine { label: String?, meetCountText: String?, currentlyTogether: Boolean, showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      val preferences = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
      preferences.edit()
        .putString(NearUsGlanceWidget.LAST_MET_LABEL, label.orEmpty())
        .putString(NearUsGlanceWidget.MEET_COUNT_TEXT, meetCountText.orEmpty())
        .putBoolean(NearUsGlanceWidget.CURRENTLY_TOGETHER, currentlyTogether)
        .putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails)
        .apply()
      NearUsLastMetWidget().updateAll(context)
    }

    AsyncFunction("updateEmergency") Coroutine { statusText: String? ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
        .edit()
        .putString(NearUsGlanceWidget.EMERGENCY_STATUS, statusText.orEmpty())
        .apply()
      NearUsEmergencyWidget().updateAll(context)
    }

    AsyncFunction("setShowDetails") Coroutine { showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
        .edit().putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails).apply()
      refreshAll(context)
    }

    AsyncFunction("clear") Coroutine { ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      NearUsBackgroundSender.clearAuth(context)
      context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
        .edit()
        .remove(NearUsGlanceWidget.PARTNER_NAME)
        .remove(NearUsGlanceWidget.LAST_TOUCH)
        .remove(NearUsGlanceWidget.ORBIT_DISTANCE)
        .remove(NearUsGlanceWidget.ORBIT_UPDATED)
        .remove(NearUsGlanceWidget.TOGETHER_TEXT)
        .remove(NearUsGlanceWidget.LAST_MET_LABEL)
        .remove(NearUsGlanceWidget.MEET_COUNT_TEXT)
        .remove(NearUsGlanceWidget.CURRENTLY_TOGETHER)
        .remove(NearUsGlanceWidget.EMERGENCY_STATUS)
        .putBoolean(NearUsGlanceWidget.SHOW_DETAILS, false)
        .apply()
      refreshAll(context)
    }

    AsyncFunction("playEmergencyAlarm") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      startAlarm(context)
    }

    AsyncFunction("stopEmergencyAlarm") {
      synchronized(this) { stopAlarmLocked() }
    }

    AsyncFunction("isDndBypassGranted") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@AsyncFunction true
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return@AsyncFunction false
      nm.isNotificationPolicyAccessGranted
    }

    AsyncFunction("openEmergencyAlertSettings") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
          putExtra(Settings.EXTRA_CHANNEL_ID, "emergency")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      }
      context.startActivity(intent)
    }

    AsyncFunction("openDndPolicySettings") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val intent = Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
      }
    }

    AsyncFunction("setQuickBar") { enabled: Boolean, partnerName: String?, body: String? ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsQuickBarManager.setEnabled(context, enabled, partnerName, body)
      return@AsyncFunction Unit
    }

    AsyncFunction("updateQuickBarBody") { partnerName: String?, body: String? ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsQuickBarManager.updateBody(context, partnerName, body)
      return@AsyncFunction Unit
    }

    AsyncFunction("showQuickBarConfirmation") { title: String, body: String ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsQuickBarManager.showConfirmation(context, title, body)
      return@AsyncFunction Unit
    }

    AsyncFunction("syncAuth") { supabaseUrl: String?, anonKey: String?, accessToken: String?, partnerName: String? ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsBackgroundSender.saveAuth(context, supabaseUrl, anonKey, accessToken, partnerName)
      return@AsyncFunction Unit
    }

    AsyncFunction("syncRefreshToken") { refreshToken: String? ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsBackgroundSender.saveRefreshToken(context, refreshToken)
      return@AsyncFunction Unit
    }

    AsyncFunction("setShakeSosEnabled") { enabled: Boolean ->
      shakeEnabled = enabled
      val context = appContext.reactContext?.applicationContext
      syncShakeListener(context)
      return@AsyncFunction Unit
    }
  }
}
