import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: [
      "@pinecone-database/pinecone",
      "@langchain/core",
      "@langchain/pinecone",
      "@langchain/groq",
      "@langchain/textsplitters",
      "@langchain/community",
      "dotenv",
      "fflate",
    ],
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.resolve(__dirname, "./src"),
    };
    return config;
  },
};

export default nextConfig;
