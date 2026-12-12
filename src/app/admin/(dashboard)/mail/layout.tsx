import * as React from "react";
import "./mail.css";

/** Only brings in the mail styles. Each page still checks who may open it. */
export default function MailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
