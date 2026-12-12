import type { Metadata, Viewport } from "next";
import { Montserrat } from "next/font/google";
import "./globals.css";
import "./intro.css";
import { ClerkProvider } from "@clerk/nextjs";
import { CookieBanner } from "@/components/CookieBanner";
import { Analytics } from "@/components/Analytics";
import { CursorFX } from "@/components/CursorFX";
import { NotInMeetings } from "@/components/NotInMeetings";
import { brand } from "@/data/site";
import { IntroCurtain, INTRO_HEAD_SCRIPT } from "@/components/IntroCurtain";
import { corePages, SITE_URL, TITLE_SUFFIX } from "@/lib/seo";

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
  style: ["normal", "italic"],
  variable: "--font-montserrat",
  display: "swap",
});

/**
 * Clerk copy overrides.
 *
 * Clerk's components interpolate the application name from its dashboard, which
 * defaults to an auto-generated slug ("clerk-indigo-grass"). Setting the titles
 * here keeps the wording correct and in version control rather than depending
 * on a dashboard field. Note this does not affect Clerk's own emails — those
 * follow the application name set in the Clerk dashboard.
 */
const clerkLocalization = {
  signIn: {
    start: {
      title: "Sign in",
      subtitle: "Welcome back. Sign in to reach your sessions and messages.",
    },
  },
  signUp: {
    start: {
      title: "Create your account",
      subtitle: "A few details to get started.",
    },
  },
};

/*
 * The defaults, for any page that sets none of its own: the homepage's title
 * and description. Public pages set all of theirs through `pageMetadata` in
 * src/lib/seo.ts.
 */
const { title: fullTitle, description } = corePages["/"];

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: fullTitle,
    template: `%s${TITLE_SUFFIX}`,
  },
  description,
  applicationName: brand.name,
  /*
   * No canonical or og:url here: whatever the layout sets, every page without
   * its own inherits. Each page names itself instead (see src/lib/seo.ts).
   */
  openGraph: {
    type: "website",
    siteName: brand.name,
    locale: "en_GB",
    title: fullTitle,
    description,
  },
  twitter: { card: "summary_large_image", title: brand.name, description },
  /*
   * Search Console and Bing Webmaster Tools ownership checks, from environment
   * variables set in Vercel, if verification is done by tag rather than DNS.
   */
  verification: {
    ...(process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : {}),
    ...(process.env.BING_SITE_VERIFICATION ? { other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION } } : {}),
  },
  // No robots tag here: pages are indexable by default, and one set here would
  // contradict the noindex Next adds to the 404 page.
  // favicon/apple-icon auto-detected from app/icon.png, app/apple-icon.png, app/favicon.ico (the ThriveSphere logo)
};

/** The browser's address bar colour on phones: the brand navy. */
export const viewport: Viewport = { themeColor: "#1f3a5f" };

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the intro's head script sets data-intro on <html>
    // before React hydrates.
    <html lang="en-GB" className="h-full" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: INTRO_HEAD_SCRIPT }} />
      </head>
      <body className={montserrat.variable}>
        <IntroCurtain />
        {/* Inside <body> rather than wrapping <html>, which is what Next 16
            cache components require.

            Telemetry is off: this application handles health-adjacent personal
            data, and there is no reason for usage events to leave it for a
            third-party analytics endpoint. */}
        <ClerkProvider
          telemetry={false}
          localization={clerkLocalization}
          appearance={{
            variables: { colorPrimary: "#3d8a8a", borderRadius: "0.625rem" },
            /*
             * The logo uploaded in the Clerk Dashboard is for Clerk's own emails.
             * Our sign-in and sign-up pages already show the logo above the box,
             * so it is not repeated inside it.
             */
            options: { logoPlacement: "none" },
            /*
             * Social sign-in is hidden until it is actually configured.
             *
             * The production instance was cloned from development, which had
             * Google enabled on Clerk's shared credentials. Those do not work
             * in production: clicking the button sends the person to a Google
             * error page reading "Missing required parameter: client_id",
             * with no way back. A broken button on a sign-in page is worse
             * than no button.
             *
             * This hides it in our own UI regardless of the dashboard, so the
             * two cannot drift. Set NEXT_PUBLIC_ENABLE_SOCIAL_SIGNIN=true once
             * real Google credentials are in place.
             */
            elements:
              process.env.NEXT_PUBLIC_ENABLE_SOCIAL_SIGNIN === "true"
                ? undefined
                : { socialButtons: { display: "none" }, dividerRow: { display: "none" } },
          }}
        >
          {children}
          <NotInMeetings>
            <CursorFX />
            <CookieBanner />
            <Analytics />
          </NotInMeetings>
        </ClerkProvider>
      </body>
    </html>
  );
}
