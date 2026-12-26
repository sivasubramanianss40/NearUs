package expo.modules.nearuswidget

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat

object NearUsQuickBarBridge {
  @Volatile
  var listener: ((String) -> Unit)? = null

  fun emit(action: String): Boolean {
    val cb = listener ?: return false
    return try {
      cb(action)
      true
    } catch (_: Throwable) {
      false
    }
  }
}

object NearUsQuickBarManager {
  const val PREFS = "nearus_quick_bar"
  const val KEY_ENABLED = "enabled"
  const val KEY_PARTNER_NAME = "partner_name"
  const val KEY_BODY = "body"

  const val CHANNEL_ID = "quick_bar"
  const val CONFIRM_CHANNEL_ID = "quick_bar_confirm"
  const val NOTIFICATION_ID = 94101
  const val CONFIRM_NOTIFICATION_ID = 94102

  const val ACTION_DISMISSED = "expo.modules.nearuswidget.QUICK_BAR_DISMISSED"
  const val ACTION_THINKING = "expo.modules.nearuswidget.QUICK_BAR_THINKING"
  const val ACTION_SOS = "expo.modules.nearuswidget.QUICK_BAR_SOS"

  private const val DEFAULT_BODY = "Tap an action below — Thinking of you, Track, or SOS."

  private fun pendingFlags(): Int {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
  }

  private fun smallIconRes(context: Context): Int {
    val mono = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (mono != 0) return mono
    val appIcon = context.applicationInfo.icon
    return if (appIcon != 0) appIcon else android.R.drawable.ic_menu_compass
  }

  private fun ensureChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val barChannel = NotificationChannel(
      CHANNEL_ID,
      "Always-on Quick Bar",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Silent pinned shortcut bar for Thinking of you, Track & SOS."
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      enableLights(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }

    val confirmChannel = NotificationChannel(
      CONFIRM_CHANNEL_ID,
      "Quick Action Confirmations",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Silent confirmation banner when a quick bar action is sent."
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      enableLights(false)
      lockscreenVisibility = Notification.VISIBILITY_PRIVATE
    }

    nm.createNotificationChannel(barChannel)
    nm.createNotificationChannel(confirmChannel)
  }

  fun setEnabled(context: Context, enabled: Boolean, partnerName: String?, body: String?) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    prefs.edit()
      .putBoolean(KEY_ENABLED, enabled)
      .putString(KEY_PARTNER_NAME, partnerName.orEmpty().trim())
      .putString(KEY_BODY, if (body.isNullOrBlank()) DEFAULT_BODY else body.trim())
      .apply()

    if (enabled) {
      show(context)
    } else {
      cancel(context)
    }
  }

  fun updateBody(context: Context, partnerName: String?, body: String?) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (!prefs.getBoolean(KEY_ENABLED, false)) return
    prefs.edit()
      .apply {
        if (!partnerName.isNullOrBlank()) putString(KEY_PARTNER_NAME, partnerName.trim())
        putString(KEY_BODY, if (body.isNullOrBlank()) DEFAULT_BODY else body.trim())
      }
      .apply()
    show(context)
  }

  fun isEnabled(context: Context): Boolean {
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)
  }

  fun show(context: Context) {
    if (!isEnabled(context)) return
    ensureChannels(context)
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val partnerName = prefs.getString(KEY_PARTNER_NAME, "").orEmpty().trim()
    val body = prefs.getString(KEY_BODY, DEFAULT_BODY).orEmpty().ifBlank { DEFAULT_BODY }
    val title = if (partnerName.isNotEmpty()) "NearUs · $partnerName" else "NearUs Quick Bar"

    val openHomeIntent = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://")).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val openHomePending = PendingIntent.getActivity(context, 1001, openHomeIntent, pendingFlags())

    // Broadcast when user swipes away on Android 14+ so we re-post immediately.
    val dismissIntent = Intent(context, NearUsQuickBarReceiver::class.java).apply {
      action = ACTION_DISMISSED
    }
    val dismissPending = PendingIntent.getBroadcast(context, 1002, dismissIntent, pendingFlags())

    // Action 1: Thinking of you (silent via JS bridge if alive, deep link fallback if killed).
    val thinkingIntent = Intent(context, NearUsQuickBarReceiver::class.java).apply {
      action = ACTION_THINKING
    }
    val thinkingPending = PendingIntent.getBroadcast(context, 1003, thinkingIntent, pendingFlags())

    // Action 2: Track (opens Orbit directly so live GPS starts reliably).
    val trackIntent = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://orbit")).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val trackPending = PendingIntent.getActivity(context, 1004, trackIntent, pendingFlags())

    // Action 3: SOS (triggers SOS immediately if JS alive, opens Emergency either way).
    val sosIntent = Intent(context, NearUsQuickBarReceiver::class.java).apply {
      action = ACTION_SOS
    }
    val sosPending = PendingIntent.getBroadcast(context, 1005, sosIntent, pendingFlags())

    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIconRes(context))
      .setColor(Color.parseColor("#2DD4BF"))
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setContentIntent(openHomePending)
      .setDeleteIntent(dismissPending)
      .setOngoing(true)
      .setAutoCancel(false)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .addAction(0, "Thinking of you", thinkingPending)
      .addAction(0, "Track", trackPending)
      .addAction(0, "SOS", sosPending)
      .build()

    notification.flags = notification.flags or Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR

    try {
      nm.notify(NOTIFICATION_ID, notification)
    } catch (_: SecurityException) {
      // POST_NOTIFICATIONS permission not granted yet.
    } catch (_: Throwable) {
      // Ignore OEM notification manager edge cases.
    }
  }

  fun showConfirmation(context: Context, title: String, body: String) {
    ensureChannels(context)
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val notification = NotificationCompat.Builder(context, CONFIRM_CHANNEL_ID)
      .setSmallIcon(smallIconRes(context))
      .setColor(Color.parseColor("#2DD4BF"))
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setOngoing(false)
      .setAutoCancel(true)
      .setSilent(true)
      .setTimeoutAfter(4000L)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .build()

    try {
      nm.notify(CONFIRM_NOTIFICATION_ID, notification)
    } catch (_: SecurityException) {
    } catch (_: Throwable) {
    }
  }

  fun cancel(context: Context) {
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    try {
      nm.cancel(NOTIFICATION_ID)
      nm.cancel(CONFIRM_NOTIFICATION_ID)
    } catch (_: Throwable) {
    }
  }
}

class NearUsQuickBarReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val appContext = context.applicationContext
    when (intent.action) {
      NearUsQuickBarManager.ACTION_DISMISSED -> {
        if (NearUsQuickBarManager.isEnabled(appContext)) {
          // Small post delay avoids Android dropping immediate re-post during swipe animation.
          Handler(Looper.getMainLooper()).postDelayed({
            if (NearUsQuickBarManager.isEnabled(appContext)) {
              NearUsQuickBarManager.show(appContext)
            }
          }, 180L)
        }
      }
      NearUsQuickBarManager.ACTION_THINKING -> {
        val handledByJs = NearUsQuickBarBridge.emit("thinking_of_you")
        if (!handledByJs) {
          val launch = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://widget-heartbeat?type=thinking_of_you")).apply {
            setPackage(appContext.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          }
          try {
            appContext.startActivity(launch)
          } catch (_: Throwable) {
          }
        }
        if (NearUsQuickBarManager.isEnabled(appContext)) {
          NearUsQuickBarManager.show(appContext)
        }
      }
      NearUsQuickBarManager.ACTION_SOS -> {
        val handledByJs = NearUsQuickBarBridge.emit("sos")
        if (!handledByJs) {
          val launch = Intent(Intent.ACTION_VIEW, Uri.parse("nearus://emergency")).apply {
            setPackage(appContext.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          }
          try {
            appContext.startActivity(launch)
          } catch (_: Throwable) {
          }
        }
        if (NearUsQuickBarManager.isEnabled(appContext)) {
          NearUsQuickBarManager.show(appContext)
        }
      }
    }
  }
}

class NearUsQuickBarBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
      val appContext = context.applicationContext
      if (NearUsQuickBarManager.isEnabled(appContext)) {
        NearUsQuickBarManager.show(appContext)
      }
    }
  }
}
