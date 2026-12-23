import "./styles.css";
import { createLightbox } from "./lightbox.js";
import { mapLegendHtml, renderMap } from "./map.js";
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
  ["Wind Spot", "windSpot"],
  ["Village Walk", "villageWalk"],
  ["Airport", "airport"],
  ["Orientation", "orientation"],
  ["Architecture", "architecture"],
  ["Caveats", "caveats"],
  ["Verify with Broker", "verifyWithBroker"],
];

const HEART_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20.2 4.8 13.4a4.6 4.6 0 0 1 6.5-6.5L12 7.6l.7-.7a4.6 4.6 0 0 1 6.5 6.5L12 20.2Z"/>
  </svg>
`;

const THUMB_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8.2 10.4v8.1H5.6A1.6 1.6 0 0 1 4 16.9v-4.9a1.6 1.6 0 0 1 1.6-1.6h2.6Zm0 0 2.3-5.1A2 2 0 0 1 12.3 4h.3a1.8 1.8 0 0 1 1.8 2.1L13.8 10h4.1a2 2 0 0 1 2 2.4l-1 5.2A2.4 2.4 0 0 1 16.5 20H8.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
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
  history.pushState({}, "", path);
  render();
  window.scrollTo(0, 0);
}

function header() {
  return `
    <header class="site-header">
      <a class="site-title" href="/" data-link>${escapeHtml(data.title)}</a>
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

function reactionMark(property) {
  const reaction = getReaction(property.slug);
  if (reaction === "like") return `<span class="reaction-mark is-liked">Saved</span>`;
  if (reaction === "dislike") return `<span class="reaction-mark is-passed">Passed</span>`;
  return "";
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
    >${HEART_ICON}</button>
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
    >${THUMB_ICON}</button>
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

function renderIndex() {
  document.title = data.title;
  document.body.classList.remove("is-detail");
  const cards = data.properties
    .map((property) => {
      const hero = property.photos[property.heroIndex] || property.photos[0];
      const passed = isPassed(property.slug);
      return `
        <article class="home-card ${passed ? "is-passed" : ""} ${isFavorite(property.slug) ? "is-saved" : ""}">
          <a class="home-card-link" href="/property/${escapeHtml(property.slug)}" data-link>
            <img
              class="hero-photo"
              src="${escapeHtml(hero.src)}"
              width="${hero.width || ""}"
              height="${hero.height || ""}"
              alt="${escapeHtml(hero.caption || "")}"
            />
          </a>
          <div class="home-meta">
            <div class="home-kicker-row">
              ${researchedBadge(property)}
              ${reactionMark(property)}
            </div>
            <div class="home-title-row">
              <a class="home-card-link" href="/property/${escapeHtml(property.slug)}" data-link>
                <h2 class="home-title">${escapeHtml(property.title)}</h2>
              </a>
              ${heartButton(property.slug, "heart-btn-index")}
            </div>
            <a class="home-card-link" href="/property/${escapeHtml(property.slug)}" data-link>
              <p class="location-line">${escapeHtml(property.locationLine)}</p>
              <p class="price-line">${escapeHtml(property.priceLabel)}</p>
              <p class="spec-line">${escapeHtml(property.specLine)}</p>
              <span class="view-cue">View residence <span aria-hidden="true">→</span></span>
            </a>
          </div>
        </article>
      `;
    })
    .join("");

  app.innerHTML = `${header()}<main class="home-list">${cards}</main>${footer()}`;
}

function blueprintsSection(property) {
  const plans = Array.isArray(property.blueprints) ? property.blueprints : [];
  if (!plans.length) {
    return `
      <section class="blueprints">
        <p class="section-kicker">Floor plans</p>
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
      <p class="section-kicker">Floor plans</p>
      <div class="blueprint-list">${figures}</div>
    </section>
  `;
}

function renderProperty(property) {
  document.title = `${property.title} · ${data.title}`;
  document.body.classList.add("is-detail");
  const hero = property.photos[property.heroIndex] || property.photos[0];
  const viewIndex = Number.isInteger(property.viewPhotoIndex) ? property.viewPhotoIndex : null;
  const viewPhoto = viewIndex != null ? property.photos[viewIndex] : null;
  const facts = FACT_ROWS.map(
    ([label, key]) => `
      <div class="fact">
        <dt>${escapeHtml(label)}</dt>
        <dd>${escapeHtml(property.facts[key] || "")}</dd>
      </div>
    `,
  ).join("");

  const photos = property.photos.map((photo, index) => photoFigure(photo, index)).join("");

  app.innerHTML = `
    <div class="glass-bar">
      <a class="glass-btn glass-back" href="/" data-link aria-label="Back to shortlist">${CHEVRON_ICON}</a>
      <div class="glass-actions">
        ${passButton(property.slug, "glass-btn glass-pass")}
        ${heartButton(property.slug, "glass-btn glass-heart")}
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
        <p class="section-kicker">The residence</p>
        <p class="overview-copy">${escapeHtml(property.overview)}</p>
      </section>
      ${
        viewPhoto
          ? `<section class="view-feature">
        <div class="view-copy">
          <p class="section-kicker">The View</p>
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
        <p class="section-kicker">Represented by</p>
        <p class="realtor-name">${escapeHtml(property.agency)}</p>
        <a class="listing-button" href="${escapeHtml(property.listingUrl)}" target="_blank" rel="noopener noreferrer">View full listing ↗</a>
      </section>
      <section class="facts">
        <p class="section-kicker">How it fits</p>
        <dl class="fact-list">${facts}</dl>
      </section>
      ${blueprintsSection(property)}
      <section class="map-section">
        <div class="map-wrap">
          <p class="map-label">Map</p>
          ${property.map.approximate ? `<p class="map-note">${escapeHtml(property.map.approxLabel)}</p>` : ""}
        </div>
        <div id="map"></div>
        <div class="map-wrap">${mapLegendHtml()}</div>
      </section>
      <section class="photo-stream">${photos}</section>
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
    button.setAttribute("aria-pressed", saved ? "true" : "false");
    button.setAttribute("aria-label", saved ? "Remove from saved homes" : "Save this home");
  });
  document.querySelectorAll(`[data-pass="${slug}"]`).forEach((button) => {
    button.classList.toggle("is-passed", passed);
    button.setAttribute("aria-pressed", passed ? "true" : "false");
    button.setAttribute("aria-label", passed ? "Clear pass" : "Pass on this home");
  });
}

async function applyReaction(slug, tapped) {
  const reaction = nextReaction(slug, tapped);
  await saveReaction(slug, reaction);
  const property = propertyBySlug(slug);
  if (property) {
    property.reaction = reaction;
    property.likes = reaction === "like" ? 1 : 0;
    property.dislikes = reaction === "dislike" ? 1 : 0;
  }
  if (document.body.classList.contains("is-detail")) {
    syncReactionButtons(slug);
  } else {
    render();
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
      <p class="section-kicker">Connect a Bot</p>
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
  const heart = event.target.closest("[data-heart]");
  if (heart) {
    event.preventDefault();
    event.stopPropagation();
    const slug = heart.dataset.heart;
    applyReaction(slug, "like").then(() => {
      heart.classList.remove("is-pop");
      void heart.offsetWidth;
      heart.classList.add("is-pop");
    }).catch(() => {});
    return;
  }

  const pass = event.target.closest("[data-pass]");
  if (pass) {
    event.preventDefault();
    event.stopPropagation();
    applyReaction(pass.dataset.pass, "dislike").catch(() => {});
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
  navigate(url.pathname);
});

window.addEventListener("popstate", () => {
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
