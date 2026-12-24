import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomUUID } from "node:crypto";

process.env.NODE_ENV = "production";
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "VERCEL", "INGEST_API_TOKEN"]) delete process.env[key];
const { handleApi } = await import("../server/router.js");

test("family edits reach every scout entry point without allowing stale or bot writes", async t => {
  const issuer = "https://settings-identity.test";
  const appId = "bot-settings-test";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(url, issuer + "/keys");
    return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" }] });
  };
  process.env.CURSOR_APP_ID = appId;
  process.env.CURSOR_APP_IDENTITY_ISSUER = issuer;
  process.env.GREEK_VILLAS_ADMIN_IDENTITIES = "user:3";
  process.env.INGEST_API_TOKEN = randomUUID();
  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (globalThis.dbLocal) await (await globalThis.dbLocal).close();
  });

  function identity(kind, stage = "production") {
    const sub = kind === "person" ? "user:3" : "key:1";
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = {
      iss: issuer, aud: appId, exp: Math.floor(Date.now() / 1000) + 300,
      ver: 2, kind, sub, email: kind === "person" ? "family@example.com" : "",
      email_verified: kind === "person", name: kind, idp: { provider: "cursor", sub },
      app_visibility: "private", stage,
      ...(kind === "key" ? { owner_user_id: 1 } : {}),
    };
    const unsigned = `${encode({ alg: "RS256", kid: "test" })}.${encode(claims)}`;
    return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
  }

  const scout = identity("key");
  const family = identity("person");
  async function api(path, body, caller = scout, expected = 200) {
    const response = await handleApi(new Request("https://lookbook.test/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(caller ? { "x-cursor-identity-v2": caller } : {}), "x-ingest-token": process.env.INGEST_API_TOKEN, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }

  await api("bot-settings", undefined, null, 401);
  const { botSettings: initial } = await api("bot-settings");
  assert.equal(initial.version, 0);
  assert.ok(initial.requirements.some(item => item.priority === "required"));
  const requirements = [{ title: "Walk to town", priority: "required", details: "Verified route within five minutes." }];
  await api("bot-settings", { requirements, version: 0 }, scout, 403);
  await api("bot-settings", { requirements: [{ ...requirements[0], priority: "unknown" }], version: 0 }, family, 400);

  const { botSettings: saved } = await api("bot-settings", { requirements, version: 0 }, family);
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.requirements, requirements);
  await api("bot-settings", { requirements: [], version: 0 }, family, 409);
  const { searchInstructions, schema } = await api("integration");
  assert.match(searchInstructions, /3840 px.*20–40 distinct.*heroIndex.*viewPhotoIndex.*blueprints/);
  for (const field of ["heroIndex", "viewPhotoIndex", "viewNote", "blueprints"]) assert.ok(schema[field], field);
  for (const path of ["bot-settings", "feedback", "properties", "integration"]) {
    const result = await api(path);
    assert.deepEqual(result.botSettings.requirements, requirements);
    assert.equal(result.botSettings.version, 1);
    assert.equal(result.searchInstructions, searchInstructions);
  }

  const { botSettings: preview } = await api("bot-settings", undefined, identity("key", "preview"));
  assert.equal(preview.version, 0);
  assert.deepEqual(preview.requirements, initial.requirements);

  const { botSettings: updated } = await api("bot-settings", { requirements: [], version: 1 }, family);
  assert.equal(updated.version, 2);
  assert.deepEqual(updated.requirements, []);
});
