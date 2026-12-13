import type { Metadata, Viewport } from "next";
import { ReleaseStatus } from "../components/release-status";
import "./globals.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://zerobytemode.com").replace(/\/$/, "");
const socialImage = {
  url: `${basePath}/og-image.png`,
  width: 1200,
  height: 630,
  alt: "ZeroByteMode: compress images on your device. Rust and C codecs in WebAssembly, 0 bytes uploaded.",
};
// `next dev` evaluates source maps with eval(); the static export needs only WebAssembly compilation.
const devEval = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "ZeroByteMode | Open-source local image compressor",
  description:
    "Batch-compress JPEG, PNG, WebP and AVIF locally in your browser with open WebAssembly codecs. No uploads, accounts, analytics or paid tier.",
  keywords: [
    "open source image compressor",
    "local image compression",
    "browser image optimizer",
    "compress jpeg",
    "optimize png",
    "webp compressor",
    "avif compressor",
    "batch image compression",
  ],
  alternates: { canonical: siteUrl },
  openGraph: {
    title: "ZeroByteMode | No uploads. No paywall.",
    description:
      "Open-source batch image compression that runs entirely in your browser.",
    url: siteUrl,
    siteName: "ZeroByteMode",
    locale: "en_GB",
    type: "website",
    images: [socialImage],
  },
  twitter: {
    card: "summary_large_image",
    title: "ZeroByteMode | Open-source local image compressor",
    description: "Compress full image batches locally. No accounts or paid tier.",
    images: [socialImage],
  },
  icons: {
    icon: [
      { url: `${basePath}/favicon.ico`, sizes: "16x16 32x32 48x48" },
      { url: `${basePath}/icon.svg`, type: "image/svg+xml" },
    ],
    apple: [{ url: `${basePath}/icons/icon-maskable-192.png`, sizes: "192x192" }],
  },
  manifest: `${basePath}/manifest.json`,
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ZeroByteMode",
  },
};

export const viewport: Viewport = {
  themeColor: "#e7e4dc",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "ZeroByteMode",
  url: siteUrl,
  description:
    "Open-source, local-only image compression using browser Web Workers and WebAssembly codecs.",
  applicationCategory: "MultimediaApplication",
  operatingSystem: "Any modern browser",
  isAccessibleForFree: true,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "GBP",
  },
  codeRepository: "https://github.com/wilfgrainger/zerobytemode",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <meta
          httpEquiv="Content-Security-Policy"
          content={`default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'none'; script-src 'self' 'unsafe-inline'${devEval} 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; worker-src 'self'; manifest-src 'self'`}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
      </head>
      <body>
        {children}
        <ReleaseStatus />
      </body>
    </html>
  );
}
