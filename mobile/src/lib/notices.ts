import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AndroidImportance, AndroidNotificationVisibility, IosAuthorizationStatus } from "expo-notifications";
import { router, useSegments } from "expo-router";
import * as SecureStore from "expo-secure-store";
import * as React from "react";
import { AppState, Linking, Platform } from "react-native";
import { useApi, type Api } from "./api";
import { STAND_IN } from "./config";
import { inCall } from "./in-call";
import { useMe } from "./me";
import { useSession } from "./session";

/**
 * Notifications on this phone. Off until someone turns them on here.
 *
 * What arrives is only ever "You have a new message" or "You have a session
 * soon", with a word for which. The website decides who is told.
 */
const CHANNEL = "notices";
const PATH = "/api/mobile/v1/phone";
/** On this phone only: that they were asked, and the address the website holds for it. */
const ASKED = "notices-asked";
const TOKEN = "notices-token";

Notifications.setNotificationHandler({
  // Nothing drops over a session that is under way.
  handleNotification: async () => ({ shouldShowBanner: !inCall(), shouldShowList: true, shouldPlaySound: !inCall(), shouldSetBadge: false }),
});

const allowed = (p: Notifications.NotificationPermissionsStatus) => p.granted || p.ios?.status === IosAuthorizationStatus.PROVISIONAL;

async function address(device?: Notifications.DevicePushToken): Promise<string> {
  if (__DEV__ && STAND_IN) return "ExponentPushToken[made-up-emulator]";
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId: Constants.expoConfig?.extra?.eas?.projectId, devicePushToken: device });
  return data;
}

/** One change at a time, or a slow "on" could land after someone's "off". */
let line: Promise<unknown> = Promise.resolve();
function inTurn<T>(go: () => Promise<T>): Promise<T> {
  const mine = line.then(go);
  line = mine.catch(() => {}).then(() => watching.forEach((look) => look()));
  return mine;
}
/** Every switch on show, so that they always agree. */
const watching = new Set<() => void>();

async function keep(api: Api, device?: Notifications.DevicePushToken) {
  const token = await address(device);
  await api.post(PATH, { token, on: true }, 8000);
  await SecureStore.setItemAsync(TOKEN, token);
}

export type Turned = "on" | "refused" | "failed";

/** Ask the phone, then tell the website. */
export const turnOn = (api: Api): Promise<Turned> => inTurn(async () => {
  try {
    await SecureStore.setItemAsync(ASKED, "yes");
    // Android asks nothing until there is a channel to ask about.
    if (Platform.OS === "android")
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "Messages and sessions",
        importance: AndroidImportance.HIGH,
        // Shown on a locked phone only as far as its owner allows.
        lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
      });
    let now = await Notifications.getPermissionsAsync();
    if (!allowed(now)) now = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    if (!allowed(now)) return "refused";
    await keep(api);
    return "on";
  } catch {
    return "failed";
  }
});

/** Off for this phone. Before signing out, while there is still a pass to say so with. */
export const turnOff = (api: Api): Promise<boolean> => inTurn(async () => {
  const token = await SecureStore.getItemAsync(TOKEN).catch(() => null);
  if (!token) return true;
  try {
    await api.post(PATH, { token, on: false }, 5000);
    await SecureStore.deleteItemAsync(TOKEN);
    return true;
  } catch {
    return false;
  }
});

/**
 * Nobody is signed in here now, whether they left or were signed out from
 * somewhere else. Whoever picks the phone up next gets nothing of theirs, and
 * is asked afresh. Usually the website has been told by now; if not, the phone
 * itself stops listening.
 */
const phoneLeft = () => inTurn(async () => {
  await Notifications.dismissAllNotificationsAsync().catch(() => {});
  if (!(await SecureStore.getItemAsync(TOKEN).catch(() => null))) return;
  await Notifications.unregisterForNotificationsAsync().catch(() => {});
  await SecureStore.deleteItemAsync(TOKEN).catch(() => {});
});

export type State = "asking" | "off" | "on" | "blocked";

async function lookNow(): Promise<{ state: State; offer: boolean }> {
  try {
    const [p, token, asked] = await Promise.all([Notifications.getPermissionsAsync(), SecureStore.getItemAsync(TOKEN), SecureStore.getItemAsync(ASKED)]);
    return { state: allowed(p) && token ? "on" : !allowed(p) && !p.canAskAgain ? "blocked" : "off", offer: !asked };
  } catch {
    return { state: "off", offer: false };
  }
}

/** Whether this phone is on, and whether to offer it on the first screen. */
export function useNotices() {
  const api = useApi();
  const [{ state, offer }, setSeen] = React.useState<{ state: State; offer: boolean }>({ state: "asking", offer: false });
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  React.useEffect(() => {
    let here = true;
    const look = () => void lookNow().then((seen) => here && setSeen(seen));
    look();
    // They may have just changed it in the phone's own settings.
    const sub = AppState.addEventListener("change", (s) => void (s === "active" && look()));
    watching.add(look);
    return () => {
      here = false;
      watching.delete(look);
      sub.remove();
    };
  }, []);

  const set = async (on: boolean) => {
    if (busy) return;
    if (on && state === "blocked") return void Linking.openSettings();
    setBusy(true);
    setFailed(null);
    const done = on ? await turnOn(api) : (await turnOff(api)) ? "off" : "failed";
    if (done === "failed") setFailed("We couldn't change that just now. Check your internet connection and try again.");
    setSeen(await lookNow());
    setBusy(false);
  };
  const notNow = () => {
    setSeen((s) => ({ ...s, offer: false }));
    void SecureStore.setItemAsync(ASKED, "yes").catch(() => {});
  };
  return { state, offer, busy, failed, set, notNow };
}

const kindOf = (n: Notifications.Notification) => n.request.content.data?.kind;

/** Call `go` when a new message arrives while the app is open. */
export function useOnMessage(go: () => void) {
  React.useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener((n) => void (kindOf(n) === "message" && go()));
    return () => sub.remove();
  }, [go]);
}

/** Keeps the website's address for this phone right, and opens the right screen after a tap. */
export function useNoticeTaps() {
  const { me } = useMe();
  const { ready, signedIn } = useSession();
  const api = useApi();
  const tapped = Notifications.useLastNotificationResponse();
  const side = me?.side;
  // Going anywhere before they are on their own side is undone by the move there.
  const at: string | undefined = useSegments()[0];
  const open = !!at && at !== "(out)" && at !== "register";

  React.useEffect(() => {
    if (ready && !signedIn) void phoneLeft();
  }, [ready, signedIn]);

  React.useEffect(() => {
    if (!side) return;
    let here = true;
    const again = async () => {
      if (!(await SecureStore.getItemAsync(TOKEN)) || !allowed(await Notifications.getPermissionsAsync()) || !here) return;
      await keep(api);
    };
    void inTurn(again).catch(() => {});
    // The phone can be given a new address at any time, and the old one stops
    // working. Asking for the address also calls this, so it passes on what it
    // was given rather than asking again, which would never end.
    const sub = Notifications.addPushTokenListener((device) => {
      const moved = async () => {
        const had = await SecureStore.getItemAsync(TOKEN);
        if (had && (await address(device)) !== had && here) await keep(api, device);
      };
      void inTurn(moved).catch(() => {});
    });
    return () => {
      here = false;
      sub.remove();
    };
  }, [api, side]);

  React.useEffect(() => {
    // Waits for the signed-in side to be known, then goes once.
    if (!tapped || !side || !open) return;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    if (tapped.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER || inCall()) return;
    if (kindOf(tapped.notification) === "message") router.navigate(side === "staff" ? "/inbox" : "/messages");
    else router.navigate(side === "staff" ? "/today" : "/home");
  }, [tapped, side, open]);
}
