import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { lookbookApi } from "./server/vite-plugin.js";
import { responsivePhotos } from "./server/photo-variants.js";

const cloudflareBuild = process.env.GREEK_VILLAS_CLOUDFLARE === "1";

export default defineConfig({
  appType: "spa",
  plugins: [responsivePhotos(), cloudflareBuild ? cloudflare() : lookbookApi()],
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
