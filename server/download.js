import { lookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";

function mediaError(message) {
  return Object.assign(new Error(message), { status: 422, code: "invalid_media" });
}

function publicAddress(address) {
  return ipaddr.process(address).range() === "unicast";
}

// Resolve and validate the addresses actually used by the connection. This
// prevents supplied photo URLs or redirects from reaching internal services.
function publicLookup(hostname, options, callback) {
  lookup(hostname, { all: true, family: options.family || 0 }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
      return callback(mediaError("Photo URL must resolve to a public address."));
    }
    if (options.all) return callback(null, addresses);
    const { address, family } = addresses[0];
    callback(null, address, family);
  });
}

export function downloadOnce(url, signal, maxBytes) {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      lookup: publicLookup,
      signal,
      agent: false,
      headers: { accept: "image/jpeg,image/png,image/webp", "user-agent": "GreeceHouseScout/1.0" },
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.destroy();
        resolve({ redirect: response.headers.location });
        return;
      }
      if (response.statusCode !== 200 || Number(response.headers["content-length"]) > maxBytes) {
        response.destroy();
        reject(mediaError("Photo URL is unavailable or exceeds the download limit."));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy(mediaError("Photo exceeds the download limit."));
        } else {
          chunks.push(chunk);
        }
      });
      response.on("end", () => resolve({ bytes: Buffer.concat(chunks) }));
      response.on("error", reject);
      response.on("aborted", () => reject(mediaError("Photo download was interrupted.")));
    });
    request.on("error", reject);
    request.end();
  });
}
