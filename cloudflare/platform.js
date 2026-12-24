import { env } from "cloudflare:workers";
import { timingSafeEqual } from "node:crypto";
import dad from "../server/assets/dad.png?inline";
import ronan from "../server/assets/ronan.png?inline";

export const ownerSignIn = "/owner";
export const integrationAuth = "X-Ingest-Token: <GREEK_VILLAS_CLOUDFLARE_TOKEN> on every private API read and write.";
export const integrationNote = "Use the credential issued for this Grok bot from its Vault as GREEK_VILLAS_CLOUDFLARE_TOKEN. Send it in X-Ingest-Token and use a descriptive User-Agent on every automated request. Keep the credential private.";

export function ingestTokens() {
  return [env.GREEK_VILLAS_RONAN_BOT_TOKEN, env.GREEK_VILLAS_DAD_BOT_TOKEN];
}

export function validSecret(value, expected) {
  if (typeof value !== "string" || typeof expected !== "string" || !expected.length) return false;
  const actual = Buffer.from(value);
  const secret = Buffer.from(expected);
  return actual.length === secret.length && timingSafeEqual(actual, secret);
}

export function getIdentity(request) {
  if (validSecret(request.headers.get("x-greek-villas-owner-key"), env.GREEK_VILLAS_OWNER_TOKEN)) {
    return { verified: true, kind: "person", sub: "family:owner", name: "Ronan", admin: true };
  }
  const token = request.headers.get("x-ingest-token") ?? request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const bots = [
    [env.GREEK_VILLAS_RONAN_BOT_TOKEN, "scout:ronan", "Greece House Scout"],
    [env.GREEK_VILLAS_DAD_BOT_TOKEN, "scout:dad", "Greek Villas — Dad"],
  ];
  const bot = bots.find(([secret]) => validSecret(token?.trim(), secret));
  if (!bot) return { verified: false };
  return { verified: true, kind: "key", sub: bot[1], name: bot[2] };
}

export function readBotAvatar(filename) {
  const url = filename === "dad.png" ? dad : ronan;
  return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}
