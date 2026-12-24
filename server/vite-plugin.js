import { existsSync } from "node:fs";
import { handleApi } from "./router.js";

async function readRequest(req) {
  const host = req.headers.host || "127.0.0.1";
  const url = `http://${host}${req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    headers.set(key, Array.isArray(value) ? value.join(",") : value);
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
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

function apiMiddleware() {
  return async (req, res, next) => {
    if (!req.url?.startsWith("/api/")) {
      next();
      return;
    }
    // PGlite requires exclusive access. Keep existing primary preview data in place.
    const port = req.socket.localPort;
    if (port) process.env.PGLITE_DIR ??= port === 4173 && existsSync(".pglite") ? ".pglite" : `.pglite-${port}`;
    try {
      const response = await handleApi(await readRequest(req));
      await writeResponse(res, response);
    } catch (error) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "server error" }));
    }
  };
}

export function lookbookApi() {
  return {
    name: "lookbook-api",
    configureServer(server) {
      server.middlewares.use(apiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware());
    },
  };
}
