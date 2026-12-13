/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // the PDF maker for "Send to customer" (lib/pdf/html-to-pdf.ts): a headless Chromium, loaded as is at run time
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // its compressed Chromium (bin/*.br) is read from disk, not imported, so the file tracer misses it unless listed here
  outputFileTracingIncludes: {
    "/api/document-email": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
    // the CEO chat's Confirm can e-mail a quotation / sales order (owner, 2026-12-04)
    "/api/ai/ceo-chat/confirm": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
    // "Download PDF" under a CEO-chat answer (owner, 2026-12-04)
    "/api/ai/ceo-chat/pdf": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
    // "Download PDF" under an answer in the accountant's assistant (owner, 2026-12-13)
    "/api/ai/accountant-chat/pdf": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
    // the accountant's assistant e-mails documents and payment reminders with their PDFs (owner, 2026-12-13)
    "/api/ai/accountant-chat/confirm": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
    "/api/eta/invoice-email": [
      "./node_modules/@sparticuz/chromium/bin/**",
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
  },
}

export default nextConfig
