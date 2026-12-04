import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server for the Docker image (see Dockerfile).
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    // AVIF first (about 20–30 % smaller than WebP); generated once and cached by the server.
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 2678400,
    // Uploaded photos are served from /media/* (local). Photos uploaded while the
    // staging site ran on Vercel stay in Vercel Blob until they are re-uploaded.
    remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com", pathname: "/**" }],
  },
  experimental: {
    serverActions: {
      // Uploads go through Server Actions. On the VPS there is no 4.5 MB platform cap:
      // admin designs can reach 50 MB (each upload validator keeps its own limit, and
      // src/proxy.ts keeps everyone else at 16 MB).
      bodySizeLimit: "52mb",
    },
    // src/proxy.ts runs on every page, /admin included, and Next.js truncates proxied
    // request bodies above this size (10 MB by default): keep it at the Server Action limit.
    proxyClientMaxBodySize: "52mb",
  },
  // The dashboard is /admin; /admin/inicio was its address during stage 1.
  async redirects() {
    return [{ source: "/admin/inicio", destination: "/admin", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        // CSS Modules stay out: run through this loader they become global CSS with
        // unhashed class names and an empty class map.
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
