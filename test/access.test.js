import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import sharp from "sharp";

process.env.NODE_ENV = "production";
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "VERCEL", "INGEST_API_TOKEN", "GREEK_VILLAS_INGEST_TOKEN", "GREEK_VILLAS_ADMIN_IDENTITIES"]) delete process.env[key];
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { handleApi } = await import("../server/router.js");
const { sql } = await import("../server/db.js");

test("public gallery, one-time family invites, private sessions, profile ownership and write limits", async t => {
  const issuer = "https://access-identity.test";
  const app = "public-gallery-test";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(url, issuer + "/keys");
    return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" }] });
  };
  const ingestToken = randomUUID();
  process.env.CURSOR_APP_ID = app;
  process.env.CURSOR_APP_IDENTITY_ISSUER = issuer;
  process.env.GREEK_VILLAS_ADMIN_IDENTITIES = "user:1";
  process.env.GREEK_VILLAS_INGEST_TOKEN = ingestToken;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (globalThis.dbPool) await globalThis.dbPool.end();
    if (globalThis.dbLocal) await (await globalThis.dbLocal).close();
  });

  function identity(id, kind = "person") {
    const sub = `${kind === "key" ? "key" : "user"}:${id}`;
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = {
      iss: issuer, aud: app, exp: Math.floor(Date.now() / 1000) + 300,
      ver: 2, kind, sub, email: kind === "key" ? "" : `user${id}@example.com`,
      email_verified: kind === "person", name: kind === "person" ? `Person ${id}` : "Scout",
      idp: { provider: "cursor", sub }, app_visibility: kind === "key" ? "public" : "private", stage: "production",
      ...(kind === "key" ? { owner_user_id: id } : {}),
    };
    const unsigned = `${encode({ alg: "RS256", kid: "test" })}.${encode(claims)}`;
    return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
  }

  const admin = { "x-cursor-identity-v2": identity(1) };
  const visitor = { "x-cursor-identity-v2": identity(2) };
  const key = { "x-cursor-identity-v2": identity(3, "key") };
  const scout = { ...key, "x-ingest-token": ingestToken };
  async function call(path, body, headers = {}) {
    const response = await handleApi(new Request("https://lookbook.test/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    return { response, data: await response.json() };
  }
  async function expect(path, body, headers, status) {
    const result = await call(path, body, headers);
    assert.equal(result.response.status, status, JSON.stringify(result.data));
    return result;
  }

  const { data: original } = await expect("properties", undefined, admin, 200);
  const [adminProfile] = original.profiles;
  const slug = original.properties[0].slug;
  const { response: ownerSession } = await expect("owner-session", {}, admin, 200);
  const cookieAdmin = { cookie: ownerSession.headers.get("set-cookie").split(";")[0] };
  // Production proxy rewrites request.url to an internal host; the browser Origin stays canonical.
  const proxiedOwner = await handleApi(new Request("https://internal-deploy.example/api/owner-session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://greek-villas.apps.grok.bot",
      ...admin,
    },
    body: "{}",
  }));
  assert.equal(proxiedOwner.status, 200, await proxiedOwner.clone().text());
  assert.match(proxiedOwner.headers.get("set-cookie") || "", /HttpOnly; Secure; SameSite=Lax/);
  const forgedOwner = await handleApi(new Request("https://internal-deploy.example/api/owner-session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://other.test",
      ...admin,
    },
    body: "{}",
  }));
  assert.equal(forgedOwner.status, 403);
  assert.equal((await forgedOwner.json()).error, "Send a same-origin JSON request.");
  const { data: publicOwner } = await expect("properties", undefined, cookieAdmin, 200);
  assert.equal(publicOwner.access.admin, true);
  assert.equal(publicOwner.access.familySession, true);
  assert.equal(publicOwner.profiles.find(p => p.canManage).id, adminProfile.id);
  await expect("owner-session", {}, visitor, 403);
  await expect("owner-session", {}, {}, 401);
  const oversized = new Request("https://lookbook.test/api/family-access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: new Blob(["é".repeat(2_000_001)]).stream(),
    duplex: "half",
  });
  assert.equal((await handleApi(oversized)).status, 413);
  const vote = (reaction, who, profileId) => expect("reactions", { slug, reaction }, { ...who, "x-family-profile": profileId }, 200);

  await vote("like", admin, adminProfile.id);
  await expect("reactions", { slug, reaction: "like", comment: "Family-only comment" }, admin, 200);
  const { data: familyGallery } = await expect("properties?view=gallery", undefined, cookieAdmin, 200);
  assert.equal(familyGallery.profiles.find(p => p.canManage).id, adminProfile.id);
  assert.equal(familyGallery.properties[0].votes[0].comment, "Family-only comment");
  assert.ok(!("botSettings" in familyGallery));
  for (const headers of [{}, visitor, key]) {
    const { data: gallery } = await expect("properties", undefined, headers, 200);
    const { data: fastGallery } = await expect("properties?view=gallery", undefined, headers, 200);
    assert.deepEqual(fastGallery, gallery);
    assert.equal(gallery.access.family, false);
    assert.equal(gallery.properties.length, original.properties.length);
    for (const field of ["votes", "likes", "dislikes", "comment", "reaction", "researchedBy", "facts", "note", "overview"]) {
      assert.ok(!(field in gallery.properties[0]), field);
    }
    for (const field of ["profiles", "pendingListings", "botSettings", "searchInstructions"]) assert.ok(!(field in gallery), field);
    const { data: detail } = await expect("properties?slug=" + slug, undefined, headers, 200);
    assert.ok(!("votes" in detail.property));
  }
  for (const endpoint of ["feedback", "integration", "bot-settings", "listing-requests", "profiles?photo=missing", "bot-avatar", "bot-avatar?bot=dad"]) {
    await expect(endpoint, undefined, {}, 401);
    await expect(endpoint, undefined, visitor, 403);
  }
  for (const [endpoint, size] of [["bot-avatar", 512], ["bot-avatar?bot=dad", 256]]) {
    const response = await handleApi(new Request(`https://lookbook.test/api/${endpoint}`, { headers: cookieAdmin }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.deepEqual([width, height], [size, size]);
  }
  await expect("bot-avatar?bot=unknown", undefined, cookieAdmin, 404);
  await expect("feedback", undefined, key, 403);
  await expect("feedback", undefined, scout, 200);
  await expect("profiles", { name: "Visitor" }, visitor, 403);
  await expect("reactions", { slug, reaction: "dislike" }, { ...visitor, "x-family-profile": adminProfile.id }, 403);
  await expect("listing-requests", { url: "https://example.com/private" }, visitor, 403);
  await expect("bot-settings", { version: 0, requirements: [] }, visitor, 403);
  await expect("family-invites", {}, visitor, 403);
  await expect("properties", {}, { ...visitor, "x-ingest-token": ingestToken }, 403);

  // Native family members redeem one-time invitations with no Grok account.
  const { data: invite } = await expect("family-invites", {}, cookieAdmin, 201);
  const { response: redeemed } = await expect("family-access", { code: invite.code, name: "Mother" }, {}, 200);
  const header = redeemed.headers.get("set-cookie");
  assert.match(header, /HttpOnly; Secure; SameSite=Lax/);
  const mother = { cookie: header.split(";")[0] };
  await expect("family-access", { code: invite.code, name: "Replay" }, {}, 403);

  const { data: motherList } = await expect("properties", undefined, mother, 200);
  assert.equal(motherList.access.family, true);
  assert.equal(motherList.access.familySession, true);
  const motherProfile = motherList.profiles.find(profile => profile.canManage);
  assert.equal(motherProfile.name, "Mother");
  assert.ok(motherList.profiles.some(p => p.id === adminProfile.id && !p.canManage));
  assert.deepEqual(motherList.profiles.filter(p => p.canManage).map(p => p.id), [motherProfile.id]);
  assert.deepEqual(motherList.properties.find(property => property.slug === slug).votes, []);
  await expect("profiles", { name: "Extra" }, mother, 403);
  await expect("family-invites", undefined, mother, 403);
  await expect("profiles", { id: adminProfile.id, name: "Impersonate" }, mother, 403);
  await expect("reactions", { slug, reaction: "dislike" }, { ...mother, "x-family-profile": adminProfile.id }, 403);
  await expect("reactions", { slug, reaction: "dislike" }, mother, 200);
  const { data: motherVote } = await expect("reactions", { slug, reaction: "dislike", comment: "Private comment" }, mother, 200);
  assert.deepEqual(motherVote.votes.map(vote => vote.profile.id), [motherProfile.id]);
  await expect("profiles", { id: motherProfile.id, name: "Mom" }, mother, 200);

  const jpeg = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#229933" } }).jpeg().toBuffer();
  const { data: edited } = await expect("profiles", { id: motherProfile.id, name: "Mom", photo: "data:image/jpeg;base64," + jpeg.toString("base64") }, mother, 200);
  const photoUrl = "https://lookbook.test" + edited.profile.photo;
  assert.equal((await handleApi(new Request(photoUrl))).status, 401);
  assert.equal((await handleApi(new Request(photoUrl, { headers: visitor }))).status, 403);
  assert.equal((await handleApi(new Request(photoUrl, { headers: admin }))).status, 200);
  assert.equal((await handleApi(new Request(photoUrl, { headers: mother }))).status, 200);
  const photoId = new URL(photoUrl).searchParams.get("photo");
  const legacyPhotoUrl = "https://lookbook.test/api/profiles/photo/" + photoId;
  assert.equal((await handleApi(new Request(legacyPhotoUrl, { headers: admin }))).status, 200);
  assert.equal((await handleApi(new Request(legacyPhotoUrl, { headers: mother }))).status, 200);
  const { data: familyFeedback } = await expect("feedback", undefined, admin, 200);
  assert.equal(familyFeedback.profiles.find(p => p.id === motherProfile.id).photo, edited.profile.photo);
  assert.deepEqual(familyFeedback.profiles.filter(p => p.canManage).map(p => p.id), [adminProfile.id]);
  assert.deepEqual(familyFeedback.feedback.find(row => row.slug === slug).votes.map(vote => vote.profile.id), [adminProfile.id]);
  assert.doesNotMatch(JSON.stringify(familyFeedback), /Private comment/);
  const { data: motherFeedback } = await expect("feedback", undefined, mother, 200);
  assert.doesNotMatch(JSON.stringify(motherFeedback), /Family-only comment/);
  const { data: scoutFeedback } = await expect("feedback", undefined, scout, 200);
  assert.deepEqual(scoutFeedback.feedback.find(row => row.slug === slug).votes, [
    { reaction: "like", comment: "Family-only comment" },
    { reaction: "dislike", comment: "Private comment" },
  ]);
  assert.ok(scoutFeedback.searchGuidance.mixed[0].votes.every(vote => !("name" in vote)));

  // An extra-device invitation restores the same account, profile and vote.
  const { data: recovery } = await expect("family-invites", undefined, admin, 200);
  assert.deepEqual(recovery.recipients, [{ id: motherProfile.id, name: "Mom" }]);
  const { data: secondDeviceInvite } = await expect("family-invites", { profileId: motherProfile.id }, admin, 201);
  const { response: secondDevice } = await expect("family-access", { code: secondDeviceInvite.code }, {}, 200);
  const mother2 = { cookie: secondDevice.headers.get("set-cookie").split(";")[0] };
  const { data: secondDeviceList } = await expect("properties", undefined, mother2, 200);
  assert.equal(secondDeviceList.profiles.find(p => p.canManage).id, motherProfile.id);
  assert.equal(secondDeviceList.properties.find(p => p.slug === slug).votes.find(v => v.profile.id === motherProfile.id).reaction, "dislike");
  await expect("family-signout", {}, mother2, 200);
  await expect("feedback", undefined, mother2, 401);
  await expect("feedback", undefined, mother, 200);

  await expect("family-access", { guest: true }, {}, 400);
  const { data: guestInvite } = await expect("family-invites", {}, admin, 201);
  await expect("family-access", { code: guestInvite.code }, {}, 400);
  const { response: guestSession } = await expect("family-access", { code: guestInvite.code, guest: true }, {}, 200);
  const guest = { cookie: guestSession.headers.get("set-cookie").split(";")[0] };
  const { data: guestList } = await expect("properties?view=gallery", undefined, guest, 200);
  const guestProfile = guestList.profiles.find(profile => profile.canManage);
  assert.equal(guestProfile.name, "Guest");
  await vote("like", guest, guestProfile.id);
  await vote("dislike", guest, guestProfile.id);
  const { data: guestFeedback } = await expect("feedback", undefined, guest, 200);
  assert.equal(guestFeedback.feedback.find(row => row.slug === slug).votes.find(vote => vote.profile.id === guestProfile.id).reaction, "dislike");
  await expect("family-access", { code: guestInvite.code, guest: true }, {}, 403);

  function privateSite(path, body, headers = {}) {
    return handleApi(new Request(`https://lookbook.test/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), { requireFamilyAccess: true });
  }
  for (const path of ["properties?view=gallery", `properties/${slug}`, "media?id=published", "exchange-rate"]) {
    const anonymous = await privateSite(path);
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get("cache-control"), /no-store/);
  }
  await t.test("request access notifies the owner without granting a session", async () => {
    const notifications = [];
    const submit = (body, notifyFamilyAccess = details => notifications.push(details)) => handleApi(
      new Request("https://lookbook.test/api/family-access-request", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://lookbook.test" },
        body: JSON.stringify(body),
      }),
      { requireFamilyAccess: true, notifyFamilyAccess },
    );
    const request = { name: " Family member ", phone: "(202) 555-0147", path: "/property/blue-wave/" };
    assert.equal((await submit({ ...request, phone: "123" })).status, 400);
    assert.equal((await submit(request, () => { throw new Error("Delivery unavailable"); })).status, 503);
    const accepted = await submit(request);
    assert.equal(accepted.status, 202);
    assert.equal(accepted.headers.get("set-cookie"), null);
    assert.deepEqual(await accepted.json(), { requested: true, preview: false });
    assert.equal((await submit({ ...request, phone: "+1 202 555 0147" })).status, 202);
    assert.equal((await submit({ name: "Family member", phone: "+30 210 123 4567" })).status, 202);
    assert.deepEqual(notifications, [
      { name: "Family member", phone: "+1 202 555 0147", path: "/property/blue-wave" },
      { name: "Family member", phone: "+30 21 0123 4567", path: null },
    ]);
    assert.equal((await privateSite("properties?view=gallery")).status, 401);
  });
  assert.equal((await privateSite("properties", undefined, key)).status, 401);
  assert.equal((await privateSite("properties", undefined, scout)).status, 200);
  assert.equal((await privateSite("properties", undefined, mother)).status, 200);
  assert.equal((await privateSite("family-link", {})).status, 401);
  assert.equal((await privateSite("family-link", {}, scout)).status, 403);
  const legacyCode = randomBytes(24).toString("base64url");
  await sql(
    "insert into family_access_links (stage, token_hash) values ($1,$2) on conflict (stage) do update set token_hash = excluded.token_hash",
    ["production", createHash("sha256").update(legacyCode).digest("hex")],
  );
  await sql("insert into family_invitation_links (stage, token_hash, created_by) values ($1,$2,$3)",
    ["production", createHash("sha256").update(legacyCode).digest("hex"), "user:1"]);
  await expect("family-access", { code: legacyCode, name: "Old link" }, {}, 403);
  for (const who of [mother, guest]) {
    await expect("family-link", {}, who, 403);
    await expect("family-invites", {}, who, 403);
    await expect("family-invites/revoke", { id: invite.id }, who, 403);
  }
  const { data: first } = await expect("family-link", {}, cookieAdmin, 201);
  const { data: second } = await expect("family-link", {}, cookieAdmin, 201);
  assert.ok(Date.parse(first.expiresAt) > Date.now() && Date.parse(first.expiresAt) <= Date.now() + 72 * 3600000);
  const { data: links } = await expect("family-invites", undefined, cookieAdmin, 200);
  assert.ok(links.invites.some(item => item.id === first.id));
  assert.ok(!JSON.stringify(links).includes(first.code));
  await expect("family-invites/revoke", { id: first.id }, cookieAdmin, 200);
  await expect("family-access", { code: first.code, name: "Revoked" }, {}, 403);
  await expect("family-access", { code: second.code, name: "  mOm " }, {}, 409);
  const join = { code: second.code, name: "Alex" };
  const attempts = await Promise.all([privateSite("family-access", join), privateSite("family-access", join)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 403]);
  const sessionHeaders = response => ({ cookie: response.headers.get("set-cookie").split(";")[0] });
  const alex = sessionHeaders(attempts.find(r => r.ok));
  const galleryFor = async headers => (await expect("properties?view=gallery", undefined, headers, 200)).data;
  const alexId = (await galleryFor(alex)).profiles[0].id;
  await vote("like", alex, alexId);
  const members = async () => (await sql("select count(*) as total from family_members"))[0].total;
  const before = await members();
  const signedOut = sessionHeaders(await privateSite("family-signout", {}, alex));
  for (const headers of [alex, signedOut]) assert.equal((await privateSite("properties", undefined, headers)).status, 401);
  await expect("family-access", join, {}, 403);
  await expect("family-access", { code: invite.code, name: "Mom" }, signedOut, 403);
  const restored = sessionHeaders((await expect("family-access", join, signedOut, 200)).response);
  assert.equal(await members(), before);
  const restoredGallery = await galleryFor(restored);
  assert.equal(restoredGallery.profiles[0].id, alexId);
  assert.equal(restoredGallery.properties.find(p => p.slug === slug).votes[0].reaction, "like");
  await expect("family-access", join, signedOut, 403);
  const signedOutAgain = sessionHeaders(await privateSite("family-signout", {}, restored));
  await expect("family-invites/revoke", { id: second.id }, admin, 200);
  await expect("family-access", join, signedOutAgain, 403);
  const { data: expired } = await expect("family-link", {}, admin, 201);
  await sql("update family_invites set expires_at = $1 where token_hash = $2", [new Date(0), expired.id]);
  await expect("family-access", { code: expired.code, name: "Expired" }, {}, 403);
  const { data: active } = await expect("family-invites", undefined, admin, 200);
  assert.ok(!active.invites.some(item => [first.id, second.id, expired.id].includes(item.id)));

  // Explicit limits are transactional; retries do not count again.
  await expect("listing-requests", { url: "https://127.0.0.1/private" }, mother, 400);
  for (let i = 0; i < 10; i++) await expect("listing-requests", { url: `https://example.com/listing/${i}` }, mother, 201);
  await expect("listing-requests", { url: "https://example.com/listing/extra" }, mother, 429);
  await expect("listing-requests", { url: "https://example.com/listing/0" }, mother, 200);

  // Browser CSRF and absent ingest configuration both fail closed.
  await expect("reactions", { slug, reaction: null }, { ...mother, origin: "https://other.test" }, 403);
  await expect("listing-requests", { url: "https://example.com/forged" }, { ...mother, "content-type": "text/plain" }, 403);

  // The platform can still authenticate the owner after the app session is revoked.
  const { response: signedOutOwner } = await expect("family-signout", {}, { ...admin, ...cookieAdmin }, 200);
  await expect("feedback", undefined, cookieAdmin, 401);
  const signedOutHeaders = { ...admin, cookie: signedOutOwner.headers.get("set-cookie").split(";")[0] };
  const { data: signedOutGallery } = await expect("properties?view=gallery", undefined, signedOutHeaders, 200);
  assert.equal(signedOutGallery.access.family, false);
  assert.equal(signedOutGallery.access.admin, false);
  assert.equal(signedOutGallery.access.ownerCanSignIn, true);
  assert.ok(!("profiles" in signedOutGallery));
  await expect("feedback", undefined, signedOutHeaders, 401);
  await expect("family-invites", {}, signedOutHeaders, 401);
  const { response: newOwnerSession } = await expect("owner-session", {}, signedOutHeaders, 200);
  const newOwnerCookie = { cookie: newOwnerSession.headers.get("set-cookie").split(";")[0] };
  const { data: signedBackIn } = await expect("properties?view=gallery", undefined, newOwnerCookie, 200);
  assert.equal(signedBackIn.access.admin, true);
  assert.equal(signedBackIn.profiles[0].id, adminProfile.id);

  await expect("family-invites", { group: true, profileId: motherProfile.id }, newOwnerCookie, 400);
  const { data: group } = await expect("family-invites", { group: true }, newOwnerCookie, 201);
  const sessions = [];
  for (const name of ["Aunt", "Uncle"]) {
    const { response } = await expect("family-access", { code: group.code, name }, {}, 200);
    sessions.push(response.headers.get("set-cookie").split(";")[0]);
  }
  assert.notEqual(sessions[0], sessions[1]);
  const { data: groups } = await expect("family-invites", undefined, newOwnerCookie, 200);
  assert.equal(Number(groups.invites.find(item => item.id === group.id).joined_count), 2);
  await expect("family-invites/revoke", { id: group.id }, newOwnerCookie, 200);
  await expect("family-access", { code: group.code, name: "Cousin" }, {}, 403);

  delete process.env.GREEK_VILLAS_INGEST_TOKEN;
  await expect("properties", {}, scout, 503);
  assert.equal((await sql("select count(*) as count from family_invites where redeemed_at is not null"))[0].count.toString(), "4");
});
