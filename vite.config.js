import { defineConfig } from "vite";
import { lookbookApi } from "./server/vite-plugin.js";

export default defineConfig({
  appType: "spa",
  plugins: [lookbookApi()],
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
