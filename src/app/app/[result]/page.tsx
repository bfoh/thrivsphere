import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackToApp } from "./BackToApp";

export const metadata: Metadata = { title: "Back to the app", robots: { index: false, follow: false } };

const RESULTS = {
  paid: { title: "Thank you", words: "Stripe has taken you back to ThriveSphere. Return to the app to see your account." },
  cancelled: { title: "Payment cancelled", words: "Nothing has been charged. Return to the app to carry on." },
};

/**
 * Where Stripe sends someone who paid from the phone app. The browser the app
 * opens isn't signed in to the website, so this page shows nothing about them
 * and only sends them back. Like /portal/payment/success, it settles nothing:
 * the payment is confirmed by Stripe's own message to our server.
 */
export default async function BackFromStripe({ params, searchParams }: { params: Promise<{ result: string }>; searchParams: Promise<{ booking?: string }> }) {
  const { result } = await params;
  if (!Object.hasOwn(RESULTS, result)) notFound();
  const { title, words } = RESULTS[result as keyof typeof RESULTS];
  const booking = (await searchParams).booking === "1";
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "110px 24px 80px", textAlign: "center" }}>
      <h1 style={{ margin: "0 0 10px", fontSize: 26, fontWeight: 800, color: "var(--navy)" }}>{title}</h1>
      <p style={{ margin: "0 0 22px", fontSize: 16, lineHeight: 1.6, color: "var(--ink)" }}>{words}</p>
      <BackToApp href={`thrivesphere://payment?result=${result}${booking ? "&booking=1" : ""}`} />
    </main>
  );
}
