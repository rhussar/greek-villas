import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import sharp from "sharp";

// Use an isolated PGlite database by default, or a disposable PostgreSQL
// database already migrated by scripts/migrate.mjs.
process.env.NODE_ENV = "production";
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "VERCEL", "INGEST_API_TOKEN", "GREEK_VILLAS_INGEST_TOKEN"]) delete process.env[key];
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { handleApi } = await import("../server/router.js");
const { sql } = await import("../server/db.js");

const issuer = "https://identity.test";
const appId = "ingest-tests";
const ingestToken = randomUUID();
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");

function identity(name, id, kind = "key") {
  const sub = kind === "key" ? `key:${id}` : `user:${id}`;
  const claims = {
    iss: issuer, aud: appId, exp: Math.floor(Date.now() / 1000) + 300,
    ver: 2, kind, sub, email: kind === "key" ? "" : "family@example.com",
    email_verified: kind === "person", name, idp: { provider: "cursor", sub },
    app_visibility: "private", stage: "production",
    ...(kind === "key" ? { owner_user_id: id } : {}),
  };
  const unsigned = `${encode({ alg: "RS256", kid: "test" })}.${encode(claims)}`;
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
}

const botA = identity("Scout A", 1);
const botB = identity("Scout B", 2);
const family = identity("Family", 3, "person");
const secondFamily = identity("Second Family Member", 4, "person");

async function api(path, body, caller = botA, token = ingestToken, profileId) {
  const method = body === undefined ? "GET" : "POST";
  const response = await handleApi(new Request("https://lookbook.test/api/" + path, {
    method,
    headers: {
      ...(caller ? { "x-cursor-identity-v2": caller } : {}),
      // The gateway validates this header and injects the signed identity.
      "x-cursor-app-token": "test-platform-key",
      ...(token ? { "x-ingest-token": token } : {}),
      ...(profileId ? { "x-family-profile": profileId } : {}),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  const result = await response.json();
  return { status: response.status, result };
}

function expect(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.result));
  if (code) assert.equal(response.result.code, code);
  return response.result;
}

async function imageData(color) {
  const bytes = await sharp({ create: { width: 48, height: 32, channels: 3, background: color } }).png().toBuffer();
  return "data:image/png;base64," + bytes.toString("base64");
}

test("signed scouts can safely ingest concurrently, retry, and fulfill only the correct requests", async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(url, issuer + "/keys");
    return Response.json({ keys: [jwk] });
  };
  process.env.CURSOR_APP_ID = appId;
  process.env.CURSOR_APP_IDENTITY_ISSUER = issuer;
  process.env.GREEK_VILLAS_ADMIN_IDENTITIES = "user:3";
  process.env.INGEST_API_TOKEN = ingestToken;
  process.env.GREEK_VILLAS_INGEST_TOKEN = randomUUID();
  expect(await api("properties", {}, botA, process.env.GREEK_VILLAS_INGEST_TOKEN), 400);
  delete process.env.GREEK_VILLAS_INGEST_TOKEN;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (globalThis.dbPool) await globalThis.dbPool.end();
    if (globalThis.dbLocal) await (await globalThis.dbLocal).close();
  });

  const red = await imageData("#e80022");
  const blue = await imageData("#2244ee");
  const green = await imageData("#229933");
  const home = {
    slug: "test-paros-villa", title: "Test villa", island: "Paros", area: "Drios",
    priceEur: 800000, bedrooms: 3, bathrooms: 2, interiorSqm: 135, plotSqm: 850,
    agency: "Test agency", listingUrl: "https://example.test/villa/42/",
    overview: "Verified test fixture", map: { island: "paros", lat: 37.01, lng: 25.23, approximate: true },
    photos: [{ data: red, caption: "Terrace", aiGenerated: true }],
    researchedBy: { name: "Untrusted display name" },
  };
  const integration = expect(await api("integration"), 200);
  assert.equal(integration.ingestConfigured, true);
  assert.match(integration.auth, /X-Ingest-Token/);
  expect(await api("properties", home, null), 401);
  expect(await api("properties", home, botA, "wrong"), 401, "invalid_ingest_token");
  expect(await api("properties", home, botA, null), 401, "invalid_ingest_token");
  delete process.env.INGEST_API_TOKEN;
  assert.equal(expect(await api("integration", undefined, family), 200).ingestConfigured, false);
  expect(await api("properties", home), 503, "ingest_not_configured");
  process.env.INGEST_API_TOKEN = ingestToken;

  // There must be no writes when the body is invalid or an image fails.
  for (const unknown of [null, "", "   ", false, [], {}]) {
    expect(await api("properties", { ...home, bedrooms: unknown }), 400);
    expect(await api("properties", { ...home, bathrooms: unknown }), 400);
  }
  expect(await api("properties", { ...home, map: { ...home.map, lat: null } }), 400);
  const mediaCount = async () => Number((await sql("select count(*) as count from media"))[0].count);
  const initialMedia = await mediaCount();
  expect(await api("properties", { ...home, photos: [red, "bm90IGFuIGltYWdl"] }), 422, "invalid_media");
  expect(await api("properties", { ...home, photos: ["https://127.0.0.1/photo.jpg"] }), 422, "invalid_media");
  expect(await api("properties", { ...home, photos: ["/api/media/missing"] }), 422, "invalid_media");
  expect(await api("properties", { ...home, photos: ["/photos/drios/missing.jpg"] }), 422, "invalid_media");
  assert.equal(await mediaCount(), initialMedia);
  expect(await api("properties/" + home.slug), 404);

  const request = expect(await api("listing-requests", { url: home.listingUrl }, family), 201).request;
  expect(await api("properties", { ...home, listingRequestId: request.id, listingUrl: "https://example.test/wrong" }),
    409, "listing_request_mismatch");
  assert.equal(expect(await api("feedback"), 200).pendingListings[0].id, request.id);
  expect(await api("listing-requests", { url: home.listingUrl }, botA), 403);

  const contenders = await Promise.all([
    api("properties", { ...home, listingRequestId: request.id }, botA),
    api("properties", {
      ...home, listingRequestId: request.id, slug: "test-paros-villa-by-b",
      listingUrl: "https://www.example.test/villa/42?utm_source=scout#photos",
    }, botB),
  ]);
  const results = contenders.map(response => expect(response, 200));
  assert.deepEqual(results.map(result => result.status).sort(), ["already_added", "created"]);
  const slug = results[0].slug;
  assert.equal(results[1].slug, slug);
  const saved = expect(await api("properties?slug=" + slug), 200).property;
  assert.match(saved.researchedBy.name, /^Scout [AB]$/);
  assert.equal(saved.photos[0].caption, "Terrace");
  assert.equal(saved.photos[0].aiGenerated, true);
  assert.match(saved.photos[0].src, /^\/api\/media\?id=[a-f0-9]{64}$/);
  assert.equal(saved.photos[0].width, 48);
  assert.equal(await mediaCount(), initialMedia + 1);
  const image = await handleApi(new Request("https://lookbook.test" + saved.photos[0].src, {
    headers: { "x-cursor-identity-v2": botB },
  }));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/webp");
  assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).width, 48);
  const previousMediaPath = "/api/media/" + new URL("https://lookbook.test" + saved.photos[0].src).searchParams.get("id");
  assert.equal(expect(await api("media", { src: previousMediaPath }), 200).photo.src, saved.photos[0].src);
  assert.deepEqual(expect(await api("feedback"), 200).pendingListings, []);

  expect(await api("properties", { ...home, slug, listingUrl: "https://example.test/unrelated", photos: [blue] }),
    409, "slug_conflict");
  expect(await api("properties", { ...home, slug: "another-agency", agency: "Different agency",
    listingUrl: "https://other.example.test/listing/88", photos: [red] }), 409, "possible_duplicate");
  const retry = expect(await api("properties", { ...home, slug: "third-scout", photos: ["/api/media/missing"] }, botB), 200);
  assert.equal(retry.status, "already_added");
  assert.equal(retry.slug, slug);

  expect(await api("properties/" + slug + "/reaction", { reaction: "like" }, family), 200);
  expect(await api("properties/" + slug + "/reaction", { reaction: "dislike" }, botA), 403);
  const updated = expect(await api("properties", {
    ...saved, title: "Refreshed test villa", photos: [{ src: previousMediaPath, caption: "Terrace" }],
  }, botB), 200);
  assert.equal(updated.status, "updated");
  assert.equal(updated.property.likes, 1);
  assert.equal(updated.property.researchedBy.name, saved.researchedBy.name);
  assert.equal(updated.property.photos[0].aiGenerated, true);
  const corrected = expect(await api("properties", {
    ...saved, photos: [{ ...saved.photos[0], aiGenerated: false }],
  }), 200);
  assert.equal(corrected.property.photos[0].aiGenerated, false);

  // A profile explicitly assigned with an invitation retains its identity and votes.
  const shared = { id: randomUUID() };
  await sql("insert into profiles (stage, id, owner_sub, name) values ('production', $1, 'user:3', 'Shared Profile')", [shared.id]);
  const invite = expect(await api("family-invites", { profileId: shared.id }, family), 201);
  expect(await api("family-access", { code: invite.code }, secondFamily), 200);
  const secondProfiles = expect(await api("properties", undefined, secondFamily), 200).profiles;
  assert.equal(secondProfiles.find(profile => profile.id === shared.id).name, "Shared Profile");
  assert.equal(secondProfiles[0].name, "Shared Profile");
  const avatarBytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#335577" } }).jpeg().toBuffer();
  const avatarData = "data:image/jpeg;base64," + avatarBytes.toString("base64");
  const edited = expect(await api("profiles", { id: shared.id, name: "Shared Profile Updated", photo: avatarData }, secondFamily), 200).profile;
  const firstProfiles = expect(await api("feedback", undefined, family), 200).profiles;
  assert.ok(firstProfiles.some(profile => profile.id === shared.id && !profile.canManage));
  expect(await api("profiles", { id: shared.id, name: "Other account" }, family), 403);
  assert.match(edited.photo, /^\/api\/profiles\?photo=/);
  const otherAvatar = await handleApi(new Request("https://lookbook.test" + edited.photo, {
    headers: { "x-cursor-identity-v2": family },
  }));
  assert.equal(otherAvatar.status, 200);
  const avatar = await handleApi(new Request("https://lookbook.test" + edited.photo, {
    headers: { "x-cursor-identity-v2": secondFamily },
  }));
  assert.equal(avatar.status, 200);
  assert.equal(avatar.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), avatarBytes);
  const voteAsShared = (reaction, who) => api("reactions", { slug, reaction }, who, ingestToken, shared.id);
  assert.equal(expect(await voteAsShared("like", secondFamily), 200).reaction, "like");
  expect(await voteAsShared("dislike", family), 403);
  assert.equal(expect(await voteAsShared("dislike", secondFamily), 200).reaction, "dislike");
  const crossAccount = expect(await api("properties?slug=" + slug, undefined, secondFamily), 200).property;
  assert.equal(crossAccount.votes.find(vote => vote.profile.id === shared.id).reaction, "dislike");
  assert.equal(crossAccount.votes.find(vote => vote.profile.id === shared.id).profile.name, edited.name);
  expect(await voteAsShared(null, secondFamily), 200);
  expect(await api("profiles", { id: shared.id, name: "Bot edit" }, botA), 403);

  // Separate listings submitted simultaneously keep both new landmarks.
  const upload = expect(await api("media", { data: blue }, botA), 200);
  const repeatUpload = expect(await api("media", { data: blue }, botB), 200);
  assert.equal(upload.photo.src, repeatUpload.photo.src);
  const uploadPixels = { create: { width: 1280, height: 800, channels: 3, background: "#e6d8b1" } };
  const untaggedPhoto = await sharp(uploadPixels).png().toBuffer();
  const normalUpload = expect(await api("media", { data: untaggedPhoto.toString("base64") }, botA), 200);
  assert.equal(normalUpload.photo.aiGenerated, undefined);
  const largePhoto = await sharp(uploadPixels).withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/">
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
        Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>
    </rdf:RDF>
  </x:xmpmeta>`).png().toBuffer();
  const largeUpload = expect(await api("media", { data: largePhoto.toString("base64") }, botA), 200);
  assert.equal(largeUpload.photo.src, normalUpload.photo.src);
  assert.equal(largeUpload.photo.aiGenerated, true);
  const thumbnailUrl = `https://lookbook.test${largeUpload.photo.src}&w=160`;
  assert.equal((await handleApi(new Request(thumbnailUrl))).status, 404);
  const draftThumbnail = await handleApi(new Request(thumbnailUrl, {
    headers: { "x-cursor-identity-v2": botA, "x-ingest-token": ingestToken },
  }));
  assert.equal(draftThumbnail.status, 200);
  assert.equal(draftThumbnail.headers.get("cache-control"), "private, no-store");
  const planImage = await sharp({ create: { width: 4800, height: 2700, channels: 3, background: "#f5f5f5" } }).png().toBuffer();
  const plan = expect(await api("media", { data: planImage.toString("base64") }), 200).photo;
  assert.deepEqual([plan.width, plan.height], [3840, 2160]);
  const others = await Promise.all([
    api("properties", { ...home, slug: "test-second", bedrooms: 4, listingUrl: "https://example.test/villa/43",
      photos: [upload.photo.src, largeUpload.photo.src], viewPhotoIndex: 1, viewNote: "Sea from the terrace",
      blueprints: [{ src: plan.src, caption: "Ground floor" }],
      landmarks: [{ name: "Test beach", lat: 37.01, lng: 25.20 }] }, botA),
    api("properties", { ...home, slug: "test-third", bedrooms: 5, listingUrl: "https://example.test/villa/44",
      photos: [green], landmarks: [{ name: "Test village", lat: 37.02, lng: 25.21 }] }, botB),
  ]);
  for (const response of others) assert.equal(expect(response, 200).status, "created");
  const detected = expect(await api("properties?slug=test-second"), 200).property;
  assert.equal(detected.photos[1].aiGenerated, true);
  assert.equal(detected.viewPhotoIndex, 1);
  assert.equal(detected.viewNote, "Sea from the terrace");
  assert.deepEqual(detected.blueprints[0], { ...plan, caption: "Ground floor" });
  const fullPlan = await handleApi(new Request(`https://lookbook.test${plan.src}`));
  assert.equal(fullPlan.status, 200);
  assert.equal((await sharp(Buffer.from(await fullPlan.arrayBuffer())).metadata()).width, 3840);
  const inlinePlan = await handleApi(new Request(`https://lookbook.test${plan.src}&w=1920`));
  assert.equal(inlinePlan.status, 200);
  assert.equal((await sharp(Buffer.from(await inlinePlan.arrayBuffer())).metadata()).width, 1920);
  const correction = expect(await api("properties", {
    ...detected, photos: [detected.photos[0], { ...detected.photos[1], aiGenerated: false }],
  }), 200);
  assert.equal(correction.property.photos[1].aiGenerated, false);
  const photoRefresh = expect(await api("properties", {
    ...detected, photos: detected.photos.map(photo => photo.src),
  }), 200);
  assert.equal(photoRefresh.property.photos[1].aiGenerated, false);
  const thumbnail = await handleApi(new Request(thumbnailUrl));
  assert.equal(thumbnail.status, 200);
  assert.equal(thumbnail.headers.get("content-type"), "image/webp");
  assert.equal(thumbnail.headers.get("cache-control"), "private, max-age=3600");
  const resized = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata();
  assert.equal(resized.width, 160);
  assert.equal(resized.height, 100);
  const fullscreen = await handleApi(new Request(`https://lookbook.test${largeUpload.photo.src}`));
  assert.equal((await sharp(Buffer.from(await fullscreen.arrayBuffer())).metadata()).width, 1280);
  const independent = { ...home, slug: "test-fourth", bedrooms: 6,
    listingUrl: "https://example.test/villa/45", photos: [green] };
  const simultaneous = await Promise.all([
    api("properties", independent, botA),
    api("properties", { ...independent, slug: "test-fourth-other-scout" }, botB),
  ]);
  const sameListing = simultaneous.map(response => expect(response, 200));
  assert.deepEqual(sameListing.map(result => result.status).sort(), ["already_added", "created"]);
  assert.equal(sameListing[0].slug, sameListing[1].slug);

  const list = expect(await api("properties"), 200);
  assert.equal(list.properties.filter(property => property.listingUrl.includes("example.test/villa/")).length, 4);
  assert.ok(list.landmarks.paros.some(place => place.name === "Test beach"));
  assert.ok(list.landmarks.paros.some(place => place.name === "Test village"));
  assert.ok(list.landmarks.paros.some(place => place.name === "Drios"));
  assert.equal(new Set((await sql("select sort_order from properties")).map(row => row.sort_order)).size, list.properties.length);
});
