import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

process.env.NODE_ENV = "production";
for (const key of ["CURSOR_APP_ID", "VERCEL", "DATABASE_URL"]) delete process.env[key];
const { lookbookApi } = await import("../server/vite-plugin.js");

test("Vite gates the map, gallery, house pages and photos before login and after logout", async t => {
  const server = await createServer({
    configFile: false, plugins: [lookbookApi()], optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  await server.listen();
  t.after(async () => {
    await server.close();
    if (globalThis.dbLocal) await (await globalThis.dbLocal).close();
  });
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  async function status(path, cookie, code) {
    const response = await fetch(origin + path, { headers: { cookie } });
    await response.body?.cancel();
    assert.equal(response.status, code, path);
  }
  async function post(path, cookie = "") {
    const response = await fetch(origin + path, {
      method: "POST", headers: { cookie, origin, "content-type": "application/json" }, body: "{}",
    });
    assert.equal(response.status, 200, await response.text());
    return response.headers.get("set-cookie").split(";")[0];
  }
  const pages = ["/", "/map", "/map/", "/property/kamari"];
  const photos = ["/photos/blue-wave/01.jpg", "/photo-variants/blue-wave/01-640.webp", "/public/photos/blue-wave/01.jpg"];
  async function locked(cookie) {
    for (const path of pages) {
      const response = await fetch(origin + path, { headers: { cookie } });
      assert.equal(response.status, 200);
      const html = await response.text();
      if (path === "/property/kamari") {
        assert.ok(html.includes(`property="og:image" content="${origin}/share/kamari/cover"`));
        assert.match(html, /property="og:title" content="Elegant Stone Villa in Kamari"/);
      } else {
        assert.ok(html.includes(`property="og:image" content="${origin}/og.jpg"`));
        assert.match(html, /property="og:title" content="Christakis Villa List"/);
      }
      assert.doesNotMatch(html, /\/photos\/|\/api\/media|\/src\/main.js/);
    }
    await status("/og.jpg", cookie, 200);
    await status("/api/properties?view=gallery", cookie, 401);
    await status("/api/media?id=private", cookie, 401);
    for (const path of photos) await status(path, cookie, 404);
    await status("/family-entry.js", cookie, 200);
  }
  await locked("");
  const villa = await fetch(origin + "/property/blue-wave?ref=chat");
  const html = await villa.text();
  assert.match(html, /property="og:title" content="Blue Wave"/);
  assert.ok(html.includes(`property="og:image" content="${origin}/share/blue-wave/cover"`));
  assert.doesNotMatch(html, /ref=chat|\/photos\/|\/api\/media|€/);
  await status("/share/blue-wave/cover", "", 200);
  await status("/share/unknown-home/cover", "", 404);
  await status("/share/blue-wave/02.jpg", "", 404);
  const owner = await post("/api/owner-session");
  for (const path of ["/map", "/property/kamari", "/api/properties?view=gallery", photos[0]]) await status(path, owner, 200);
  const signedOut = await post("/api/family-signout", owner);
  await locked(signedOut);
  await locked(owner);
});
