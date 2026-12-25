/**
 * Who to call in a crisis. Kept in the app so that it works with no signal to
 * our server and nobody signed in. A test on the website's side checks these
 * against the website's own list.
 */
export type HelpLine = { name: string; number: string; dial: string; note: string; urgent?: boolean };

export const HELP_LINES: HelpLine[] = [
  { name: "Emergency services", number: "999", dial: "tel:999", note: "If you or someone else is in immediate danger.", urgent: true },
  { name: "Samaritans", number: "116 123", dial: "tel:116123", note: "Free, day or night, whatever you're going through.", urgent: true },
  { name: "Shout", number: "Text SHOUT to 85258", dial: "sms:85258", note: "Free, day or night, if you'd rather not talk out loud." },
  { name: "NHS 111, mental health option", number: "111", dial: "tel:111", note: "Urgent support in England when it isn't a 999 emergency." },
  { name: "Domestic abuse helpline", number: "0808 2000 247", dial: "tel:08082000247", note: "Free, day or night." },
  { name: "Men's Advice Line", number: "0808 8010 327", dial: "tel:08088010327", note: "For men experiencing domestic abuse." },
];

export const NOT_CRISIS = "ThriveSphere is not an emergency or crisis service, and our messages are not continuously monitored.";
export const ABROAD = "Outside the UK, please contact your local emergency or crisis services.";
/** Apple and Google both ask a wellbeing app to say this. The wording follows the Scope of Practice. */
export const NOT_CLINICAL = "ThriveSphere offers non-clinical wellbeing support, education and signposting. It does not diagnose or treat any condition. For medical advice, please speak to your GP or NHS 111.";
