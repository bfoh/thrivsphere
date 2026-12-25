import { router } from "expo-router";
import { dismissBrowser, openBrowserAsync } from "expo-web-browser";
import { AppState, Linking, Platform } from "react-native";

const LINK = "thrivesphere://payment";
/** Long enough for the link that closes the browser to be seen first. */
const SETTLE_MS = 800;

/**
 * Opens Stripe's own payment page. The app never sees a card.
 *
 * Stripe comes back to thrivsphere.org/app/paid, which opens LINK, which the
 * app shows as its payment screen. That happens even if the phone closed the
 * app meanwhile. Someone who shuts the browser instead sees the same screen,
 * which then can't say whether they paid.
 */
export async function pay(url: string, booking: boolean) {
  let returned = false;
  const link = Linking.addEventListener("url", (e) => {
    if (!e.url.startsWith(LINK)) return;
    returned = true;
    if (Platform.OS === "ios") void dismissBrowser();
  });
  try {
    if (Platform.OS === "ios") await openBrowserAsync(url);
    else {
      // Android says "opened" straight away. They are back when the app is in front again.
      const back = new Promise<void>((done) => {
        let left = false;
        const sub = AppState.addEventListener("change", (s) => {
          if (s !== "active") left = true;
          else if (left) {
            sub.remove();
            done();
          }
        });
      });
      await openBrowserAsync(url);
      await back;
    }
    await new Promise((r) => setTimeout(r, SETTLE_MS));
  } finally {
    link.remove();
  }
  if (!returned) router.push({ pathname: "/payment", params: { result: "closed", ...(booking ? { booking: "1" } : {}) } });
}
