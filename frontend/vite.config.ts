import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  // A subpath deployment (GitHub Pages project site) sets VITE_BASE=/repo/.
  base: process.env.VITE_BASE ?? "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@mainspring/shared": path.resolve(import.meta.dirname, "../packages/shared/src/index.ts"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "wallet", test: /node_modules\/(wagmi|viem|@wagmi|@tanstack|@noble|ox)\// },
            { name: "react", test: /node_modules\/(react|react-dom|react-router|scheduler)\// },
          ],
        },
      },
    },
  },
  server: { port: 5173, host: true },
});
