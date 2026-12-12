import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";

const base = process.env.SITE_BASE ?? "/";

export default defineConfig({
  site: process.env.SITE_URL ?? "https://mainspring.example",
  base,
  output: "static",
  build: { assets: "assets", inlineStylesheets: "auto" },
  // The dev toolbar overlays the app's own controls while reviewing screenshots; the site never ships it.
  devToolbar: { enabled: false },
  vite: { plugins: [tailwindcss()] },
});
