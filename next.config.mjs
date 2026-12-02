import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.js");

/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Don't let `next dev` rewrite AGENTS.md; project rules live in CLAUDE.md.
  agentRules: false,
  // Lets phones and other computers on the home network open `next dev`.
  allowedDevOrigins: ["192.168.*.*"],
};

export default withNextIntl(nextConfig);
