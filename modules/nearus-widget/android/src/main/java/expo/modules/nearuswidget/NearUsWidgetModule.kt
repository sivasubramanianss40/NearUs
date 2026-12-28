package expo.modules.nearuswidget

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.WindowManager
import androidx.glance.appwidget.updateAll
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NearUsWidgetModule : Module() {
  private var alarmPlayer: MediaPlayer? = null
  private var callRingPlayer: MediaPlayer? = null
  private var callRingStopRunnable: Runnable? = null
  private val mainHandler = Handler(Looper.getMainLooper())

  private fun getVibrator(context: Context): Vibrator? {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun stopCallRingLocked(context: Context?) {
    callRingStopRunnable?.let { mainHandler.removeCallbacks(it) }
    callRingStopRunnable = null
    try {
      callRingPlayer?.stop()
    } catch (_: Throwable) {}
    try {
      callRingPlayer?.release()
    } catch (_: Throwable) {}
    callRingPlayer = null
    try {
      context?.let { getVibrator(it)?.cancel() }
    } catch (_: Throwable) {}
  }

  private fun startCallRing(context: Context) {
    synchronized(this) {
      stopCallRingLocked(context)
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      val uri: Uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        ?: return

      try {
        val player = MediaPlayer().apply {
          setAudioAttributes(attrs)
          setDataSource(context, uri)
          isLooping = true
          prepare()
          start()
        }
        callRingPlayer = player
      } catch (_: Throwable) {
        stopCallRingLocked(context)
      }

      try {
        val vibrator = getVibrator(context)
        val pattern = longArrayOf(0, 1000, 900)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
          @Suppress("DEPRECATION")
          vibrator?.vibrate(pattern, 0)
        }
      } catch (_: Throwable) {}

      // Auto-stop ringtone after 45s so a missed call never rings forever.
      val stopTask = Runnable {
        synchronized(this) { stopCallRingLocked(context) }
      }
      callRingStopRunnable = stopTask
      mainHandler.postDelayed(stopTask, 45_000L)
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
      NearUsShakeBridge.appInForeground = true
      NearUsShakeBridge.listener = { gForce ->
        sendEvent("onShakeSos", mapOf("gForce" to gForce))
      }
      val context = appContext.reactContext?.applicationContext
      if (context != null) {
        NearUsBedtimeGuard.scheduleNextCheck(context)
        if (NearUsShakeManager.isEnabled(context)) {
          NearUsShakeManager.start(context)
        }
      }
    }

    OnActivityEntersForeground {
      NearUsShakeBridge.appInForeground = true
      val context = appContext.reactContext?.applicationContext
      if (context != null) {
        NearUsBedtimeGuard.scheduleNextCheck(context)
        if (NearUsShakeManager.isEnabled(context)) {
          NearUsShakeManager.start(context)
        }
      }
    }

    OnActivityEntersBackground {
      NearUsShakeBridge.appInForeground = false
    }

    OnDestroy {
      NearUsQuickBarBridge.listener = null
      NearUsShakeBridge.listener = null
      NearUsShakeBridge.appInForeground = false
      val ctx = appContext.reactContext?.applicationContext
      synchronized(this) {
        stopAlarmLocked()
        stopCallRingLocked(ctx)
      }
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

    AsyncFunction("playCallRingtone") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      startCallRing(context)
    }

    AsyncFunction("stopCallRingtone") {
      val context = appContext.reactContext?.applicationContext
      synchronized(this) { stopCallRingLocked(context) }
    }

    AsyncFunction("getAppVersionCode") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction 0
      return@AsyncFunction try {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          info.longVersionCode.toInt()
        } else {
          @Suppress("DEPRECATION")
          info.versionCode
        }
      } catch (_: Throwable) {
        0
      }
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
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      NearUsShakeManager.setEnabled(context, enabled)
      return@AsyncFunction Unit
    }

    AsyncFunction("isShakeSosEnabled") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction false
      return@AsyncFunction NearUsShakeManager.isEnabled(context)
    }

    AsyncFunction("hasShakeSosPreference") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction false
      return@AsyncFunction context.getSharedPreferences(NearUsShakeManager.PREFS, Context.MODE_PRIVATE)
        .contains(NearUsShakeManager.KEY_ENABLED)
    }

    AsyncFunction("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@AsyncFunction true
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return@AsyncFunction false
      return@AsyncFunction pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    AsyncFunction("openBatteryOptimizationSettings") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignoring = pm?.isIgnoringBatteryOptimizations(context.packageName) == true
        if (!ignoring) {
          try {
            val req = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
              data = Uri.parse("package:${context.packageName}")
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(req)
            return@AsyncFunction Unit
          } catch (_: Throwable) {}
        }
      }
      try {
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(details)
      } catch (_: Throwable) {}
      return@AsyncFunction Unit
    }

    AsyncFunction("setKeepScreenOn") { enabled: Boolean ->
      val activity = appContext.currentActivity ?: return@AsyncFunction Unit
      activity.runOnUiThread {
        try {
          if (enabled) {
            activity.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          } else {
            activity.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          }
        } catch (_: Throwable) {}
      }
      return@AsyncFunction Unit
    }

    AsyncFunction("setCallCommunicationDevice") { preferSpeaker: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction false
      return@AsyncFunction try {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@AsyncFunction false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val devices = am.availableCommunicationDevices
          val preferred =
            devices.firstOrNull {
              it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                it.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
            }
              ?: if (preferSpeaker) {
                devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
              } else {
                devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
              }
              ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
          if (preferred != null) am.setCommunicationDevice(preferred) else false
        } else {
          @Suppress("DEPRECATION")
          am.isSpeakerphoneOn = preferSpeaker
          true
        }
      } catch (_: Throwable) {
        false
      }
    }

    AsyncFunction("clearCallCommunicationDevice") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      try {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@AsyncFunction Unit
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          am.clearCommunicationDevice()
        } else {
          @Suppress("DEPRECATION")
          am.isSpeakerphoneOn = false
        }
      } catch (_: Throwable) {}
      return@AsyncFunction Unit
    }

    AsyncFunction("openAutostartSettings") {
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction Unit
      val candidates = listOf(
        // Xiaomi / Redmi / POCO
        ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
        // Vivo / iQOO
        ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
        ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
        // Oppo / Realme
        ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
        ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
        // OnePlus
        ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
        // Huawei / Honor
        ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
        // Samsung Device Care
        ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
      )
      for (cn in candidates) {
        try {
          val intent = Intent().apply {
            component = cn
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          if (intent.resolveActivity(context.packageManager) != null) {
            context.startActivity(intent)
            return@AsyncFunction Unit
          }
        } catch (_: Throwable) {}
      }
      try {
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(details)
      } catch (_: Throwable) {}
      return@AsyncFunction Unit
    }
  }
}
