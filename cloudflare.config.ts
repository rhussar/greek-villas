import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./cloudflare/worker.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "greek-villas",
    compatibilityDate: "2026-12-24",
    entrypoint,
    compatibilityFlags: ["global_fetch_strictly_public"],
    exports: { Lookbook: exports.durableObject({ storage: "sqlite" }) },
    assets: {
      notFoundHandling: "none",
      runWorkerFirst: true,
    },
    env: {
      ASSETS: bindings.assets(),
      LOOKBOOK: bindings.durableObject({ worker: "greek-villas", exportName: "Lookbook" }),
      IMAGES: bindings.images(),
      EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["access@greek-villas.ronanhussar.com"] }),
      GREEK_VILLAS_ACCESS_EMAIL: bindings.secret(),
      GREEK_VILLAS_OWNER_TOKEN: bindings.secret(),
      GREEK_VILLAS_RONAN_BOT_TOKEN: bindings.secret(),
      GREEK_VILLAS_DAD_BOT_TOKEN: bindings.secret(),
      ...(process.env.GREEK_VILLAS_IMPORT_ENABLED === "1" ? { GREEK_VILLAS_MIGRATION_TOKEN: bindings.secret() } : {}),
    },
  },
});
