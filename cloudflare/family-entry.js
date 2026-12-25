import { escapeHtml } from "../src/html.js";
import { propertySlugFromPath } from "../server/property-page.js";

export const ENTRY_ASSETS = new Set(["/og.jpg", "/family-entry.css", "/family-entry.js", "/family-request.js", "/favicon.svg", "/welcome-villa.webp"]);

export function isFamilyPage(pathname) {
  return isFamilyHome(pathname) || pathname === "/map" || pathname === "/map/";
}

export function signInDestination(path) {
  const slug = propertySlugFromPath(path);
  if (slug) return `/property/${slug}`;
  return path === "/map" || path === "/map/" ? "/map" : "/";
}

export function ownerSignInUrl(destination) {
  return destination === "/" ? "/owner" : `/owner?return_to=${encodeURIComponent(destination)}`;
}

export function isFamilyHome(pathname) {
  return pathname === "/" || pathname === "/index.html";
}

function page({ origin, ownerUrl, home, previewOwner, preview, destination }) {
  const title = escapeHtml(preview?.title || "Christakis Villa List");
  const cover = preview?.cover;
  const image = cover ? `${origin}/share/${propertySlugFromPath(destination)}/cover` : `${origin}/og.jpg`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="A quiet lookbook of shortlisted homes in Greece.">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Christakis Villa List">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="A quiet lookbook of shortlisted homes in Greece.">
  ${preview ? `<link rel="canonical" href="${origin}${destination}"><meta property="og:url" content="${origin}${destination}">` : ""}
  <meta property="og:image" content="${image}">
  <meta property="og:image:alt" content="${title}">
  ${cover ? "" : `<meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">`}
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/family-entry.css">
  <script src="/family-request.js" defer></script>
  <script src="/family-entry.js" defer></script>
</head>
<body${home ? ' data-family-home' : ''}>
  <main>
    <h1>Greek Villas</h1>
    <section id="locked" hidden>
      <p>This list is private. Request the link from Ronan :)</p>
      <form data-family-request>
        <label>Your name <input name="name" required maxlength="50" autocomplete="name" autocapitalize="words"></label>
        <label>Phone number <input type="tel" name="phone" required maxlength="40" autocomplete="tel" placeholder="(201) 555-0123"></label>
        <p role="alert"></p>
        <p role="status"></p>
        <button type="submit">Request access</button>
      </form>
    </section>
    <form data-family-join hidden>
      <p>You’re invited to the family shortlist.</p>
      <label data-invitation-field hidden>Invite link <input type="url" name="inviteLink" required disabled autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <label>What’s your name? <input name="name" maxlength="50" autocomplete="name" autocapitalize="words"></label>
      <p role="alert"></p>
      <button type="submit">Join with your name</button>
      <button type="submit" data-join-guest formnovalidate hidden>Continue as guest</button>
      <p data-request-new-invitation hidden><a href="/">Request a new invite</a></p>
    </form>
    <p class="owner-entry"><a id="owner-sign-in" href="${ownerUrl}"${previewOwner ? ' data-preview-owner' : ''}>Owner sign-in</a></p>
    ${previewOwner ? '<p role="alert" id="owner-sign-in-error"></p>' : ''}
  </main>
</body>
</html>`;
}

export function familyEntry(request, { previewOwner = false, preview } = {}) {
  const { origin, pathname } = new URL(request.url);
  const destination = signInDestination(pathname);
  const home = isFamilyHome(pathname);
  return new Response(request.method === "HEAD" ? null : page({
    origin, ownerUrl: ownerSignInUrl(destination), home, previewOwner, preview, destination,
  }), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; ${home ? "img-src 'self'; " : ""}base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
