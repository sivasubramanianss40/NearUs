package expo.modules.nearuswidget

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object NearUsBackgroundSender {
  private const val PREFS = "nearus_widget_auth"
  private const val KEY_URL = "supabase_url"
  private const val KEY_ANON = "supabase_anon_key"
  private const val KEY_TOKEN = "access_token"
  private const val KEY_REFRESH = "refresh_token"
  private const val KEY_PARTNER = "partner_name"

  enum class ResultStatus {
    SUCCESS,
    UNAUTHORIZED,
    ERROR,
  }

  data class SendResult(val status: ResultStatus, val message: String? = null)

  fun saveAuth(
    context: Context,
    supabaseUrl: String?,
    anonKey: String?,
    accessToken: String?,
    partnerName: String?,
  ) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    prefs.edit()
      .putString(KEY_URL, supabaseUrl.orEmpty().trim().trimEnd('/'))
      .putString(KEY_ANON, anonKey.orEmpty().trim())
      .putString(KEY_TOKEN, accessToken.orEmpty().trim())
      .putString(KEY_PARTNER, partnerName.orEmpty().trim())
      .apply()
  }

  fun saveRefreshToken(context: Context, refreshToken: String?) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_REFRESH, refreshToken.orEmpty().trim())
      .apply()
  }

  private fun refreshAccessToken(context: Context, baseUrl: String, anonKey: String): String? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val refresh = prefs.getString(KEY_REFRESH, "").orEmpty()
    if (refresh.isBlank()) return null
    return try {
      val body = JSONObject().put("refresh_token", refresh).toString()
      val (code, resp) = request("POST", "$baseUrl/auth/v1/token?grant_type=refresh_token", anonKey, anonKey, body)
      if (code !in 200..299) return null
      val json = JSONObject(resp)
      val newAccess = json.optString("access_token", "").trim()
      val newRefresh = json.optString("refresh_token", "").trim()
      if (newAccess.isBlank()) return null
      prefs.edit()
        .putString(KEY_TOKEN, newAccess)
        .apply { if (newRefresh.isNotBlank()) putString(KEY_REFRESH, newRefresh) }
        .apply()
      newAccess
    } catch (_: Throwable) {
      null
    }
  }

  @SuppressLint("MissingPermission")
  private fun pushLastKnownLocation(context: Context, baseUrl: String, anonKey: String, token: String) {
    val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    if (!fine && !coarse) return
    try {
      val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
      val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
      var best: Location? = null
      for (p in providers) {
        val loc = try { lm.getLastKnownLocation(p) } catch (_: Throwable) { null } ?: continue
        if (best == null || loc.time > best.time) best = loc
      }
      val chosen = best ?: return
      val body = JSONObject()
        .put("lat", chosen.latitude)
        .put("lon", chosen.longitude)
        .put("accuracy", chosen.accuracy.toDouble())
        .toString()
      request("POST", "$baseUrl/rest/v1/rpc/upsert_my_location", anonKey, token, body)
    } catch (_: Throwable) {
    }
  }

  fun clearAuth(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }

  fun hasAuth(context: Context): Boolean {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return prefs.getString(KEY_URL, "").orEmpty().isNotBlank() &&
      prefs.getString(KEY_ANON, "").orEmpty().isNotBlank() &&
      prefs.getString(KEY_TOKEN, "").orEmpty().isNotBlank()
  }

  suspend fun sendBedtimeAlert(context: Context, kind: String = "bedtime_alert"): SendResult {
    val appCtx = context.applicationContext
    val prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val baseUrl = prefs.getString(KEY_URL, "").orEmpty()
    val anonKey = prefs.getString(KEY_ANON, "").orEmpty()
    val token = prefs.getString(KEY_TOKEN, "").orEmpty()
    if (baseUrl.isBlank() || anonKey.isBlank() || token.isBlank()) {
      return SendResult(ResultStatus.UNAUTHORIZED, "Sign in required")
    }
    return withContext(Dispatchers.IO) {
      try {
        var activeToken = token
        val body = JSONObject().put("kind", kind).toString()
        var (code, resp) = request("POST", "$baseUrl/functions/v1/dispatch-notification", anonKey, activeToken, body)
        if (code == 401 || code == 403) {
          val refreshed = refreshAccessToken(appCtx, baseUrl, anonKey)
          if (refreshed != null) {
            activeToken = refreshed
            val retryRes = request("POST", "$baseUrl/functions/v1/dispatch-notification", anonKey, activeToken, body)
            code = retryRes.first
            resp = retryRes.second
          }
        }
        when {
          code in 200..299 -> SendResult(ResultStatus.SUCCESS)
          code == 401 || code == 403 -> SendResult(ResultStatus.UNAUTHORIZED, resp)
          else -> SendResult(ResultStatus.ERROR, "HTTP $code")
        }
      } catch (e: Throwable) {
        SendResult(ResultStatus.ERROR, e.message)
      }
    }
  }

  fun partnerFirstName(context: Context): String {
    val fromAuth = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(KEY_PARTNER, "").orEmpty().trim()
    val fromWidget = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
      .getString(NearUsGlanceWidget.PARTNER_NAME, "").orEmpty().trim()
    val raw = if (fromAuth.isNotEmpty()) fromAuth else fromWidget
    val first = raw.split(" ").firstOrNull().orEmpty().trim()
    return if (first.isNotEmpty()) first else "your partner"
  }

  private fun labelForHeartbeat(eventType: String): String {
    return when (eventType) {
      "hug" -> "Warm hug"
      "kiss" -> "A kiss"
      "missing_you" -> "Missing you"
      "good_morning" -> "Good morning"
      "good_night" -> "Good night"
      else -> "Thinking of you"
    }
  }

  private fun request(
    method: String,
    urlStr: String,
    anonKey: String,
    accessToken: String,
    jsonBody: String? = null,
  ): Pair<Int, String> {
    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = 8000
      readTimeout = 10000
      setRequestProperty("apikey", anonKey)
      setRequestProperty("Authorization", "Bearer $accessToken")
      setRequestProperty("Accept", "application/json")
      if (jsonBody != null) {
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
      }
    }
    return try {
      if (jsonBody != null) {
        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
      }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val text = if (stream != null) {
        BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
      } else {
        ""
      }
      Pair(code, text)
    } finally {
      conn.disconnect()
    }
  }

  private fun launchDeepLink(context: Context, uri: String) {
    val intent = (context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(Intent.ACTION_MAIN).setComponent(
        ComponentName(context.packageName, "${context.packageName}.MainActivity"),
      ))
      .setAction(Intent.ACTION_VIEW)
      .setData(Uri.parse(uri))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    try {
      context.startActivity(intent)
    } catch (_: Throwable) {
    }
  }

  suspend fun sendHeartbeat(context: Context, eventType: String, fallbackOpenApp: Boolean = true): SendResult {
    val appCtx = context.applicationContext
    val prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val baseUrl = prefs.getString(KEY_URL, "").orEmpty()
    val anonKey = prefs.getString(KEY_ANON, "").orEmpty()
    val token = prefs.getString(KEY_TOKEN, "").orEmpty()
    val partner = partnerFirstName(appCtx)
    val label = labelForHeartbeat(eventType)

    if (baseUrl.isBlank() || anonKey.isBlank() || token.isBlank()) {
      if (fallbackOpenApp) launchDeepLink(appCtx, "nearus://widget-heartbeat?type=$eventType")
      return SendResult(ResultStatus.UNAUTHORIZED, "Sign in required")
    }

    val result = withContext(Dispatchers.IO) {
      try {
        var activeToken = token
        val body = JSONObject()
          .put("kind", "heartbeat")
          .put("event_type", eventType)
          .toString()
        var (code, resp) = request("POST", "$baseUrl/functions/v1/dispatch-notification", anonKey, activeToken, body)
        if (code == 401 || code == 403) {
          val refreshed = refreshAccessToken(appCtx, baseUrl, anonKey)
          if (refreshed != null) {
            activeToken = refreshed
            val retryRes = request("POST", "$baseUrl/functions/v1/dispatch-notification", anonKey, activeToken, body)
            code = retryRes.first
            resp = retryRes.second
          }
        }
        when {
          code in 200..299 -> SendResult(ResultStatus.SUCCESS)
          code == 401 || code == 403 -> SendResult(ResultStatus.UNAUTHORIZED, resp)
          else -> SendResult(ResultStatus.ERROR, "HTTP $code")
        }
      } catch (e: Throwable) {
        SendResult(ResultStatus.ERROR, e.message)
      }
    }

    when (result.status) {
      ResultStatus.SUCCESS -> {
        appCtx.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
          .edit()
          .putString(NearUsGlanceWidget.LAST_TOUCH, "$label · just now")
          .apply()
        try { NearUsGlanceWidget().updateAll(appCtx) } catch (_: Throwable) {}
        NearUsQuickBarManager.updateBody(appCtx, null, "$label sent to $partner ✓")
        NearUsQuickBarManager.showConfirmation(appCtx, "Sent to $partner", "$label was shared with $partner.")
      }
      ResultStatus.UNAUTHORIZED -> {
        if (fallbackOpenApp) launchDeepLink(appCtx, "nearus://widget-heartbeat?type=$eventType")
      }
      ResultStatus.ERROR -> {
        NearUsQuickBarManager.showConfirmation(appCtx, "Could not send", "$label could not reach $partner. Check connection.")
      }
    }

    return result
  }

  suspend fun sendSos(context: Context, fallbackOpenApp: Boolean = true): SendResult {
    val appCtx = context.applicationContext
    val prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val baseUrl = prefs.getString(KEY_URL, "").orEmpty()
    val anonKey = prefs.getString(KEY_ANON, "").orEmpty()
    val token = prefs.getString(KEY_TOKEN, "").orEmpty()
    val partner = partnerFirstName(appCtx)

    if (baseUrl.isBlank() || anonKey.isBlank() || token.isBlank()) {
      if (fallbackOpenApp) launchDeepLink(appCtx, "nearus://emergency")
      return SendResult(ResultStatus.UNAUTHORIZED, "Sign in required")
    }

    val result = withContext(Dispatchers.IO) {
      try {
        var activeToken = token
        val rpcBody = JSONObject().put("activation", "sos").toString()
        var (rpcCode, rpcResp) = request("POST", "$baseUrl/rest/v1/rpc/start_emergency", anonKey, activeToken, rpcBody)
        if (rpcCode == 401 || rpcCode == 403) {
          val refreshed = refreshAccessToken(appCtx, baseUrl, anonKey)
          if (refreshed != null) {
            activeToken = refreshed
            val retryRpc = request("POST", "$baseUrl/rest/v1/rpc/start_emergency", anonKey, activeToken, rpcBody)
            rpcCode = retryRpc.first
            rpcResp = retryRpc.second
          }
        }
        if (rpcCode == 401 || rpcCode == 403) return@withContext SendResult(ResultStatus.UNAUTHORIZED, rpcResp)
        if (rpcCode !in 200..299) return@withContext SendResult(ResultStatus.ERROR, "HTTP $rpcCode")

        // Best-effort attach last-known Android GPS fix immediately so partner sees her location right away.
        pushLastKnownLocation(appCtx, baseUrl, anonKey, activeToken)

        val sessionId = rpcResp.trim().removeSurrounding("\"")
        if (sessionId.isNotBlank()) {
          val evtUrl = "$baseUrl/rest/v1/emergency_events?select=id&session_id=eq.$sessionId&event_type=eq.activated&order=created_at.desc&limit=1"
          val (evtCode, evtResp) = request("GET", evtUrl, anonKey, activeToken, null)
          if (evtCode in 200..299) {
            val arr = JSONArray(evtResp)
            if (arr.length() > 0) {
              val eventId = arr.getJSONObject(0).optString("id", "")
              if (eventId.isNotBlank()) {
                val pushBody = JSONObject()
                  .put("kind", "emergency")
                  .put("event_id", eventId)
                  .toString()
                request("POST", "$baseUrl/functions/v1/dispatch-notification", anonKey, activeToken, pushBody)
              }
            }
          }
        }
        SendResult(ResultStatus.SUCCESS)
      } catch (e: Throwable) {
        SendResult(ResultStatus.ERROR, e.message)
      }
    }

    when (result.status) {
      ResultStatus.SUCCESS -> {
        appCtx.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
          .edit()
          .putString(NearUsGlanceWidget.EMERGENCY_STATUS, "SOS active · sent to $partner")
          .apply()
        try { NearUsEmergencyWidget().updateAll(appCtx) } catch (_: Throwable) {}
        NearUsQuickBarManager.updateBody(appCtx, null, "SOS alert sent to $partner")
        NearUsQuickBarManager.showConfirmation(appCtx, "SOS sent to $partner", "Emergency alert was shared with $partner.")
      }
      ResultStatus.UNAUTHORIZED -> {
        if (fallbackOpenApp) launchDeepLink(appCtx, "nearus://emergency")
      }
      ResultStatus.ERROR -> {
        NearUsQuickBarManager.showConfirmation(appCtx, "SOS retry needed", "Open NearUs to confirm alert for $partner.")
        if (fallbackOpenApp) launchDeepLink(appCtx, "nearus://emergency")
      }
    }

    return result
  }
}
