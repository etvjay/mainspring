import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";

const base = process.env.SITE_BASE ?? "/";

export default defineConfig({
  site: process.env.SITE_URL ?? "https://mainspring.example",
  base,
  output: "static",
  build: { assets: "assets", inlineStylesheets: "auto" },
  vite: { plugins: [tailwindcss()] },
});
