import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Isolate the API and migrations in an in-memory PGlite database.
process.env.NODE_ENV = "production";
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "VERCEL", "INGEST_API_TOKEN"]) delete process.env[key];
process.env.INGEST_API_TOKEN = randomUUID();
const { handleApi } = await import("../server/router.js");
const { sql } = await import("../server/db.js");

async function api(path, body, expected = 200, profileId) {
  const response = await handleApi(new Request("http://localhost/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { ...(profileId ? { "x-family-profile": profileId } : {}), "x-ingest-token": process.env.INGEST_API_TOKEN, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  }));
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result.error));
  assert.match(response.headers.get("cache-control"), /no-store/);
  return result;
}

test("scouts see the latest shared votes and cannot reintroduce a passed listing", async (t) => {
  t.after(async () => (await globalThis.dbLocal)?.close());
  const { properties: [home, other], profiles: [owner] } = await api("properties");
  const vote = (property, reaction) => api("reactions", { slug: property.slug, reaction });
  const guidance = async () => (await api("feedback")).searchGuidance;
  const comment = (reaction, text, status) =>
    api("reactions", { slug: home.slug, reaction, comment: text }, status);

  // A preview vote must not influence the live scout.
  await sql("insert into profiles (stage, id, name) values ('preview', 'sample', 'Preview')");
  await sql("insert into reactions (slug, stage, reaction, profile_id) values ($1, 'preview', 'like', 'sample')", [home.slug]);
  assert.deepEqual((await guidance()).similarTo, []);
  await vote(home, "like");
  await vote(other, "dislike");
  const { feedback, searchGuidance } = await api("feedback");
  assert.equal(feedback.find(row => row.slug === home.slug).likes, 1);
  assert.equal(searchGuidance.instructions, (await api("integration")).searchInstructions);
  assert.deepEqual(searchGuidance.similarTo.map(p => p.slug), [home.slug]);
  assert.equal(searchGuidance.similarTo[0].priceEur, home.priceEur);
  assert.deepEqual(searchGuidance.similarTo[0].facts, home.facts);
  assert.deepEqual(searchGuidance.avoid.map(p => p.slug), [other.slug]);

  await comment("like", "x".repeat(501), 400);
  await comment("like", "  Lovely sunset  ");
  assert.equal((await guidance()).similarTo[0].comment, "Lovely sunset");
  assert.equal((await vote(home, "like")).comment, "Lovely sunset");
  await comment("like", "Easy walk to the beach");
  assert.equal((await api(`properties?slug=${home.slug}`)).property.comment, "Easy walk to the beach");
  await comment("like", "");
  assert.equal((await guidance()).similarTo[0].comment, "");
  await comment("like", "Beautiful terrace");
  await vote(home, "dislike");
  assert.equal((await guidance()).avoid.find(p => p.slug === home.slug).comment, "");
  await comment("like", "Stale comment", 409);
  await comment("dislike", "Too exposed");
  assert.equal((await api("feedback")).feedback.find(p => p.slug === home.slug).comment, "Too exposed");
  assert.deepEqual((await guidance()).similarTo, []);
  const refresh = await api("properties", home);
  assert.equal(refresh.property.reaction, "dislike");
  assert.equal(refresh.property.comment, "Too exposed");
  const duplicate = { ...home, slug: "duplicate", listingUrl: home.listingUrl + "?utm_source=scout#top" };
  await api("properties", duplicate, 409);
  await api("properties/duplicate", undefined, 404);

  await vote(home, null);
  await comment("dislike", "Stale comment", 409);
  assert.equal((await api(`properties/${home.slug}`)).property.comment, "");
  assert.deepEqual((await guidance()).avoid.map(p => p.slug), [other.slug]);
  await api("properties", duplicate);
  await vote(other, null);
  assert.deepEqual((await guidance()).avoid, []);

  // Retain support for older secondary profiles after removing manual creation.
  const second = { id: randomUUID() };
  await sql(`insert into profiles (stage, id, owner_sub, name)
             select stage, $2, owner_sub, 'Second member' from profiles where id = $1`, [owner.id, second.id]);
  const path = `properties/${other.slug}/reaction`;
  await vote(other, "like");
  await api(path, { reaction: "like", comment: "Close to town" }, 200, owner.id);
  await api(path, { reaction: "dislike" }, 200, second.id);
  await api(path, { reaction: "dislike", comment: "Too small" }, 200, second.id);
  const split = await guidance();
  assert.deepEqual(split.avoid, []);
  assert.deepEqual(split.similarTo, []);
  assert.deepEqual(split.mixed[0].votes.map(v => v.comment), ["Close to town", "Too small"]);
  await api("profiles", { id: second.id, name: "Changed name" });
  assert.equal((await guidance()).mixed[0].votes[1].name, "Changed name");
  await api(path, { reaction: null }, 403, "sample");
  await sql("insert into profiles (stage, id, owner_sub, name) values ('production','elsewhere','user:other','Other')");
  await api("profiles", { id: "elsewhere", name: "Changed" }, 403);
  await api("reactions", { slug: other.slug, reaction: "like" }, 403, "elsewhere");
  await api(path, { reaction: null }, 200, second.id);
  assert.equal((await guidance()).similarTo[0].comment, "Close to town");
  assert.equal((await api("properties")).profiles.length, 2);
  await api("profiles", { id: owner.id, name: "New", photo: "invalid" }, 400);
});
