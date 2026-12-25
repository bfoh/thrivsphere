const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

/**
 * The call library brings a service for sharing the phone's screen. The app
 * never does that, and Google Play would ask us to explain it, so it goes.
 */
module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    AndroidConfig.Manifest.ensureToolsAvailable(c.modResults);
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    const name = "io.livekit.reactnative.webrtc.MediaProjectionService";
    app.service = (app.service ?? []).filter((s) => s.$["android:name"] !== name);
    app.service.push({ $: { "android:name": name, "tools:node": "remove" } });
    return c;
  });
