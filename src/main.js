import "./styles.css";
import { createLightbox } from "./lightbox.js";
import { mapLegendHtml, renderMap } from "./map.js";
import { listingContact } from "./data/agency-contacts.js";
import {
  getReaction,
  isFavorite,
  isPassed,
  migrateLegacyFavorites,
  nextReaction,
  rememberReactions,
  saveReaction,
} from "./reactions.js";

const app = document.getElementById("app");
const lightbox = createLightbox();
let mapInstance = null;
let data = { title: "Greece House Scout", properties: [], landmarks: {} };

const FACT_ROWS = [
  ["Wind spots", "windSpot", `<path d="M3 8h13a3 3 0 1 0-3-3M2 12h18a2 2 0 1 1-2 2M5 16h8a2.5 2.5 0 1 1-2.5 2.5"/>`],
  ["Walk to the village", "villageWalk", `<circle cx="13" cy="4" r="2"/><path d="m7 21 4-6m7 6-4-6-2-5m-6 3 3-3 3-2 4 4h4"/>`],
  ["Airport access", "airport", `<path d="m12 2 2 8 7 4v2l-7-2v5l2 2-4-1-4 1 2-2v-5l-7 2v-2l7-4 2-8Z"/>`],
  ["Orientation", "orientation", `<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>`],
  ["Architecture", "architecture", `<path d="m3 11 9-8 9 8M5 10v11h14V10M10 21v-7h4v7"/>`],
  ["Potential drawbacks", "caveats", `<path d="m12 3 10 17H2L12 3Zm0 6v4m0 3v.5"/>`],
  ["Confirm with the agent", "verifyWithBroker", `<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4v-1h6v1M9 13l2 2 4-4"/>`],
];

const HEART_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20.2 4.8 13.4a4.6 4.6 0 0 1 6.5-6.5L12 7.6l.7-.7a4.6 4.6 0 0 1 6.5 6.5L12 20.2Z"/>
  </svg>
`;

const PASS_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 5l14 14M19 5 5 19" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7"/>
  </svg>
`;

const CHEVRON_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

const BOT_ICONS = {
  compass: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m14.8 9.2-1.5 4.1-4.1 1.5 1.5-4.1 4.1-1.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  arch: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V11.2C5 7.4 8.1 4.5 12 4.5s7 2.9 7 6.7V19" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9.2 19v-5.2c0-1.6 1.2-2.8 2.8-2.8s2.8 1.2 2.8 2.8V19" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
};

const RONAN_BOT_NAME = /^(?:greece house scout|ronan(?: hussar)?(?:['’]s)?(?: (?:grok )?bot)?)$/i;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function propertyBySlug(slug) {
  return data.properties.find((property) => property.slug === slug);
}

function destroyMap() {
  if (mapInstance) {
    mapInstance.remove();
    mapInstance = null;
  }
}

function navigate(path) {
  const fromList = location.pathname === "/" && path.startsWith("/property/");
  history.pushState(fromList ? { shortlist: location.search } : {}, "", path);
  render();
  window.scrollTo(0, 0);
}

function header() {
  return `
    <header class="site-header">
      <h1><a class="site-title" href="/" data-link><img src="/favicon.svg" width="42" height="46" alt="">${escapeHtml(data.title)}</a></h1>
      <nav aria-label="Filter homes">${filterLinks()}</nav>
    </header>
  `;
}

function footer() {
  return `
    <footer class="site-footer">
      <button class="connect-bot" type="button" data-connect-bot>Connect a Bot</button>
    </footer>
  `;
}

function researchedBadge(property) {
  const bot = property.researchedBy || {};
  const botName = bot.name?.trim() || "Unknown bot";
  const isRonan = bot.icon === "ronan" || RONAN_BOT_NAME.test(botName);
  const name = isRonan ? "Ronan’s bot" : botName;
  const accent = /^#[0-9a-f]{6}$/i.test(bot.accent) ? bot.accent : "#3d7f90";
  const initials = name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const icon = isRonan
    ? `<img src="/bots/ronan.png" width="24" height="24" alt="">`
    : (Object.hasOwn(BOT_ICONS, bot.icon) ? BOT_ICONS[bot.icon] : escapeHtml(initials));
  return `
    <span class="bot-badge" style="--bot-accent: ${accent}" title="Added by ${escapeHtml(name)}">
      <span class="bot-badge-icon ${isRonan ? "bot-badge-portrait" : ""}" aria-hidden="true">${icon}</span>
      ${escapeHtml(name)}
    </span>
  `;
}

function heartButton(slug, extraClass = "") {
  const saved = isFavorite(slug);
  return `
    <button
      class="heart-btn ${extraClass} ${saved ? "is-saved" : ""}"
      type="button"
      data-heart="${escapeHtml(slug)}"
      aria-pressed="${saved ? "true" : "false"}"
      aria-label="${saved ? "Remove from saved homes" : "Save this home"}"
    >${HEART_ICON}<span>${saved ? "Saved" : "Save"}</span></button>
  `;
}

function passButton(slug, extraClass = "") {
  const passed = isPassed(slug);
  return `
    <button
      class="pass-btn ${extraClass} ${passed ? "is-passed" : ""}"
      type="button"
      data-pass="${escapeHtml(slug)}"
      aria-pressed="${passed ? "true" : "false"}"
      aria-label="${passed ? "Clear pass" : "Pass on this home"}"
    >${PASS_ICON}<span>${passed ? "Passed" : "Pass"}</span></button>
  `;
}

function photoFigure(photo, index, extraClass = "") {
  return `
    <figure class="photo-figure ${extraClass}">
      <button class="photo-button" type="button" data-photo="${index}" aria-label="${escapeHtml(photo.caption || `Open photograph ${index + 1}`)}">
        <img
          class="stream-photo"
          src="${escapeHtml(photo.src)}"
          width="${photo.width || ""}"
          height="${photo.height || ""}"
          alt="${escapeHtml(photo.caption || "")}"
          loading="${index === 0 ? "eager" : "lazy"}"
        />
      </button>
      ${photo.caption ? `<figcaption class="photo-caption">${escapeHtml(photo.caption)}</figcaption>` : ""}
    </figure>
  `;
}

const filters = [
  { id: "all", label: "All homes", matches: () => true },
  { id: "saved", label: "Saved", matches: isFavorite },
  { id: "passed", label: "Passed", matches: isPassed },
];

function currentFilter() {
  const view = new URLSearchParams(location.search).get("view");
  return filters.find((filter) => filter.id === view) || filters[0];
}

function filterLinks() {
  return filters.map(({ id, label, matches }) => {
    const count = data.properties.filter(({ slug }) => matches(slug)).length;
    return `<a href="${id === "all" ? "/" : "/?view=" + id}" data-link
      ${id === currentFilter().id ? 'aria-current="page"' : ""}>${label} <span>${count}</span></a>`;
  }).join("");
}

function gallery(property, eager) {
  const { photos, heroIndex, title } = property;
  const hero = photos[heroIndex];
  return `
    <div class="gallery" role="group" aria-label="${escapeHtml(title)} photos">
      <div class="gallery-stage">
        <button class="gallery-open" type="button" aria-label="Enlarge photo of ${escapeHtml(title)}">
          <img class="gallery-image" src="${escapeHtml(hero.src)}" alt="${escapeHtml(hero.caption || title)}" loading="${eager ? "eager" : "lazy"}">
          <span class="photo-count" aria-live="polite">${heroIndex + 1} / ${photos.length}</span>
          <svg class="expand" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>
        </button>
        ${photos.length > 1 ? `
          <button class="gallery-arrow prev" type="button" aria-label="Previous photo"></button>
          <button class="gallery-arrow next" type="button" aria-label="Next photo"></button>
        ` : ""}
      </div>
      ${photos.length > 1 ? '<div class="previews"></div>' : ""}
    </div>`;
}

function bindGallery(card) {
  const { photos, heroIndex } = propertyBySlug(card.dataset.home);
  const image = card.querySelector(".gallery-image");
  const previews = card.querySelector(".previews");
  const open = card.querySelector(".gallery-open");
  let index = heroIndex;

  function updatePreviews() {
    if (!previews) return;
    if (!previews.querySelector(`[data-preview="${index}"]`)) {
      const start = Math.min(Math.floor(index / 5) * 5, Math.max(0, photos.length - 5));
      previews.innerHTML = photos.slice(start, start + 5).map((photo, i) => `
        <button type="button" data-preview="${start + i}" aria-label="Show photo ${start + i + 1}">
          <img src="${escapeHtml(photo.src)}" loading="lazy" alt="${escapeHtml(photo.caption || "")}">
        </button>`).join("");
    }
    for (const button of previews.children) {
      button.setAttribute("aria-pressed", Number(button.dataset.preview) === index);
    }
  }

  function show(next) {
    index = (next + photos.length) % photos.length;
    image.src = photos[index].src;
    image.alt = photos[index].caption || "";
    card.querySelector(".photo-count").textContent = `${index + 1} / ${photos.length}`;
    updatePreviews();
  }

  updatePreviews();
  previews?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-preview]");
    if (button) show(Number(button.dataset.preview));
  });
  card.querySelector(".prev")?.addEventListener("click", () => show(index - 1));
  card.querySelector(".next")?.addEventListener("click", () => show(index + 1));
  open.addEventListener("click", () => lightbox.open(photos, index));
  let start;
  open.addEventListener("touchstart", (event) => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  open.addEventListener("touchend", (event) => {
    if (!start) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - start.clientX;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(end.clientY - start.clientY) * 1.5) {
      event.preventDefault();
      show(index + (dx < 0 ? 1 : -1));
    }
  });
}

function homeCard(property, index) {
  const { slug, title, area, island, priceLabel, bedrooms, bathrooms, interiorSqm, plotSqm, viewNote, note, timeline } = property;
  const href = `/property/${escapeHtml(slug)}`;
  const availability = timeline?.replace(/^turnkey$/i, "Move-in ready").replace(/^Est\.\s*(\d{4})$/i, "Expected completion $1");
  return `
    <article class="home-card" data-home="${escapeHtml(slug)}" aria-labelledby="title-${escapeHtml(slug)}">
      ${gallery(property, index === 0)}
      <div class="home-meta">
        <h2 id="title-${escapeHtml(slug)}" class="home-title${title.length > 22 ? " long" : ""}"><a href="${href}" data-link>${escapeHtml(title)}</a></h2>
        <p class="place">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>
          ${escapeHtml(area)}, ${escapeHtml(island)}
        </p>
        <p class="asking-price">${escapeHtml(priceLabel)}${availability ? `<span>${escapeHtml(availability)}</span>` : ""}</p>
        <ul class="specs">
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 19V9m20 10v-6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v3h20M4 11V5h16v6M7 11V8h4v3m2 0V8h4v3"/></svg>
            ${bedrooms} bedroom${bedrooms === 1 ? "" : "s"}</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12h20m-1 0-1 4a4 4 0 0 1-4 3H8a4 4 0 0 1-4-3l-1-4m2 0V6a3 3 0 0 1 6 0M9 6h4M7 19l-1 2m11-2 1 2"/></svg>
            ${bathrooms} bathroom${bathrooms === 1 ? "" : "s"}</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 12h6V4m5 16v-7h5"/></svg>
            ${interiorSqm.toLocaleString("en-US")} m² interior</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 13 10-7 10 7-10 7zM2 13V9m20 4V9M12 6V2m0 18v-4"/></svg>
            ${plotSqm.toLocaleString("en-US")} m² plot</li>
        </ul>
        ${viewNote ? `<p class="home-view">${escapeHtml(viewNote)}</p>` : ""}
        ${note ? `<p class="note">${escapeHtml(note)}</p>` : ""}
        <div class="home-actions">
          <a href="${href}" data-link>View home <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg></a>
          ${heartButton(slug, "index-action")}
          ${passButton(slug, "index-action")}
        </div>
        ${researchedBadge(property)}
      </div>
    </article>`;
}

function renderIndex() {
  document.title = data.title;
  document.body.classList.remove("is-detail");
  const filter = currentFilter();
  const homes = data.properties.filter(({ slug }) => filter.matches(slug));
  const empty = filter.id === "all" ? "No homes yet." :
    `No ${filter.id} homes yet. <a href="/" data-link>See all homes</a>`;
  app.innerHTML = `${header()}
    <main class="home-list">${homes.map(homeCard).join("") || `<p class="empty">${empty}</p>`}</main>
    ${footer()}`;
  app.querySelectorAll("[data-home]").forEach(bindGallery);
}

function blueprintsSection(property) {
  const plans = Array.isArray(property.blueprints) ? property.blueprints : [];
  if (!plans.length) {
    return `
      <section class="blueprints">
        <h2 class="section-heading">Floor plans</h2>
        <p class="blueprint-empty">Floor plans not published by the agency — available upon broker request.</p>
      </section>
    `;
  }
  const figures = plans
    .map(
      (plan, index) => `
        <figure class="photo-figure">
          <button class="photo-button" type="button" data-blueprint="${index}" aria-label="${escapeHtml(plan.caption || `Open floor plan ${index + 1}`)}">
            <img class="stream-photo" src="${escapeHtml(plan.src)}" alt="${escapeHtml(plan.caption || "")}" />
          </button>
          ${plan.caption ? `<figcaption class="photo-caption">${escapeHtml(plan.caption)}</figcaption>` : ""}
        </figure>
      `,
    )
    .join("");
  return `
    <section class="blueprints">
      <h2 class="section-heading">Floor plans</h2>
      <div class="blueprint-list">${figures}</div>
    </section>
  `;
}

function agentFooter(property) {
  const contact = listingContact(property);
  const agentName = contact.name || property.agency;
  const phoneHref = contact.phone?.replace(/[^+\d]/g, "");
  const emailHref = contact.email ? encodeURIComponent(contact.email).replace("%40", "@") : "";
  return `
    <footer class="agent-footer" aria-labelledby="agent-heading">
      <div class="agent-footer-inner">
        <div class="agent-identity">
          <p class="agent-footer-label">${contact.name ? "Contact the agent" : "Contact the agency"}</p>
          <h2 id="agent-heading">${escapeHtml(agentName)}</h2>
          ${contact.role ? `<p>${escapeHtml(contact.role)}</p>` : ""}
          ${contact.name ? `<p>${escapeHtml(property.agency)}</p>` : ""}
          ${contact.reference ? `<p class="agent-reference">Listing reference ${escapeHtml(contact.reference)}</p>` : ""}
        </div>
        <div class="agent-contact">
          ${phoneHref ? `<a class="contact-line" href="tel:${escapeHtml(phoneHref)}"><span>${escapeHtml(contact.phoneLabel)}</span><strong>${escapeHtml(contact.phone)}</strong></a>` : ""}
          ${emailHref ? `<a class="contact-line" href="mailto:${escapeHtml(emailHref)}"><span>${escapeHtml(contact.emailLabel)}</span><strong>${escapeHtml(contact.email)}</strong></a>` : ""}
          <div class="agent-links">
            <a class="listing-button" href="${escapeHtml(property.listingUrl)}" target="_blank" rel="noopener noreferrer">View original listing ↗</a>
            ${contact.contactUrl ? `<a class="agency-link" href="${escapeHtml(contact.contactUrl)}" target="_blank" rel="noopener noreferrer">Agency contact page ↗</a>` : ""}
          </div>
          ${!phoneHref && !emailHref && !contact.contactUrl ? `<p class="agent-reference">Contact details are available on the original listing.</p>` : ""}
        </div>
      </div>
    </footer>`;
}

function renderProperty(property) {
  document.title = `${property.title} · ${data.title}`;
  document.body.classList.add("is-detail");
  const hero = property.photos[property.heroIndex] || property.photos[0];
  const viewIndex = Number.isInteger(property.viewPhotoIndex) ? property.viewPhotoIndex : null;
  const viewPhoto = viewIndex != null ? property.photos[viewIndex] : null;
  const facts = FACT_ROWS.filter(([, key]) => property.facts?.[key]).map(
    ([label, key, icon]) => `
      <div class="fact fact-${key}">
        <dt><span class="fact-icon"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span>${escapeHtml(label)}</dt>
        <dd>${escapeHtml(property.facts[key])}</dd>
      </div>
    `,
  ).join("");

  const photos = property.photos.map((photo, index) => photoFigure(photo, index)).join("");

  app.innerHTML = `
    <div class="detail-bar">
      <a class="detail-btn detail-back" href="/${escapeHtml(history.state?.shortlist || "")}" data-link aria-label="Back to shortlist">${CHEVRON_ICON}</a>
      <div class="detail-actions">
        ${passButton(property.slug, "detail-btn")}
        ${heartButton(property.slug, "detail-btn")}
      </div>
    </div>
    <article>
      <div class="detail-header">
        <div class="detail-meta detail-meta-flush">
          ${researchedBadge(property)}
          <h1 class="detail-title">${escapeHtml(property.title)}</h1>
          <p class="location-line">${escapeHtml(property.locationLine)}</p>
          <p class="price-line">${escapeHtml(property.priceLabel)}</p>
          <p class="spec-line">${escapeHtml(property.specLine)}</p>
          ${property.note ? `<p class="note">${escapeHtml(property.note)}</p>` : ""}
        </div>
      </div>
      <button class="photo-button detail-hero" type="button" data-photo="${property.heroIndex}" aria-label="Open hero photograph">
        <img
          class="hero-photo"
          src="${escapeHtml(hero.src)}"
          width="${hero.width || ""}"
          height="${hero.height || ""}"
          alt="${escapeHtml(hero.caption || "")}"
        />
      </button>
      ${hero.caption ? `<p class="photo-caption detail-hero-caption">${escapeHtml(hero.caption)}</p>` : ""}
      <section class="overview">
        <h2 class="section-heading">The residence</h2>
        <p class="overview-copy">${escapeHtml(property.overview)}</p>
      </section>
      ${
        viewPhoto
          ? `<section class="view-feature">
        <div class="view-copy">
          <h2 class="section-heading">The view</h2>
          ${property.viewNote ? `<p class="view-note">${escapeHtml(property.viewNote)}</p>` : ""}
        </div>
        <button class="photo-button view-photo" type="button" data-photo="${viewIndex}" aria-label="Open the view photograph">
          <img
            class="stream-photo"
            src="${escapeHtml(viewPhoto.src)}"
            width="${viewPhoto.width || ""}"
            height="${viewPhoto.height || ""}"
            alt="${escapeHtml(viewPhoto.caption || "")}"
          />
        </button>
        ${viewPhoto.caption ? `<p class="photo-caption view-caption">${escapeHtml(viewPhoto.caption)}</p>` : ""}
      </section>`
          : ""
      }
      <section class="realtor">
        <h2 class="section-heading">Represented by</h2>
        <p class="realtor-name">${escapeHtml(property.agency)}</p>
        <a class="listing-button" href="${escapeHtml(property.listingUrl)}" target="_blank" rel="noopener noreferrer">View full listing ↗</a>
      </section>
      <section class="facts">
        <h2 class="section-heading">How it fits</h2>
        <dl class="fact-list">${facts}</dl>
      </section>
      ${blueprintsSection(property)}
      <section class="map-section">
        <div class="map-wrap">
          <h2 class="section-heading">Map</h2>
          ${property.map.approximate ? `<p class="map-note">${escapeHtml(property.map.approxLabel)}</p>` : ""}
        </div>
        <div id="map"></div>
        <div class="map-wrap">${mapLegendHtml()}</div>
      </section>
      <section class="photo-stream">${photos}</section>
      ${agentFooter(property)}
    </article>
  `;

  const mapEl = document.getElementById("map");
  mapInstance = renderMap(mapEl, property, data.landmarks[property.map.island] || []);

  app.querySelectorAll("[data-photo]").forEach((button) => {
    button.addEventListener("click", () => {
      lightbox.open(property.photos, Number(button.dataset.photo));
    });
  });
  app.querySelectorAll("[data-blueprint]").forEach((button) => {
    button.addEventListener("click", () => {
      lightbox.open(property.blueprints, Number(button.dataset.blueprint));
    });
  });
}

function renderMissing() {
  document.title = data.title;
  document.body.classList.remove("is-detail");
  app.innerHTML = `${header()}<p class="empty">This home is not in the shortlist.</p>${footer()}`;
}

function syncReactionButtons(slug) {
  const saved = isFavorite(slug);
  const passed = isPassed(slug);
  document.querySelectorAll(`[data-heart="${slug}"]`).forEach((button) => {
    button.classList.toggle("is-saved", saved);
    button.querySelector("span").textContent = saved ? "Saved" : "Save";
    button.setAttribute("aria-pressed", saved ? "true" : "false");
    button.setAttribute("aria-label", saved ? "Remove from saved homes" : "Save this home");
  });
  document.querySelectorAll(`[data-pass="${slug}"]`).forEach((button) => {
    button.classList.toggle("is-passed", passed);
    button.querySelector("span").textContent = passed ? "Passed" : "Pass";
    button.setAttribute("aria-pressed", passed ? "true" : "false");
    button.setAttribute("aria-label", passed ? "Clear pass" : "Pass on this home");
  });
}

async function applyReaction(slug, tapped) {
  const buttons = app.querySelectorAll(`[data-heart="${slug}"], [data-pass="${slug}"]`);
  buttons.forEach((button) => { button.disabled = true; });
  app.querySelector(".reaction-error")?.remove();
  try {
    await saveReaction(slug, nextReaction(slug, tapped));
    syncReactionButtons(slug);
    const nav = app.querySelector(".site-header nav");
    if (nav) {
      if (!currentFilter().matches(slug)) {
        renderIndex();
        app.querySelector('[aria-current="page"]').focus({ preventScroll: true });
      } else {
        nav.innerHTML = filterLinks();
      }
    }
  } catch {
    const message = document.createElement("p");
    message.className = "reaction-error";
    message.setAttribute("role", "alert");
    message.textContent = "Couldn’t save that change. Please try again.";
    app.append(message);
    setTimeout(() => message.remove(), 6000);
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

function render() {
  destroyMap();
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") {
    renderIndex();
    return;
  }
  const match = path.match(/^\/property\/([^/]+)$/);
  if (match) {
    const property = propertyBySlug(decodeURIComponent(match[1]));
    if (property) {
      renderProperty(property);
      return;
    }
  }
  renderMissing();
}

async function openConnectBot() {
  const existing = document.querySelector(".connect-modal");
  if (existing) existing.remove();
  const modal = document.createElement("div");
  modal.className = "connect-modal";
  modal.innerHTML = `
    <div class="connect-card" role="dialog" aria-modal="true" aria-label="Connect a Bot">
      <button class="connect-close" type="button" aria-label="Close">×</button>
      <h2 class="section-heading">Connect a Bot</h2>
      <p class="connect-copy">Loading the submission details…</p>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector(".connect-close").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.remove();
  });
  try {
    const response = await fetch("/api/integration");
    const info = await response.json();
    modal.querySelector(".connect-copy").outerHTML = `
      <p class="connect-copy">POST a property to <code>${escapeHtml(info.post)}</code> with <code>Authorization: Bearer</code> and the ingest token from App Secrets.</p>
      <p class="connect-copy">${escapeHtml(info.note)}</p>
      <pre class="connect-schema">${escapeHtml(JSON.stringify(info.schema, null, 2))}</pre>
    `;
  } catch {
    modal.querySelector(".connect-copy").textContent = "The integration details could not be loaded.";
  }
}

document.addEventListener("click", (event) => {
  const reaction = event.target.closest("[data-heart], [data-pass]");
  if (reaction) {
    const { heart, pass } = reaction.dataset;
    applyReaction(heart || pass, heart ? "like" : "dislike");
    return;
  }

  const connect = event.target.closest("[data-connect-bot]");
  if (connect) {
    openConnectBot();
    return;
  }

  const link = event.target.closest("[data-link]");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href, window.location.origin);
  if (url.origin !== window.location.origin) return;
  event.preventDefault();
  if (link.classList.contains("detail-back") && history.state?.shortlist != null) {
    history.back();
    return;
  }
  navigate(url.pathname + url.search);
});

window.addEventListener("popstate", () => {
  if (lightbox.isOpen()) lightbox.close();
  render();
});

async function boot() {
  app.innerHTML = `<p class="empty">Loading the shortlist…</p>`;
  try {
    const response = await fetch("/api/properties");
    if (!response.ok) throw new Error("load failed");
    data = await response.json();
    rememberReactions(data.properties);
    await migrateLegacyFavorites(data.properties);
    rememberReactions(
      data.properties.map((property) => ({
        ...property,
        reaction: getReaction(property.slug),
      })),
    );
    render();
  } catch {
    app.innerHTML = `<p class="empty">The shortlist could not be loaded.</p>`;
  }
}

boot();
