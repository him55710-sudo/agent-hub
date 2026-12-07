/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/api/studio/download": ["./public/downloads/**"],
    "/api/studio/runner": ["./public/downloads/studio-runner.mjs"],
    "/api/studio/status": ["./public/downloads/**"],
  },
  // 대시보드는 서버에서 Notion/GitHub/Poke API를 대신 호출합니다.
  // 브라우저 번들에는 어떤 토큰도 들어가지 않습니다.
  logging: {
    fetches: {
      fullUrl: false,
    },
  },
};

export default nextConfig;
