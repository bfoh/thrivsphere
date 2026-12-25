"use client";

import * as React from "react";

/** Goes back by itself where the phone allows it, with a button where it doesn't. */
export function BackToApp({ href }: { href: string }) {
  React.useEffect(() => window.location.assign(href), [href]);
  return (
    <a href={href} className="pill pill-gold" style={{ padding: "14px 28px", fontSize: 15.5 }}>
      Back to the app
    </a>
  );
}
