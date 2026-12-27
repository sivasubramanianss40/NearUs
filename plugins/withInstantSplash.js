const fs = require('fs');
const path = require('path');
const { withAndroidStyles, withDangerousMod, withMainActivity } = require('@expo/config-plugins');

const BG_COLOR = '#09100F';

const EMPTY_DRAWABLE_XML = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="@android:color/transparent" />
    <size android:width="1dp" android:height="1dp" />
</shape>
`;

const V31_STYLES_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="android:windowBackground">${BG_COLOR}</item>
        <item name="android:windowSplashScreenBackground">${BG_COLOR}</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/nearus_empty_splash</item>
        <item name="android:windowSplashScreenIconBackgroundColor">${BG_COLOR}</item>
        <item name="android:windowSplashScreenAnimationDuration">0</item>
    </style>
    <style name="Theme.App.SplashScreen" parent="AppTheme">
        <item name="android:windowBackground">${BG_COLOR}</item>
        <item name="android:windowSplashScreenBackground">${BG_COLOR}</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/nearus_empty_splash</item>
        <item name="android:windowSplashScreenIconBackgroundColor">${BG_COLOR}</item>
        <item name="android:windowSplashScreenAnimationDuration">0</item>
    </style>
</resources>
`;

const V31_ITEMS = [
  ['android:windowBackground', BG_COLOR],
  ['android:windowSplashScreenBackground', BG_COLOR],
  ['android:windowSplashScreenAnimatedIcon', '@drawable/nearus_empty_splash'],
  ['android:windowSplashScreenIconBackgroundColor', BG_COLOR],
  ['android:windowSplashScreenAnimationDuration', '0'],
];

function upsertStyleItems(xml, styleName, items) {
  const styleRegex = new RegExp(`(<style\\s+name="${styleName}"[^>]*>)([\\s\\S]*?)(<\\/style>)`);
  const match = xml.match(styleRegex);
  if (!match) {
    const parent = styleName === 'Theme.App.SplashScreen' ? 'AppTheme' : 'Theme.AppCompat.Light.NoActionBar';
    const block = [
      `    <style name="${styleName}" parent="${parent}">`,
      ...items.map(([k, v]) => `        <item name="${k}">${v}</item>`),
      `    </style>`,
    ].join('\n');
    return xml.replace('</resources>', `${block}\n</resources>`);
  }

  let body = match[2];
  for (const [k, v] of items) {
    const itemRegex = new RegExp(`<item\\s+name="${k}">[\\s\\S]*?<\\/item>`);
    const replacement = `<item name="${k}">${v}</item>`;
    if (itemRegex.test(body)) {
      body = body.replace(itemRegex, replacement);
    } else {
      body = `${body.replace(/\s*$/, '')}\n        ${replacement}\n    `;
    }
  }
  return xml.replace(styleRegex, `${match[1]}${body}${match[3]}`);
}

/**
 * Minimizes the mandatory Android 12+ OS launch screen to a solid #09100F frame
 * with no circle-cropped icon and a 0ms exit animation, so NearUs opens directly
 * into the app's own UI / preloader with no visible "double splash".
 */
const withInstantSplash = (config) => {
  // 1. Pre-Android 12 + fallback window background in values/styles.xml
  config = withAndroidStyles(config, (cfg) => {
    const styles = cfg.modResults.resources.style || [];
    let hasSplashStyle = false;
    let hasAppTheme = false;

    for (const style of styles) {
      if (style.$?.name === 'AppTheme' || style.$?.name === 'Theme.App.SplashScreen') {
        if (style.$?.name === 'AppTheme') hasAppTheme = true;
        if (style.$?.name === 'Theme.App.SplashScreen') hasSplashStyle = true;
        const items = Array.isArray(style.item) ? style.item : [];
        const filtered = items.filter((item) => item.$?.name !== 'android:windowBackground');
        filtered.push({ $: { name: 'android:windowBackground' }, _: BG_COLOR });
        style.item = filtered;
      }
    }

    if (!hasAppTheme) {
      styles.push({
        $: { name: 'AppTheme', parent: 'Theme.AppCompat.Light.NoActionBar' },
        item: [{ $: { name: 'android:windowBackground' }, _: BG_COLOR }],
      });
    }
    if (!hasSplashStyle) {
      styles.push({
        $: { name: 'Theme.App.SplashScreen', parent: 'AppTheme' },
        item: [{ $: { name: 'android:windowBackground' }, _: BG_COLOR }],
      });
    }

    cfg.modResults.resources.style = styles;
    return cfg;
  });

  // 2. Android 12+ (API 31+) transparent empty splash icon & 0ms exit duration
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const resDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res');
      const drawableDir = path.join(resDir, 'drawable');
      const v31Dir = path.join(resDir, 'values-v31');
      fs.mkdirSync(drawableDir, { recursive: true });
      fs.mkdirSync(v31Dir, { recursive: true });

      fs.writeFileSync(path.join(drawableDir, 'nearus_empty_splash.xml'), EMPTY_DRAWABLE_XML, 'utf8');

      const v31StylesPath = path.join(v31Dir, 'styles.xml');
      if (fs.existsSync(v31StylesPath)) {
        let existing = fs.readFileSync(v31StylesPath, 'utf8');
        existing = upsertStyleItems(existing, 'AppTheme', V31_ITEMS);
        existing = upsertStyleItems(existing, 'Theme.App.SplashScreen', V31_ITEMS);
        fs.writeFileSync(v31StylesPath, existing, 'utf8');
      } else {
        fs.writeFileSync(v31StylesPath, V31_STYLES_XML, 'utf8');
      }
      return cfg;
    },
  ]);

  // 3. Remove Android 12+ exit animation delay the instant Frame 1 is ready
  config = withMainActivity(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (contents.includes('setOnExitAnimationListener')) {
      return cfg;
    }
    const isKotlin = cfg.modResults.language === 'kt';
    if (isKotlin) {
      const snippet = [
        '    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {',
        '      try {',
        '        splashScreen.setOnExitAnimationListener { splashView -> splashView.remove() }',
        '      } catch (_: Throwable) {}',
        '    }',
      ].join('\n');
      if (/super\.onCreate\([^\)]*\)/.test(contents)) {
        contents = contents.replace(/(super\.onCreate\([^\)]*\))/, `$1\n${snippet}`);
      }
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  return config;
};

module.exports = withInstantSplash;
