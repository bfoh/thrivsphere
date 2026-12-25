import { Dimensions, Platform } from "react-native";

const { width, height } = Dimensions.get("screen");

/** What to call the thing in their hands, in "this phone" and "your phone's settings". */
export const DEVICE = Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "phone") : Math.min(width, height) >= 600 ? "tablet" : "phone";
