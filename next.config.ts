import type { NextConfig } from "next";

/**
 * Security headers applied to every route.
 *
 *   HSTS              - force HTTPS for 1 year
 *   X-Frame-Options   - block embedding (clickjacking)
 *   X-Content-Type    - block MIME sniffing
 *   Referrer-Policy   - send only origin to cross-site
 *   Permissions       - disable powerful APIs we don't use
 *   CSP               - basic policy. Loose enough for next/og + inline
 *                       styles. Tighten as the surface stabilizes.
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  // CSP is intentionally permissive for v0 — Next.js + Turbopack inject
  // inline scripts and our Solari/SVG components use inline styles. Move
  // to nonce-based CSP once we have a stable surface.
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: https: blob:",
      "connect-src 'self' https:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const config: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
