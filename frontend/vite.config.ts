// vite.config.ts — Vite is the tool that runs the dev server and builds the app.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],           // teaches Vite how to compile React/JSX
  server: {
    port: 5173,                 // http://localhost:5173
    // Any request starting with /api is forwarded to the FastAPI container,
    // so the React code can call "/api/metrics/summary" and never worry
    // about ports or CORS in development.
    proxy: {
      "/api": {
        target: process.env.VITE_API_URL || "http://localhost:8000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),   // "/api/health" → "/health"
      },
    },
  },
});
