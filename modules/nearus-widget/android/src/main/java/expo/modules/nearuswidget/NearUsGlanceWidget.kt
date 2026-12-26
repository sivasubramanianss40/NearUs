package expo.modules.nearuswidget

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ExperimentalGlanceApi
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.layout.ContentScale
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider

// Unified obsidian + NearUs teal widget palette (high-contrast for outdoor/low-brightness readability)
private val Obsidian = Color(0xFF09100F)
private val Surface = Color(0xFF0C1514)
private val Teal = Color(0xFF3FE0CC)
private val DangerText = Color(0xFFFFB8B8)
private val DangerDot = Color(0xFFEF4444)
private val Muted = Color(0xFFC5D6D1)
private val Subtle = Color(0xFFA3B8B2)
private val White = Color(0xFFFFFFFF)

// 1. Primary NearUs Heartbeat Widget
class NearUsGlanceWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(
    setOf(DpSize(180.dp, 110.dp), DpSize(280.dp, 160.dp))
  )

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val data = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
    val name = data.getString(PARTNER_NAME, "").orEmpty()
    val lastTouch = data.getString(LAST_TOUCH, "").orEmpty()
    val showDetails = data.getBoolean(SHOW_DETAILS, false)
    provideContent {
      HeartbeatWidgetContent(
        context = context,
        partnerName = if (showDetails && name.isNotBlank()) name else "Your person",
        lastTouch = if (showDetails && lastTouch.isNotBlank()) lastTouch else "A little closer, every day",
        paired = name.isNotBlank(),
        showDetails = showDetails
      )
    }
  }

  companion object {
    const val PREFERENCES = "nearus_widget"
    const val PARTNER_NAME = "partner_name"
    const val LAST_TOUCH = "last_touch"
    const val SHOW_DETAILS = "show_details"
    const val ORBIT_DISTANCE = "orbit_distance"
    const val ORBIT_UPDATED = "orbit_updated"
    const val TOGETHER_TEXT = "together_text"
    const val LAST_MET_LABEL = "last_met_label"
    const val MEET_COUNT_TEXT = "meet_count_text"
    const val CURRENTLY_TOGETHER = "currently_together"
    const val EMERGENCY_STATUS = "emergency_status"
  }
}

class NearUsWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsGlanceWidget()
}

// 2. Orbit Live Distance Widget
class NearUsOrbitWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(
    setOf(DpSize(180.dp, 110.dp), DpSize(280.dp, 140.dp))
  )

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val data = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
    val showDetails = data.getBoolean(NearUsGlanceWidget.SHOW_DETAILS, false)
    val paired = data.getString(NearUsGlanceWidget.PARTNER_NAME, "").orEmpty().isNotBlank()
    val distance = data.getString(NearUsGlanceWidget.ORBIT_DISTANCE, "").orEmpty()
    val updated = data.getString(NearUsGlanceWidget.ORBIT_UPDATED, "").orEmpty()
    val together = data.getString(NearUsGlanceWidget.TOGETHER_TEXT, "").orEmpty()
    provideContent {
      OrbitWidgetContent(
        context = context,
        paired = paired,
        showDetails = showDetails,
        distance = if (showDetails && distance.isNotBlank()) distance else if (paired) "Orbit ready" else "Pair when ready",
        updated = if (showDetails && updated.isNotBlank()) updated else "Tap to open Orbit",
        together = if (showDetails && together.isNotBlank()) together else "Private by default"
      )
    }
  }
}

class NearUsOrbitWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsOrbitWidget()
}

// 3. Emergency SOS & Safety Widget (supports SOS + one-tap 112 cellular call)
class NearUsEmergencyWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(
    setOf(DpSize(180.dp, 110.dp), DpSize(260.dp, 140.dp))
  )

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val data = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
    val status = data.getString(NearUsGlanceWidget.EMERGENCY_STATUS, "").orEmpty()
    provideContent {
      EmergencyWidgetContent(
        context = context,
        status = if (status.isNotBlank()) status else "Safety ready · tap anytime"
      )
    }
  }
}

class NearUsEmergencyWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsEmergencyWidget()
}

// 4. Last Met Long-Distance Counter Widget
class NearUsLastMetWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(
    setOf(DpSize(140.dp, 110.dp), DpSize(240.dp, 130.dp))
  )

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val data = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
    val showDetails = data.getBoolean(NearUsGlanceWidget.SHOW_DETAILS, false)
    val label = data.getString(NearUsGlanceWidget.LAST_MET_LABEL, "").orEmpty()
    val countText = data.getString(NearUsGlanceWidget.MEET_COUNT_TEXT, "").orEmpty()
    val together = data.getBoolean(NearUsGlanceWidget.CURRENTLY_TOGETHER, false)
    provideContent {
      LastMetWidgetContent(
        context = context,
        label = if (showDetails && label.isNotBlank()) label else if (together) "Together now" else "Open Meet-up",
        sub = if (showDetails && countText.isNotBlank()) countText else "Tap for live QR pass",
        together = together
      )
    }
  }
}

class NearUsLastMetWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsLastMetWidget()
}

// 5. Quick 2×2 Alive Presence Widget (Thinking, Miss you, Orbit, SOS)
class NearUsQuickWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(
    setOf(DpSize(180.dp, 110.dp), DpSize(260.dp, 140.dp))
  )

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val data = context.getSharedPreferences(NearUsGlanceWidget.PREFERENCES, Context.MODE_PRIVATE)
    val paired = data.getString(NearUsGlanceWidget.PARTNER_NAME, "").orEmpty().isNotBlank()
    provideContent {
      QuickWidgetContent(context = context, paired = paired)
    }
  }
}

class NearUsQuickWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsQuickWidget()
}

private val HeartbeatTypeKey = ActionParameters.Key<String>("event_type")

class SendHeartbeatAction : ActionCallback {
  override suspend fun onAction(
    context: Context,
    glanceId: GlanceId,
    parameters: ActionParameters,
  ) {
    val eventType = parameters[HeartbeatTypeKey] ?: "thinking_of_you"
    NearUsBackgroundSender.sendHeartbeat(context, eventType, fallbackOpenApp = true)
  }
}

class TriggerSosAction : ActionCallback {
  override suspend fun onAction(
    context: Context,
    glanceId: GlanceId,
    parameters: ActionParameters,
  ) {
    NearUsBackgroundSender.sendSos(context, fallbackOpenApp = true)
  }
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun HeartbeatWidgetContent(
  context: Context,
  partnerName: String,
  lastTouch: String,
  paired: Boolean,
  showDetails: Boolean
) {
  val size = LocalSize.current
  val compact = size.width < 230.dp
  val openIntent = remember(context) { widgetIntent(context, "nearus://") }

  Column(
    modifier = GlanceModifier.fillMaxSize().background(imageProvider = ImageProvider(R.drawable.nearus_widget_card)).padding(12.dp),
    verticalAlignment = Alignment.Vertical.CenterVertically,
    horizontalAlignment = Alignment.Horizontal.Start
  ) {
    Row(verticalAlignment = Alignment.Vertical.CenterVertically, modifier = GlanceModifier.fillMaxWidth()) {
      Row(verticalAlignment = Alignment.Vertical.CenterVertically, modifier = GlanceModifier.defaultWeight().clickable(actionStartActivity(openIntent))) {
        Image(
          provider = ImageProvider(R.drawable.nearus_widget_logo),
          contentDescription = "NearUs",
          contentScale = ContentScale.Fit,
          modifier = GlanceModifier.size(16.dp)
        )
        Spacer(modifier = GlanceModifier.width(6.dp))
        Text("NEARUS", style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 11.sp))
      }
      Box(
        modifier = GlanceModifier.height(22.dp).padding(horizontal = 8.dp)
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_danger))
          .clickable(actionRunCallback<TriggerSosAction>()),
        contentAlignment = Alignment.Center
      ) {
        Text("SOS", style = TextStyle(color = ColorProvider(DangerText), fontWeight = FontWeight.Bold, fontSize = 11.sp))
      }
    }

    Spacer(modifier = GlanceModifier.height(if (compact) 4.dp else 7.dp))
    Text(
      if (paired) partnerName else "Pair when ready",
      style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = if (compact) 16.sp else 20.sp),
      maxLines = 1
    )
    if (!compact) {
      Spacer(modifier = GlanceModifier.height(2.dp))
      Text(lastTouch, style = TextStyle(color = ColorProvider(Muted), fontWeight = FontWeight.Medium, fontSize = 13.sp), maxLines = 1)
      Spacer(modifier = GlanceModifier.defaultWeight())
    } else {
      Spacer(modifier = GlanceModifier.height(6.dp))
    }

    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.CenterVertically) {
      Box(
        modifier = GlanceModifier.defaultWeight().height(if (compact) 36.dp else 40.dp)
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_primary))
          .clickable(
            if (paired) actionRunCallback<SendHeartbeatAction>(actionParametersOf(HeartbeatTypeKey to "thinking_of_you"))
            else actionStartActivity(openIntent)
          ),
        contentAlignment = Alignment.Center
      ) {
        Text(
          if (paired) "Thinking of you" else "Open NearUs",
          style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 12.5.sp),
          maxLines = 1
        )
      }
      if (!compact && paired) {
        Spacer(modifier = GlanceModifier.width(8.dp))
        Box(
          modifier = GlanceModifier.defaultWeight().height(40.dp)
            .background(imageProvider = ImageProvider(R.drawable.nearus_widget_secondary))
            .clickable(actionRunCallback<SendHeartbeatAction>(actionParametersOf(HeartbeatTypeKey to "hug"))),
          contentAlignment = Alignment.Center
        ) {
          Text("Send a hug", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 12.5.sp), maxLines = 1)
        }
      }
    }
    if (!compact) {
      Spacer(modifier = GlanceModifier.height(4.dp))
      Box(modifier = GlanceModifier.fillMaxWidth().height(18.dp).clickable(actionStartActivity(openIntent)), contentAlignment = Alignment.Center) {
        Text(if (showDetails) "Open NearUs" else "Private preview", style = TextStyle(color = ColorProvider(Subtle), fontWeight = FontWeight.Medium, fontSize = 11.sp), maxLines = 1)
      }
    }
  }
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun OrbitWidgetContent(
  context: Context,
  paired: Boolean,
  showDetails: Boolean,
  distance: String,
  updated: String,
  together: String
) {
  val orbitIntent = remember(context) { widgetIntent(context, "nearus://orbit") }
  Column(
    modifier = GlanceModifier.fillMaxSize().background(imageProvider = ImageProvider(R.drawable.nearus_widget_card)).padding(14.dp).clickable(actionStartActivity(orbitIntent)),
    verticalAlignment = Alignment.Vertical.CenterVertically,
    horizontalAlignment = Alignment.Horizontal.Start
  ) {
    Row(verticalAlignment = Alignment.Vertical.CenterVertically, modifier = GlanceModifier.fillMaxWidth()) {
      Image(
        provider = ImageProvider(R.drawable.nearus_widget_logo),
        contentDescription = "NearUs",
        contentScale = ContentScale.Fit,
        modifier = GlanceModifier.size(16.dp)
      )
      Spacer(modifier = GlanceModifier.width(6.dp))
      Text("ORBIT", style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 11.sp))
      Spacer(modifier = GlanceModifier.defaultWeight())
      Text(if (showDetails) "Live" else "Private", style = TextStyle(color = ColorProvider(Subtle), fontWeight = FontWeight.Medium, fontSize = 11.sp))
    }
    Spacer(modifier = GlanceModifier.height(7.dp))
    Text(distance, style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 21.sp), maxLines = 1)
    Spacer(modifier = GlanceModifier.height(2.dp))
    Text(updated, style = TextStyle(color = ColorProvider(Muted), fontWeight = FontWeight.Medium, fontSize = 12.sp), maxLines = 1)
    Spacer(modifier = GlanceModifier.height(4.dp))
    Text(together, style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 12.sp), maxLines = 1)
  }
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun EmergencyWidgetContent(context: Context, status: String) {
  val sosIntent = remember(context) { widgetIntent(context, "nearus://emergency") }
  val call112Intent = remember(context) {
    Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
  }
  Column(
    modifier = GlanceModifier.fillMaxSize().background(imageProvider = ImageProvider(R.drawable.nearus_widget_card)).padding(12.dp),
    verticalAlignment = Alignment.Vertical.CenterVertically,
    horizontalAlignment = Alignment.Horizontal.Start
  ) {
    Row(verticalAlignment = Alignment.Vertical.CenterVertically, modifier = GlanceModifier.fillMaxWidth().clickable(actionStartActivity(sosIntent))) {
      Box(modifier = GlanceModifier.size(8.dp).background(ColorProvider(DangerDot))) {}
      Spacer(modifier = GlanceModifier.width(7.dp))
      Text("SAFETY", style = TextStyle(color = ColorProvider(DangerText), fontWeight = FontWeight.Bold, fontSize = 11.sp))
    }
    Spacer(modifier = GlanceModifier.height(5.dp))
    Text("Emergency SOS", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 17.sp), maxLines = 1)
    Text(status, style = TextStyle(color = ColorProvider(Muted), fontWeight = FontWeight.Medium, fontSize = 12.sp), maxLines = 1)
    Spacer(modifier = GlanceModifier.defaultWeight())
    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.CenterVertically) {
      Box(
        modifier = GlanceModifier.defaultWeight().height(38.dp)
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_danger))
          .clickable(actionRunCallback<TriggerSosAction>()),
        contentAlignment = Alignment.Center
      ) {
        Text("Send SOS", style = TextStyle(color = ColorProvider(DangerText), fontWeight = FontWeight.Bold, fontSize = 12.5.sp), maxLines = 1)
      }
      Spacer(modifier = GlanceModifier.width(8.dp))
      Box(
        modifier = GlanceModifier.width(80.dp).height(38.dp)
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_secondary))
          .clickable(actionStartActivity(call112Intent)),
        contentAlignment = Alignment.Center
      ) {
        Text("Call 112", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 12.5.sp), maxLines = 1)
      }
    }
  }
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun LastMetWidgetContent(context: Context, label: String, sub: String, together: Boolean) {
  val meetupIntent = remember(context) { widgetIntent(context, "nearus://meetup") }
  Column(
    modifier = GlanceModifier.fillMaxSize().background(imageProvider = ImageProvider(R.drawable.nearus_widget_card)).padding(14.dp).clickable(actionStartActivity(meetupIntent)),
    verticalAlignment = Alignment.Vertical.CenterVertically,
    horizontalAlignment = Alignment.Horizontal.Start
  ) {
    Row(verticalAlignment = Alignment.Vertical.CenterVertically) {
      Image(
        provider = ImageProvider(R.drawable.nearus_widget_logo),
        contentDescription = "NearUs",
        contentScale = ContentScale.Fit,
        modifier = GlanceModifier.size(15.dp)
      )
      Spacer(modifier = GlanceModifier.width(6.dp))
      Text("LAST MET", style = TextStyle(color = ColorProvider(if (together) Teal else Muted), fontWeight = FontWeight.Bold, fontSize = 11.sp))
    }
    Spacer(modifier = GlanceModifier.height(8.dp))
    Text(label, style = TextStyle(color = ColorProvider(if (together) Teal else White), fontWeight = FontWeight.Bold, fontSize = 22.sp), maxLines = 1)
    Spacer(modifier = GlanceModifier.height(3.dp))
    Text(sub, style = TextStyle(color = ColorProvider(Muted), fontWeight = FontWeight.Medium, fontSize = 12.sp), maxLines = 1)
  }
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun QuickWidgetContent(context: Context, paired: Boolean) {
  val openIntent = remember(context) { widgetIntent(context, "nearus://") }
  val orbitIntent = remember(context) { widgetIntent(context, "nearus://orbit") }

  Column(
    modifier = GlanceModifier.fillMaxSize().background(imageProvider = ImageProvider(R.drawable.nearus_widget_card)).padding(10.dp),
    verticalAlignment = Alignment.Vertical.CenterVertically
  ) {
    Row(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
      Box(
        modifier = GlanceModifier.defaultWeight().fillMaxSize()
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_primary))
          .clickable(
            if (paired) actionRunCallback<SendHeartbeatAction>(actionParametersOf(HeartbeatTypeKey to "thinking_of_you"))
            else actionStartActivity(openIntent)
          ),
        contentAlignment = Alignment.Center
      ) {
        Text("Thinking", style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 13.sp), maxLines = 1)
      }
      Spacer(modifier = GlanceModifier.width(8.dp))
      Box(
        modifier = GlanceModifier.defaultWeight().fillMaxSize()
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_secondary))
          .clickable(
            if (paired) actionRunCallback<SendHeartbeatAction>(actionParametersOf(HeartbeatTypeKey to "missing_you"))
            else actionStartActivity(openIntent)
          ),
        contentAlignment = Alignment.Center
      ) {
        Text("Miss you", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 13.sp), maxLines = 1)
      }
    }
    Spacer(modifier = GlanceModifier.height(8.dp))
    Row(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
      Box(
        modifier = GlanceModifier.defaultWeight().fillMaxSize()
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_secondary))
          .clickable(actionStartActivity(orbitIntent)),
        contentAlignment = Alignment.Center
      ) {
        Text("Orbit", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = 13.sp), maxLines = 1)
      }
      Spacer(modifier = GlanceModifier.width(8.dp))
      Box(
        modifier = GlanceModifier.defaultWeight().fillMaxSize()
          .background(imageProvider = ImageProvider(R.drawable.nearus_widget_danger))
          .clickable(actionRunCallback<TriggerSosAction>()),
        contentAlignment = Alignment.Center
      ) {
        Text("SOS", style = TextStyle(color = ColorProvider(DangerText), fontWeight = FontWeight.Bold, fontSize = 13.sp), maxLines = 1)
      }
    }
  }
}

private fun widgetIntent(context: Context, url: String): Intent =
  (context.packageManager.getLaunchIntentForPackage(context.packageName)
    ?: Intent(Intent.ACTION_MAIN).setComponent(
      ComponentName(context.packageName, "${context.packageName}.MainActivity")
    ))
    .setAction(Intent.ACTION_VIEW)
    .setData(Uri.parse(url))
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
