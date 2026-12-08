import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.js");

/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Don't let `next dev` rewrite AGENTS.md; project rules live in CLAUDE.md.
  agentRules: false,
  // Lets phones and other computers on the home network open `next dev`,
  // and the public APP_URL host when it points at this machine (a tunnel).
  allowedDevOrigins: [
    "192.168.*.*",
    ...(process.env.APP_URL ? [new URL(process.env.APP_URL).hostname] : []),
  ],
  async redirects() {
    return [
      // The WordPress connection page moved under "Połączenia" (D81).
      {
        source: "/app/sites/:id/connection",
        destination: "/app/sites/:id/connections/wordpress",
        permanent: false,
      },
    ];
  },
  experimental: {
    // The editor's photo upload (10 MB, image-change.js) plus form overhead.
    serverActions: { bodySizeLimit: "11mb" },
  },
};

export default withNextIntl(nextConfig);
