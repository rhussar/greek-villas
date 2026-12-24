import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { ENTRY_ASSETS, familyEntry, isFamilyPage } from "../cloudflare/family-entry.js";
import { viewerAccess } from "./access.js";
import { handleApi } from "./router.js";
import { coverSlug, propertyPageSlug, propertyPreview, renderCover, renderPropertyPage } from "./property-page.js";

function readRequest(req) {
  const host = req.headers.host || "127.0.0.1";
  const url = `http://${host}${req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    headers.set(key, Array.isArray(value) ? value.join(",") : value);
  }
  const body = req.method === "GET" || req.method === "HEAD" ? undefined :
    Readable.toWeb(Readable.from(req.iterator({ destroyOnReturn: false })));
  return new Request(url, {
    method: req.method,
    headers,
    body,
    duplex: body ? "half" : undefined,
  });
}

async function writeResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  res.end(buffer);
}

function lookbookMiddleware(loadShell) {
  return async (req, res, next) => {
    const pathname = req.url?.split("?")[0];
    if (ENTRY_ASSETS.has(pathname) && ["GET", "HEAD"].includes(req.method)) return next();
    // PGlite requires exclusive access. Keep existing primary preview data in place.
    const port = req.socket.localPort;
    if (port) process.env.PGLITE_DIR ??= port === 4173 && existsSync(".pglite") ? ".pglite" : `.pglite-${port}`;
    try {
      const request = readRequest(req);
      if (!pathname.startsWith("/api/")) {
        const cover = coverSlug(request, pathname);
        if (cover) {
          const response = await renderCover(request, cover, async path => {
            const file = resolve("public", path.slice(1));
            if (!existsSync(file)) return new Response(null, { status: 404 });
            const type = path.endsWith(".webp") ? "webp" : path.endsWith(".png") ? "png" : "jpeg";
            return new Response(await readFile(file), { headers: { "content-type": "image/" + type } });
          });
          return await writeResponse(res, response);
        }
        const slug = propertyPageSlug(req, pathname);
        const access = await viewerAccess(request, { requireFamilyAccess: true });
        if (!access.family && !access.scout) {
          const page = slug || (["GET", "HEAD"].includes(req.method) && isFamilyPage(pathname));
          return await writeResponse(res, page
            ? familyEntry(request, { preview: slug ? await propertyPreview(slug) : null, previewOwner: access.ownerIdentity?.simulated === true })
            : new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } }));
        }
        if (slug) return await writeResponse(res, await renderPropertyPage(request, slug, loadShell(req.url)));
        res.setHeader("cache-control", "private, no-store");
        return next();
      }
      const response = await handleApi(request, {
        requireFamilyAccess: true,
        notifyFamilyAccess: async () => {},
        previewNotifications: true,
      });
      if (response.headers.get("content-type")?.startsWith("image/")) response.headers.set("cache-control", "private, no-store");
      await writeResponse(res, response);
    } catch (error) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "server error" }));
    }
  };
}

export function lookbookApi() {
  async function htmlShell(file, transform = html => html) {
    const html = await transform(await readFile(file, "utf8"));
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  return {
    name: "lookbook-api",
    configureServer(server) {
      server.middlewares.use(lookbookMiddleware(url => htmlShell(resolve(server.config.root, "index.html"),
        html => server.transformIndexHtml(url, html))));
    },
    configurePreviewServer(server) {
      server.middlewares.use(lookbookMiddleware(() => htmlShell(resolve(server.config.root, server.config.build.outDir, "index.html"))));
    },
  };
}
