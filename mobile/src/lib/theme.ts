/** The website's colours (src/lib/brand-tokens.ts); a test there checks that they agree. */
export const brand = {
  teal: "#4fa8a8",
  tealDeep: "#3d8a8a",
  sage: "#a8c3a0",
  sageSoft: "#c7dac1",
  gold: "#d4af37",
  goldLight: "#e0c25a",
  warmWhite: "#faf9f6",
  navy: "#1f3a5f",
  navySoft: "#38537a",
  blush: "#e8c8d3",
  ink: "#2b3a4d",
  white: "#ffffff",
} as const;

/** Shades only the app needs, dark or pale enough to read small text by. */
export const colour = {
  ...brand,
  /** Links on white: the website's teals are too pale for small text. */
  link: "#27706f",
  line: "rgba(31,58,95,0.12)",
  /** Round a box to type in: 3 to 1 against white. */
  edge: "rgba(31,58,95,0.6)",
  /** Words in an empty box, 4.5 to 1. */
  faint: "#5f6f85",
  /** The thinnest gold that can still be made out on white. */
  star: "#9a7b1c",
  tealWash: "#e6f1ef",
  goldWash: "#f8f0d6",
  danger: "#a3282d",
  dangerWash: "#fbecec",
  night: "#0f1d30",
} as const;

export const font = {
  body: "Montserrat_500Medium",
  strong: "Montserrat_700Bold",
  title: "Montserrat_800ExtraBold",
} as const;

export const space = { page: 20, gap: 14 } as const;
export const round = { card: 18, field: 12 } as const;
