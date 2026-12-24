import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const [snapshotDir, address, credentialsFile] = process.argv.slice(2);
if (!snapshotDir || !address || !credentialsFile) {
  throw new Error("Usage: node scripts/import-cloudflare.mjs <snapshot dir> <worker URL> <credentials file>");
}

const origin = new URL(address);
if (origin.protocol !== "https:" && !(origin.protocol === "http:" && origin.hostname === "127.0.0.1")) {
  throw new Error("Use an HTTPS Worker URL or loopback dev server.");
}
const headers = { "user-agent": "GreekVillasImport/1.0" };
const credentials = JSON.parse(await readFile(credentialsFile, "utf8"));
const snapshot = JSON.parse(await readFile(join(snapshotDir, "gallery.json"), "utf8"));
const manifest = JSON.parse(await readFile(join(snapshotDir, "media.json"), "utf8"));

const ownerProfiles = new Set(snapshot.properties.flatMap(home => home.votes)
  .filter(vote => vote.profile.name === "Ronan").map(vote => vote.profile.id));
if (ownerProfiles.size !== 1) throw new Error("Verify the original administrator's profile before importing.");
const [ownerProfileId] = ownerProfiles;
const taggedMedia = new Set();
for (const home of snapshot.properties) {
  for (const image of [...home.photos, ...home.blueprints]) {
    if (image.aiGenerated === true) taggedMedia.add(new URL(image.src, origin).searchParams.get("id"));
  }
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function mimeType(bytes) {
  if (bytes.subarray(0, 2).equals(Buffer.from([255, 216]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new Error("The snapshot contains an unsupported image type.");
}

async function request(path, options = {}) {
  const response = await fetch(new URL(path, origin), {
    ...options, redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { ...headers, ...options.headers },
  });
  if (!response.ok) throw new Error(`${path.split("?")[0]} returned HTTP ${response.status}`);
  return response;
}

async function migrate(path, body, contentType) {
  return request(path, {
    method: "POST",
    body,
    headers: { "content-type": contentType, "x-greek-villas-migration-key": credentials.GREEK_VILLAS_MIGRATION_TOKEN },
  });
}

for (const [id, expected] of Object.entries(manifest)) {
  if (!/^[a-z0-9-]{1,80}$/.test(id)) throw new Error("Invalid uploaded photo ID.");
  const bytes = await readFile(join(snapshotDir, "media", id));
  if (digest(bytes) !== expected.sha256 || bytes.length !== expected.bytes) throw new Error("The source photo checksum does not match.");
  await migrate(`/_migration/media?id=${id}&ai=${taggedMedia.has(id) ? 1 : 0}`, bytes, mimeType(bytes));
}
const data = {
  ownerProfileId, properties: snapshot.properties, landmarks: snapshot.landmarks,
  botSettings: snapshot.botSettings, pendingListings: snapshot.pendingListings,
};
const report = await migrate("/_migration/gallery", JSON.stringify(data), "application/json").then(r => r.json());
console.log(`Imported ${report.listings} properties, ${report.votes} votes, and ${Object.keys(manifest).length} uploaded photos.`);
