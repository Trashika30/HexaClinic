/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    outputFileTracingIncludes: {
      "/api/**": ["./data/**/*", "./ml/saved_models/**/*"],
    },
  },
};

export default nextConfig;
