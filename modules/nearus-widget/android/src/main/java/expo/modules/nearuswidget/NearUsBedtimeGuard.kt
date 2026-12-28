package expo.modules.nearuswidget

import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Built-in local bedtime check-in (11:10 PM in the phone's local timezone).
 * Checks strictly whether the screen is awake and unlocked (PowerManager + KeyguardManager)
 * without reading app names or using Usage Access.
 *
 * Flow:
 *  - 23:10 local time: if unlocked & awake, notifies the user with "Okay, sleeping" button
 *    and arms a 5-minute follow-up check.
 *  - Tapping "Okay, sleeping" dismisses the prompt and resets the 5-minute check timer.
 *  - 5 minutes later: if the screen is STILL unlocked & awake, informs the user and sends
 *    a push notification to their paired partner via dispatch-notification (kind: bedtime_alert).
 */
object NearUsBedtimeGuard {
  const val CHANNEL_ID = "nearus_bedtime_quiet"
  const val NOTIF_ID = 4910
  const val ACTION_CHECK = "expo.modules.nearuswidget.BEDTIME_CHECK"
  const val ACTION_OKAY = "expo.modules.nearuswidget.BEDTIME_OKAY"
  const val ACTION_NEED_PARTNER = "expo.modules.nearuswidget.BEDTIME_NEED_PARTNER"
  const val ACTION_FOLLOWUP = "expo.modules.nearuswidget.BEDTIME_FOLLOWUP"

  private const val PREFS = "nearus_bedtime_guard"
  private const val KEY_COMPLAINED_DATE = "complained_date"
  private const val KEY_NUDGED_DATE = "nudged_date"
  private const val BEDTIME_HOUR = 23
  private const val BEDTIME_MINUTE = 10
  private const val FOLLOWUP_DELAY_MS = 5 * 60 * 1000L

  private fun todayStamp(): String =
    SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Calendar.getInstance().time)

  fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Bedtime check-in",
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
      description = "Silent late-night bedtime reminders and partner check-ins."
      setSound(null, null)
      enableVibration(false)
      enableLights(false)
    }
    nm.createNotificationChannel(channel)
  }

  fun isPhoneUnlockedAndAwake(context: Context): Boolean {
    return try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
      val km = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager ?: return false
      pm.isInteractive && !km.isKeyguardLocked
    } catch (_: Throwable) {
      false
    }
  }

  private fun receiverPendingIntent(context: Context, action: String, requestCode: Int): PendingIntent {
    val intent = Intent(context, NearUsBedtimeReceiver::class.java).setAction(action)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
    return PendingIntent.getBroadcast(context, requestCode, intent, flags)
  }

  private fun openAppPendingIntent(context: Context): PendingIntent {
    val launch = (context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(Intent.ACTION_MAIN).setComponent(
        ComponentName(context.packageName, "${context.packageName}.MainActivity"),
      )).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
    return PendingIntent.getActivity(context, 4913, launch, flags)
  }

  private fun smallIconRes(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else context.applicationInfo.icon
  }

  fun scheduleNextCheck(context: Context) {
    val appCtx = context.applicationContext
    val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val cal = Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, BEDTIME_HOUR)
      set(Calendar.MINUTE, BEDTIME_MINUTE)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (timeInMillis <= System.currentTimeMillis() + 5_000L) {
        add(Calendar.DAY_OF_YEAR, 1)
      }
    }
    val pi = receiverPendingIntent(appCtx, ACTION_CHECK, 4911)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
      } else {
        am.set(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
      }
    } catch (_: Throwable) {}
  }

  fun scheduleFollowUp(context: Context) {
    val appCtx = context.applicationContext
    val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val triggerAt = System.currentTimeMillis() + FOLLOWUP_DELAY_MS
    val pi = receiverPendingIntent(appCtx, ACTION_FOLLOWUP, 4912)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
      }
    } catch (_: Throwable) {}
  }

  fun handleCheck(context: Context) {
    val appCtx = context.applicationContext
    scheduleNextCheck(appCtx)

    // Only nudge when user is signed in with a paired partner and screen is actively unlocked.
    if (!NearUsBackgroundSender.hasAuth(appCtx)) return
    if (!isPhoneUnlockedAndAwake(appCtx)) return

    val prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val today = todayStamp()
    if (prefs.getString(KEY_NUDGED_DATE, "") == today) return
    prefs.edit().putString(KEY_NUDGED_DATE, today).apply()

    ensureChannel(appCtx)
    val partner = NearUsBackgroundSender.partnerFirstName(appCtx)
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val okayPi = receiverPendingIntent(appCtx, ACTION_OKAY, 4914)
    val needPi = receiverPendingIntent(appCtx, ACTION_NEED_PARTNER, 4915)
    val notif = NotificationCompat.Builder(appCtx, CHANNEL_ID)
      .setSmallIcon(smallIconRes(appCtx))
      .setContentTitle("Hey, why didn't you sleep yet?")
      .setContentText("It's past 11:10! You have 5 minutes to sleep — or I'm telling $partner.")
      .setStyle(
        NotificationCompat.BigTextStyle()
          .bigText("It's past 11:10! You have 5 minutes to sleep — or I'm telling $partner."),
      )
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setSilent(true)
      .setAutoCancel(true)
      .setContentIntent(openAppPendingIntent(appCtx))
      .addAction(0, "Okay, sleeping", okayPi)
      .addAction(0, "Needs $partner", needPi)
      .build()

    try {
      nm.notify(NOTIF_ID, notif)
    } catch (_: Throwable) {}

    scheduleFollowUp(appCtx)
  }

  fun handleOkay(context: Context) {
    val appCtx = context.applicationContext
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    nm?.cancel(NOTIF_ID)
    // Give a full 5 minutes from tapping "Okay, sleeping" to actually lock/sleep the phone.
    scheduleFollowUp(appCtx)
  }

  suspend fun handleNeedPartner(context: Context) {
    val appCtx = context.applicationContext
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    nm?.cancel(NOTIF_ID)
    // Mark complained today so the 5-minute follow-up doesn't fire a duplicate alert.
    appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_COMPLAINED_DATE, todayStamp())
      .apply()
    NearUsBackgroundSender.sendBedtimeAlert(appCtx, "bedtime_need_partner")
    try {
      val launch = (appCtx.packageManager.getLaunchIntentForPackage(appCtx.packageName)
        ?: Intent(Intent.ACTION_MAIN).setComponent(
          ComponentName(appCtx.packageName, "${appCtx.packageName}.MainActivity"),
        )).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      appCtx.startActivity(launch)
    } catch (_: Throwable) {}
  }

  suspend fun handleFollowUp(context: Context) {
    val appCtx = context.applicationContext
    if (!NearUsBackgroundSender.hasAuth(appCtx)) return
    if (!isPhoneUnlockedAndAwake(appCtx)) return

    val prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val today = todayStamp()
    if (prefs.getString(KEY_COMPLAINED_DATE, "") == today) return
    prefs.edit().putString(KEY_COMPLAINED_DATE, today).apply()

    ensureChannel(appCtx)
    val partner = NearUsBackgroundSender.partnerFirstName(appCtx)
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val notif = NotificationCompat.Builder(appCtx, CHANNEL_ID)
      .setSmallIcon(smallIconRes(appCtx))
      .setContentTitle("Still awake past 11:10!")
      .setContentText("I tried warning you — I complained about you to $partner. Remaining $partner handles.")
      .setStyle(
        NotificationCompat.BigTextStyle()
          .bigText("I tried warning you — I complained about you to $partner. Remaining $partner handles."),
      )
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setSilent(true)
      .setAutoCancel(true)
      .setContentIntent(openAppPendingIntent(appCtx))
      .build()

    try {
      nm?.notify(NOTIF_ID, notif)
    } catch (_: Throwable) {}

    NearUsBackgroundSender.sendBedtimeAlert(appCtx)
  }
}

class NearUsBedtimeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED -> NearUsBedtimeGuard.scheduleNextCheck(context)
      NearUsBedtimeGuard.ACTION_CHECK -> NearUsBedtimeGuard.handleCheck(context)
      NearUsBedtimeGuard.ACTION_OKAY -> NearUsBedtimeGuard.handleOkay(context)
      NearUsBedtimeGuard.ACTION_NEED_PARTNER -> {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
          try {
            NearUsBedtimeGuard.handleNeedPartner(context)
          } finally {
            pending.finish()
          }
        }
      }
      NearUsBedtimeGuard.ACTION_FOLLOWUP -> {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
          try {
            NearUsBedtimeGuard.handleFollowUp(context)
          } finally {
            pending.finish()
          }
        }
      }
    }
  }
}
