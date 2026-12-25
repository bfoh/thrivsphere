import Svg, { Path } from "react-native-svg";

/** One set of line icons, 24 by 24, all drawn with the same stroke. */
const PATHS = {
  home: ["M4 11.5 12 5l8 6.5", "M6 10v9h12v-9", "M10 19v-5h4v5"],
  calendar: ["M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z", "M4 11h16", "M8 4v4", "M16 4v4"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5"],
  phone: ["M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4Z"],
  hangUp: ["M3.5 14.5c5-5 12-5 17 0l-2 2.7-3.7-1.6v-2.4a9 9 0 0 0-5.6 0v2.4l-3.7 1.6-2-2.7Z"],
  mic: ["M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4Z", "M6.5 11.5a5.5 5.5 0 0 0 11 0", "M12 17v3"],
  micOff: ["M9.5 9.5v2a2.5 2.5 0 0 0 4 2", "M14.5 11V6.5a2.5 2.5 0 0 0-4.8-1", "M6.5 11.5a5.5 5.5 0 0 0 8.8 4.4", "M17.5 11.5c0 .9-.2 1.7-.6 2.5", "M12 17v3", "M4 4l16 16"],
  camera: ["M4.5 7h9a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 15.5v-7A1.5 1.5 0 0 1 4.5 7Z", "M15 10.8 21 8v8l-6-2.8"],
  cameraOff: ["M10 7h3.5A1.5 1.5 0 0 1 15 8.5v2.3L21 8v8l-3-1.4", "M15 15.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 15.5v-7A1.5 1.5 0 0 1 4.5 7H6", "M4 4l16 16"],
  flip: ["M4 12a8 8 0 0 1 13.7-5.6L20 8.5", "M20 4.5v4h-4", "M20 12a8 8 0 0 1-13.7 5.6L4 15.5", "M4 19.5v-4h4"],
  shield: ["M12 3.5 19 6v5.5c0 4.3-2.9 7.4-7 9-4.1-1.6-7-4.7-7-9V6l7-2.5Z", "M9 12l2.2 2.2L15.2 10"],
  lock: ["M6.5 11h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  life: ["M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z", "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M6 6l3.5 3.5", "M14.5 14.5 18 18", "M18 6l-3.5 3.5", "M9.5 14.5 6 18"],
  more: ["M4.5 7h15", "M4.5 12h15", "M4.5 17h15"],
  clock: ["M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z", "M12 7.5V12l3 2"],
  back: ["M14.5 5 7.5 12l7 7"],
  next: ["M9.5 5l7 7-7 7"],
  tick: ["M5.5 12.5l4.2 4.2L18.5 8"],
  out: ["M9 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3", "M13.5 5H19v5.5", "M19 5l-8 8"],
  file: ["M7 4h7l4 4v11a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z", "M14 4v4h4", "M9 13h6", "M9 16.5h6"],
  card: ["M4.5 6.5h15A1.5 1.5 0 0 1 21 8v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5V8a1.5 1.5 0 0 1 1.5-1.5Z", "M3 10.5h18", "M6.5 14.5H10"],
  send: ["M4.5 12 20 4.5 15.5 20l-3.2-6.3L4.5 12Z", "M12.3 13.7 20 4.5"],
  close: ["M6 6l12 12", "M18 6 6 18"],
  book: ["M12 7c-2-1.5-4.5-2-8-2v13c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V5c-3.5 0-6 .5-8 2Z", "M12 7v13"],
  heart: ["M12 19.5S4.5 15 4.5 9.5A4 4 0 0 1 12 7.5a4 4 0 0 1 7.5 2c0 5.5-7.5 10-7.5 10Z"],
  message: ["M20 15.5a2 2 0 0 1-2 2H9l-5 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9.5Z"],
  inbox: ["M4 13.5 6.5 5h11L20 13.5V19H4v-5.5Z", "M4 13.5h4.5l1 2.5h5l1-2.5H20"],
} as const;

export type IconName = keyof typeof PATHS;

/** Always decoration: the control it sits in says what it does. */
export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {PATHS[name].map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}
