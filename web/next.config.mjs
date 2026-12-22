/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Console Tabs stay JS. Strict TS is `npm run typecheck` (cms + preview/revalidate routes only).
  typescript: {
    ignoreBuildErrors: true,
  },
};
export default nextConfig;
