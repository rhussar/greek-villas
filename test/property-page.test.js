import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

process.env.NODE_ENV = "production";
delete process.env.DATABASE_URL;
delete process.env.CURSOR_APP_ID;
const { sql } = await import("../server/db.js");
const { propertyPageSlug, renderPropertyPage, propertyPreview, renderCover } = await import("../server/property-page.js");
const { familyEntry, ownerSignInUrl, signInDestination } = await import("../cloudflare/family-entry.js");

const origin = "https://lookbook.test";
const shell = await readFile(new URL("../index.html", import.meta.url), "utf8");
function render(path, method = "GET") {
  const url = new URL(path, origin);
  const request = new Request(url, { method });
  return renderPropertyPage(request, propertyPageSlug(request, url.pathname), new Response(shell));
}

test("direct house links serve the selected cover and public details in the initial HTML", async () => {
  const property = {
    slug: "share-test",
    title: 'House "A" & <Pool>',
    locationLine: "Paros · Kamari",
    priceLabel: "€1,250,000",
    heroIndex: 1,
    photos: [{ src: "/photos/kamari/01.jpg" }, { src: "/api/media/share-test-cover", width: 1200, height: 800 }],
    facts: { caveats: "Private family research" },
  };
  await sql("insert into properties (slug, payload) values ($1, $2)", [property.slug, JSON.stringify(property)]);

  const preview = await propertyPreview(property.slug);
  const gate = familyEntry(new Request(origin + "/property/share-test"), { preview });
  const card = await gate.text();
  assert.ok(card.includes('property="og:title" content="House &quot;A&quot; &amp; &lt;Pool&gt;"'));
  assert.ok(card.includes(`property="og:image" content="${origin}/share/share-test/cover"`));
  assert.doesNotMatch(card, /Private family research|1,250,000|share-test-cover|Paros/);
  const bytes = Buffer.from("cover");
  await sql("insert into media (id, content_type, bytes) values ($1,$2,$3)", ["share-test-cover", "image/jpeg", bytes]);
  const image = await renderCover(new Request(origin + "/share/share-test/cover"), property.slug);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);

  const first = await render("/property/blue-wave");
  assert.equal(first.status, 200);
  assert.match(await first.text(), /property="og:image" content="https:\/\/lookbook\.test\/photos\/blue-wave\/01\.jpg"/);

  const second = await render("/property/share-test/?ref=message");
  assert.equal(second.status, 200);
  const html = await second.text();
  assert.match(html, /property="og:url" content="https:\/\/lookbook\.test\/property\/share-test"/);
  assert.match(html, /property="og:title" content="House &quot;A&quot; &amp; &lt;Pool&gt;"/);
  assert.match(html, /property="og:description" content="Paros · Kamari · €1,250,000"/);
  assert.match(html, /property="og:image" content="https:\/\/lookbook\.test\/api\/media\?id=share-test-cover"/);
  assert.match(html, /rel="preload" as="image" fetchpriority="high" imagesrcset="\/api\/media\?id=share-test-cover&amp;w=160 160w,[^"]+ 1200w" imagesizes="100vw"/);
  assert.doesNotMatch(html, /og\.jpg|photos\/kamari|Private family research/);

  const missing = await render("/property/unknown-house");
  assert.equal(missing.status, 404);
  const missingHtml = await missing.text();
  assert.match(missingHtml, /property="og:title" content="Christakis Villa List"/);
  assert.doesNotMatch(missingHtml, /as="image"/);

  const head = await render("/property/share-test", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("signed-out house links carry a local sign-in destination without exposing the listing", async () => {
  const gate = familyEntry(new Request(origin + "/property/share-test/?ref=message"));
  assert.equal(gate.status, 200);
  const entry = await gate.text();
  assert.match(entry, /href="\/owner\?return_to=%2Fproperty%2Fshare-test"/);
  assert.match(entry, /Phone number/);
  assert.match(entry, /Request access/);
  assert.match(entry, /<form data-family-join hidden>/);
  assert.match(entry, /<label data-invitation-field hidden>/);
  assert.match(entry, /data-join-guest formnovalidate hidden>Continue as guest/);
  assert.ok(entry.includes(`property="og:image" content="${origin}/og.jpg"`));
  assert.doesNotMatch(entry, /photo-variants|\/api\/media|House "A"|Invite code|data-family-home/);
  assert.doesNotMatch(gate.headers.get("content-security-policy"), /img-src/);

  assert.equal(signInDestination("/property/blue-wave"), "/property/blue-wave");
  assert.equal(signInDestination("/map/"), "/map");
  for (const value of [null, "//example.com/property/blue-wave", "https://example.com", "/property/../owner", "/property/%2f%2fexample.com", "/property/blue-wave?return_to=/owner"]) {
    assert.equal(ownerSignInUrl(signInDestination(value)), "/owner");
  }
});

test("only the signed-out homepage supports the villa backdrop", async () => {
  const home = familyEntry(new Request(origin + "/?from=bookmark"));
  assert.match(await home.text(), /<body data-family-home>/);
  assert.match(home.headers.get("content-security-policy"), /img-src 'self'/);
  assert.equal(home.headers.get("cache-control"), "private, no-store");

  const map = familyEntry(new Request(origin + "/map"));
  assert.doesNotMatch(await map.text(), /data-family-home/);
});
