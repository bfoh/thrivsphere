import { requireOptionalNativeModule } from "expo";
import { AppRegistry, AppState } from "react-native";

/**
 * Android's notice that a session is in progress (modules/call-notice), without
 * which it silences the microphone, and the call drops, once the app is out of
 * sight. An iPhone needs nothing here: it has its own sign for this.
 */
const native = requireOptionalNativeModule<{ start: () => boolean; stop: () => void }>("CallNotice");

let calls = 0;
let finish: (() => void) | null = null;

// While this is unfinished React Native keeps its clocks running out of sight.
if (native)
  AppRegistry.registerHeadlessTask("CallNotice", () => () =>
    new Promise<void>((done) => {
      if (calls === 0) return done();
      finish?.();
      finish = done;
    })
  );

/** Begin only once the microphone is allowed. Gives back how to end it, which is safe to call twice. */
export function showNotice() {
  if (!native) return () => {};
  let mine = true;
  calls++;
  native.start();
  // Android refuses it to an app already out of sight. Asking again is harmless when it is there.
  const back = AppState.addEventListener("change", (s) => void (s === "active" && native.start()));
  return () => {
    if (!mine) return;
    mine = false;
    back.remove();
    if (--calls > 0) return;
    finish?.();
    finish = null;
    native.stop();
  };
}
