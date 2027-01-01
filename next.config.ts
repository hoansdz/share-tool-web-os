import type { NextConfig } from "next";
import withPWAInit from "@ducanh2912/next-pwa";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // This route reads app sources from disk, so they must travel with its server bundle.
  outputFileTracingIncludes: { "/apps/*/source": ["public/apps/**/*.{atl,js}", "public/apps/*/manifest.json", "public/apps/*/schedule/*.manifest.json"] },
  experimental: {
    // Next cuts longer bodies short without an error. A 20 MB OsCloud file is
    // about 27 MB as base64, and escaped JSON text can be larger still.
    proxyClientMaxBodySize: "48mb",
  },
};

/**
 * next-pwa injects a webpack config. Next 16 defaults to Turbopack, so the
 * plugin is only attached for the production `next build --webpack` run;
 * `next dev` stays on Turbopack with zero custom webpack config.
 */
let config: NextConfig = nextConfig;

if (process.env.NODE_ENV === "production") {
  const withPWA = withPWAInit({
    dest: "public",
    disable: false,
    register: true,
    cacheOnFrontEndNav: true,
    reloadOnOnline: true,
    publicExcludes: ["!noprecache/**/*", "!apps/**/*"],
    extendDefaultRuntimeCaching: true,
    workboxOptions: {
      importScripts: ["/push-sw.js"],
      runtimeCaching: [
        {
          urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/api/"),
          handler: "NetworkOnly",
        },
        {
          urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/apps/"),
          handler: "NetworkFirst",
          options: { cacheName: "webos-app-packages" },
        },
      ],
      skipWaiting: true,
      disableDevLogs: true,
      // Covers both 0.0.39 base64 chunk (~6.4MB) and 0.0.40+ standalone autolang.wasm (~7.9MB).
      maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
      // Repo documentation lives next to the assets it describes; never ship
      // markdown in the offline cache.
      exclude: [/\.md$/, /\.map$/, /^manifest.*\.js$/],
    },
  });
  config = withPWA(nextConfig);
}

export default config;
