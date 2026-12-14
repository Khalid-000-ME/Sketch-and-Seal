import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@sns/shared"],
  reactStrictMode: true,
  devIndicators: false, // hide the dev-mode "N" badge (it showed up in demo recordings)
  webpack(config, { isServer }) {
    if (!isServer) {
      // @fhevm/mock-utils imports the node build of relayer-sdk; the web build exposes the same helpers.
      config.resolve.alias["@zama-fhe/relayer-sdk/node"] = require.resolve("@zama-fhe/relayer-sdk/web");
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, path: false, crypto: false };
    }
    config.experiments = { ...config.experiments, asyncWebAssembly: true };
    return config;
  },
};
