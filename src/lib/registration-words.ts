/** The words of registration, the same on the website and in the phone app. */

export const REGISTRATION_STEPS = [
  { key: "age", label: "About you", title: "First, a little about you", about: "ThriveSphere supports adults aged 18 and over. This takes a minute." },
  {
    key: "intake",
    label: "Your details",
    title: "A few details",
    about:
      "How to reach you, and anything that helps us support you. It's all optional: your practitioner talks through your needs with you in your consultation.",
  },
  { key: "consent", label: "Consent", title: "Before we begin", about: "So you know exactly what you're agreeing to, and what we can and cannot offer." },
] as const;

export const SUPPORT_AREAS = [
  "Relationship or marital difficulties",
  "Emotional distress",
  "Stress and anxiety",
  "Low mood",
  "Domestic abuse or an unhealthy relationship",
  "A life change",
  "Confidence and resilience",
  "I'm not sure yet",
];

export const CONSENT_ITEMS = [
  {
    name: "terms",
    title: "Terms & Conditions",
    href: "/terms",
    text: "I have read and accept the Terms & Conditions and Client Agreement.",
  },
  {
    name: "privacy",
    title: "Privacy",
    href: "/privacy",
    text: "I have read the Privacy Policy and agree to ThriveSphere handling my information as described (UK GDPR).",
  },
  {
    name: "confidentiality_limits",
    title: "Confidentiality and its limits",
    href: "/confidentiality",
    text: "I understand what I share is confidential, and that if there is a serious risk of harm to me or someone else, ThriveSphere may need to share information to keep people safe.",
  },
  {
    name: "consent_to_support",
    title: "Client Consent Policy",
    href: "/consent",
    // The participation acknowledgement, word for word (IT handover §15.1).
    text: "I have read and understood the ThriveSphere Wellbeing service information and Client Consent Policy. I understand that sessions are interactive, educational and non-clinical, and I agree to participate.",
  },
];

/** For someone the 18+ gate refused: somewhere useful to go next, not a closed door. */
export const UNDER_18: {
  title: string;
  words: string[];
  options: { name: string; phone?: string; url?: string; detail: string; urgent?: boolean }[];
} = {
  title: "We can't support you here — but you're not stuck",
  words: [
    "ThriveSphere works with adults aged 18 and over, so we're not able to offer you sessions right now. That isn't a judgement about you, and it doesn't mean what you're going through doesn't matter.",
    "These services are for people your age and they're good. Please reach out to one of them.",
  ],
  options: [
    { name: "Childline", phone: "0800 1111", url: "https://www.childline.org.uk", detail: "Free, confidential, 24/7 for anyone under 19. You can call or chat online." },
    { name: "YoungMinds Textline", phone: "Text YM to 85258", url: "https://www.youngminds.org.uk", detail: "Free 24/7 text support if you'd rather not speak out loud." },
    { name: "The Mix", phone: "0808 808 4994", url: "https://www.themix.org.uk", detail: "Support for under-25s on anything — relationships, money, mental health." },
    { name: "Your GP", detail: "Your GP can refer you to NHS mental health support for young people (CAMHS)." },
    { name: "Emergency services", phone: "999", detail: "If you or someone else is in immediate danger, or life is at risk, call 999 now.", urgent: true },
  ],
};
