package expo.modules.nearuswidget

import android.content.Context
import androidx.glance.appwidget.updateAll
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NearUsWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NearUsWidget")

    AsyncFunction("update") Coroutine { partnerName: String?, lastTouch: String?, showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      val preferences = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
      preferences.edit()
        .putString(NearUsGlanceWidget.PARTNER_NAME, partnerName.orEmpty())
        .putString(NearUsGlanceWidget.LAST_TOUCH, lastTouch.orEmpty())
        .putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails)
        .apply()
      NearUsGlanceWidget().updateAll(context)
    }

    AsyncFunction("setShowDetails") Coroutine { showDetails: Boolean ->
      val context = appContext.reactContext?.applicationContext ?: return@Coroutine
      context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
        .edit().putBoolean(NearUsGlanceWidget.SHOW_DETAILS, showDetails).apply()
      NearUsGlanceWidget().updateAll(context)
    }
  }
}
