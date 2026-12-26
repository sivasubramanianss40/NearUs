package expo.modules.nearuswidget

import android.content.Context
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ExperimentalGlanceApi
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.action.clickable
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
import androidx.compose.ui.graphics.Color

private val Ink = Color(0xFF101817)
private val Teal = Color(0xFF2DD4BF)
private val Lime = Color(0xFFD8F36A)
private val Muted = Color(0xFFA8B8B3)
private val White = Color(0xFFF8FAF9)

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
      WidgetContent(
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
  }
}

class NearUsWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = NearUsGlanceWidget()
}

@Composable
@OptIn(ExperimentalGlanceApi::class)
private fun WidgetContent(context: Context, partnerName: String, lastTouch: String, paired: Boolean, showDetails: Boolean) {
  val size = LocalSize.current
  val compact = size.width < 230.dp
  val openIntent = remember(context) { widgetIntent(context, "nearus://") }
  val thinkingIntent = remember(context) { widgetIntent(context, "nearus://widget-heartbeat?type=thinking_of_you") }
  val hugIntent = remember(context) { widgetIntent(context, "nearus://widget-heartbeat?type=hug") }

  Column(
    modifier = GlanceModifier.fillMaxSize().background(ColorProvider(Ink)).padding(10.dp),
    verticalAlignment = Alignment.Vertical.CenterVertically,
    horizontalAlignment = Alignment.Horizontal.Start
  ) {
    Row(verticalAlignment = Alignment.Vertical.CenterVertically, modifier = GlanceModifier.fillMaxWidth().clickable(actionStartActivity(openIntent))) {
      Box(modifier = GlanceModifier.size(10.dp).background(ColorProvider(if (paired) Teal else Muted)), contentAlignment = Alignment.Center) {}
      Spacer(modifier = GlanceModifier.width(8.dp))
      Text("NEARUS", style = TextStyle(color = ColorProvider(Teal), fontWeight = FontWeight.Bold, fontSize = 12.sp))
      Spacer(modifier = GlanceModifier.defaultWeight())
      Text("♡", style = TextStyle(color = ColorProvider(Lime), fontWeight = FontWeight.Bold, fontSize = 18.sp))
    }

    Spacer(modifier = GlanceModifier.height(if (compact) 4.dp else 8.dp))
    Text(
      if (paired) partnerName else "Pair when you’re ready",
      style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Bold, fontSize = if (compact) 15.sp else 18.sp),
      maxLines = 1
    )
    if (!compact) {
      Spacer(modifier = GlanceModifier.height(2.dp))
      Text(lastTouch, style = TextStyle(color = ColorProvider(Muted), fontSize = 12.sp), maxLines = 1)
      Spacer(modifier = GlanceModifier.defaultWeight())
    } else {
      Spacer(modifier = GlanceModifier.height(5.dp))
    }

    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.CenterVertically) {
      Box(
        modifier = GlanceModifier.defaultWeight().height(if (compact) 34.dp else 38.dp).background(imageProvider = ImageProvider(R.drawable.nearus_widget_primary)).clickable(actionStartActivity(if (paired) thinkingIntent else openIntent)),
        contentAlignment = Alignment.Center
      ) {
        Text(if (paired) "Thinking of you" else "Open NearUs to pair", style = TextStyle(color = ColorProvider(Ink), fontWeight = FontWeight.Bold, fontSize = 12.sp), maxLines = 1)
      }
      if (!compact && paired) {
        Spacer(modifier = GlanceModifier.width(8.dp))
        Box(
          modifier = GlanceModifier.defaultWeight().height(38.dp).background(imageProvider = ImageProvider(R.drawable.nearus_widget_secondary)).clickable(actionStartActivity(hugIntent)),
          contentAlignment = Alignment.Center
        ) {
          Text("Send a hug", style = TextStyle(color = ColorProvider(White), fontWeight = FontWeight.Medium, fontSize = 12.sp), maxLines = 1)
        }
      }
    }
    if (!compact) {
      Spacer(modifier = GlanceModifier.height(5.dp))
      Box(
        modifier = GlanceModifier.fillMaxWidth().height(20.dp).clickable(actionStartActivity(openIntent)),
        contentAlignment = Alignment.Center
      ) {
        Text(if (showDetails) "Open NearUs" else "Private preview · tap to open", style = TextStyle(color = ColorProvider(Muted), fontSize = 10.sp), maxLines = 1)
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
