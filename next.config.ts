import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath,
  images: {
    loader: "custom",
    loaderFile: "./src/lib/image-loader.ts",
  },
  webpack: (config, { dev }) => {
    // Disable persistent cache in production to avoid RealContentHashPlugin errors.
    if (!dev) {
      config.cache = false;
    }

    // Serve the engine's .wasm files as standalone assets fetched by the wasm-bindgen glue.
    config.module.rules.push({
      test: /\.wasm$/,
      type: "asset/resource",
    });
    return config;
  },
};

export default nextConfig;
