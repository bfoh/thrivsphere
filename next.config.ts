import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * The Clerk instance this build talks to.
 *
 * Derived from the publishable key rather than hardcoded, so the same config
 * works for the development instance (*.clerk.accounts.dev) and a production
 * one on a custom domain without anyone remembering to edit the CSP.
 */
function clerkHost(): string | null {
  const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!key) return null;
  try {
    const encoded = key.replace(/^pk_(test|live)_/, "");
    const host = Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

const clerk = clerkHost();
const clerkOrigins = [
  clerk ? `https://${clerk}` : null,
  // The development instance serves clerk-js from a subdomain of accounts.dev.
  "https://*.clerk.accounts.dev",
]
  .filter(Boolean)
  .join(" ");

/**
 * Where the meeting page may connect for sound and picture.
 *
 * LiveKit Cloud sends each person to the nearest of its own servers, so its
 * whole domain is needed. A server of our own is one address, from LIVEKIT_URL.
 */
const liveKitOrigins = (() => {
  const own = process.env.LIVEKIT_URL?.trim().match(/^(wss?):\/\/([a-z0-9.-]+(?::\d+)?)/i);
  const cloud = "https://*.livekit.cloud wss://*.livekit.cloud";
  return own ? `${cloud} ${own[1]}://${own[2]} ${own[1].toLowerCase() === "ws" ? "http" : "https"}://${own[2]}` : cloud;
})();

/**
 * Content Security Policy.
 *
 * Pragmatic for launch: the site styles almost entirely through inline `style`
 * attributes, and Next injects its own inline bootstrap scripts, so both need
 * 'unsafe-inline' until a nonce is introduced in `proxy.ts`. Everything else
 * is limited to same-origin plus the few hosts that must be reachable.
 *
 * Clerk is listed explicitly because authentication loads its script and calls
 * its API from its own origin; without these the sign-in form silently renders
 * as an empty space, which is exactly how this was first found.
 *
 * `frame-ancestors 'none'` prevents the site — and the client portal — being
 * framed by anyone.
 */
const contentSecurityPolicy = ({ meet }: { meet: boolean }) => [
  "default-src 'self'",
  // Background blur runs as WebAssembly, on the meeting page alone.
  `script-src 'self' 'unsafe-inline' ${clerkOrigins} https://challenges.cloudflare.com ${meet ? "'wasm-unsafe-eval'" : "https://www.googletagmanager.com"}${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://img.clerk.com ${clerkOrigins} https://www.googletagmanager.com`,
  "font-src 'self' data:",
  `connect-src 'self' ${clerkOrigins} ${meet ? liveKitOrigins : "https://www.google-analytics.com"}`,
  ...(meet ? ["media-src 'self' blob: data:"] : []),
  // Clerk runs part of its client in a blob-backed worker.
  "worker-src 'self' blob:",
  // Clerk's bot protection renders a Cloudflare Turnstile frame.
  `frame-src 'self' ${clerkOrigins} https://challenges.cloudflare.com`,
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = (o: { meet: boolean }) => [
  { key: "Content-Security-Policy", value: contentSecurityPolicy(o) },
  // HSTS is only meaningful over HTTPS; Vercel terminates TLS for us.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // A meeting's address stays here, even when someone follows a link from chat.
  { key: "Referrer-Policy", value: o.meet ? "no-referrer" : "strict-origin-when-cross-origin" },
  // `payment` stays closed because checkout is hosted off-site. The camera,
  // microphone and screen can be asked for by the meeting page and no other.
  {
    key: "Permissions-Policy",
    value: o.meet
      ? "camera=(self), microphone=(self), display-capture=(self), speaker-selection=(self), geolocation=(), payment=()"
      : "camera=(), microphone=(), display-capture=(), geolocation=(), payment=()",
  },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

/** Files the branded-graphics renderer reads from disk at run time. */
const GRAPHICS_FILES = ["./src/assets/fonts/*.ttf", "./public/images/logo/thrivesphere-logo.png"];

/**
 * The program a video's final sound mix is done with. It is run as a separate program and never
 * imported, so nothing would bring it along unless it is named here, for the scheduled job and
 * for the video's own page.
 */
const FFMPEG = ["./node_modules/ffmpeg-static/ffmpeg"];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/api/admin/marketing/render": GRAPHICS_FILES,
    "/opengraph-image": GRAPHICS_FILES,
    "/blog/\\[slug\\]/opengraph-image*": GRAPHICS_FILES,
    "/api/cron/ai-team": FFMPEG,
    "/admin/ai-team/videos/\\[id\\]": FFMPEG,
  },
  experimental: {
    // Next 16.3 keeps Turbopack's build cache in .next/cache, and Vercel
    // restores that folder before each build. A restored cache once served
    // the previous globals.css with the new code, so a deploy shipped
    // without its styles. Building from scratch costs seconds; a deploy
    // that silently drops CSS costs far more.
    turbopackFileSystemCacheForBuild: false,
  },
  async headers() {
    return [
      { source: "/((?!meet/).*)", headers: securityHeaders({ meet: false }) },
      { source: "/meet/:path*", headers: [...securityHeaders({ meet: true }), { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      // Large, and only ever change when the package does.
      { source: "/vision/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }] },
    ];
  },
};

export default nextConfig;
