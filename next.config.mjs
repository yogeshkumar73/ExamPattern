/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // Prevent server-only packages from being bundled for the client
  serverExternalPackages: [
    'mongoose',
    'mongodb',
    'pdf-parse',
    'tesseract.js',
    'langchain',
    '@langchain/core',
    '@langchain/openai',
    'socket.io',
    '@grpc/grpc-js',
    '@grpc/proto-loader',
  ],
}

export default nextConfig
