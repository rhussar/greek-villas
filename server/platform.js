import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export { getIdentity } from "../cursor/identity.js";

export const ownerSignIn = "/__cursor/sign-in";
export const integrationAuth = "x-cursor-app-token: <GREEK_VILLAS_APP_KEY> on every automated request; X-Ingest-Token: <GREEK_VILLAS_INGEST_TOKEN> on every private read and write (the original INGEST_API_TOKEN also works)";
export const integrationNote = "Grok bots send the Vault secret GREEK_VILLAS_APP_KEY in x-cursor-app-token on every request. Send GREEK_VILLAS_INGEST_TOKEN in X-Ingest-Token for all private reads and writes. Store both securely.";

export function ingestTokens() {
  return [process.env.INGEST_API_TOKEN, process.env.GREEK_VILLAS_INGEST_TOKEN];
}

export async function readBotAvatar(filename) {
  // The Node deployment tracer follows the cwd-relative asset path.
  const paths = [
    join(process.cwd(), "server/assets", filename),
    fileURLToPath(new URL(`./assets/${filename}`, import.meta.url)),
  ];
  let lastError;
  for (const path of paths) {
    try {
      return await readFile(path);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
