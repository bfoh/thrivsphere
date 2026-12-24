import type { Finding } from "../research";

/** Made-up material for the content tools' tests. */

export const NHS = "https://www.nhs.uk/mental-health/self-help/tips-and-support/how-to-fall-asleep-faster-and-sleep-better/";
export const MIND = "https://www.mind.org.uk/information-support/types-of-mental-health-problems/sleep-problems/";

export const finding = (url: string, o: Partial<Finding> = {}): Finding => ({
  statement: "A regular bedtime helps most adults sleep better.",
  quote: "Go to bed and get up at the same time every day.",
  url,
  pageTitle: "Sleep better",
  publisher: "NHS",
  ...o,
});

const PARAGRAPH = "Sleep and stress affect each other. A short, steady routine before bed gives the mind a clear signal that the day is ending, and small changes are easier to keep than big ones. ";

/** A blog draft as the model would send it: long enough for review, with one source. */
export const draft = (o: Record<string, unknown> = {}) => ({
  title: "Sleep and stress: small steps that help",
  category: "Self-care",
  excerpt: "How a steady routine can make sleep easier when life feels busy.",
  body: `${PARAGRAPH.repeat(6)}\n\nRead more in [the NHS guide to sleeping better](${NHS}).`,
  sources: [{ title: "How to fall asleep faster and sleep better", publisher: "NHS", url: NHS }],
  ...o,
});
