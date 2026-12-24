import { defineConfig } from "vite";
import { lookbookApi } from "./server/vite-plugin.js";
import { responsivePhotos } from "./server/photo-variants.js";

export default defineConfig({
  appType: "spa",
  plugins: [responsivePhotos(), lookbookApi()],
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
