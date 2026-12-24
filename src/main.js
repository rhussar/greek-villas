import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/stix-two-text/400.css";
import "./styles.css";
import { hasCoordinates, pointInPolygon, readCoordinates } from "./geo.js";
import { distanceText } from "./distances.js";
import { escapeHtml } from "./html.js";
import { mapLegendHtml } from "./map-legend.js";
import { avatar, openProfiles, profileButton, selectedProfile, openFamilyAccess, invitationFromLocation } from "./profiles.js";
import { createLightbox } from "./lightbox.js";
import { photoAiLabelHtml, photoCaptionHtml, photoCaptionText, photoOpenLabel } from "./photo-captions.js";
import { BLUEPRINT_SIZES, DETAIL_HERO_SIZES, GALLERY_SIZES, PREVIEW_SIZES, photoSrcset, responsivePhotoAttrs } from "./photo-sizes.js";
import { listingContact } from "./data/agency-contacts.js";
import { openBotSettings } from "./bot-settings.js";
import { bindCurrencyPrices, currencyPriceHtml } from "./currency-price.js";
import { bindHomeFilter, filterMenuHtml } from "./filter-dropdown.js";
import {
  getComment,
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
const mobileHeader = window.matchMedia("(max-width: 560px)");
let mapInstance = null;
let mapObserver = null;
let scoutMap = null;
let mapBoundary = null;
let mapSelectedSlug = null;
let mapDrawMode = false;
let mapMobileView = "map";
let sidebarOpen = true;
let currentProfile;
let pendingInvitation;
let familyRevision = 0;
let headerScrollTop = 0;
let data = { title: "Greece House Scout", properties: [], landmarks: {}, access: {} };
const nearbyBySlug = new Map();
const nearbyInflight = new Map();

const FACT_ROWS = [
  ["Wind Spot", "windSpot"],
  ["Village Walk", "villageWalk"],
  ["Airport", "airport"],
  ["Orientation", "orientation"],
  ["Architecture", "architecture"],
  ["Caveats", "caveats"],
  ["Verify with Broker", "verifyWithBroker"],
];

const THUMB_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M7 10v11H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4Z"/>
    <path d="M7 10l3.5-4.2L12 2h.8A2.7 2.7 0 0 1 15.5 5L15 9h4.6a2.4 2.4 0 0 1 2.35 2.89l-1.5 7.2A2.4 2.4 0 0 1 18.1 21H7"/>
  </svg>
`;

const BOT_ICONS = {
  compass: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m14.8 9.2-1.5 4.1-4.1 1.5 1.5-4.1 4.1-1.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  arch: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V11.2C5 7.4 8.1 4.5 12 4.5s7 2.9 7 6.7V19" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9.2 19v-5.2c0-1.6 1.2-2.8 2.8-2.8s2.8 1.2 2.8 2.8V19" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
};

const RONAN_BOT_NAME = /^(?:greece house scout|ronan(?: hussar)?(?:['’]s)?(?: (?:grok )?bot)?)$/i;
const DAD_BOT_NAME = /^greek villas\s*[-–—]\s*dad$/i;

function propertyBySlug(slug) {
  return data.properties.find((property) => property.slug === slug);
}

function destroyMap() {
  scoutMap?.destroy();
  scoutMap = null;
  mapObserver?.disconnect();
  mapObserver = null;
  if (mapInstance) {
    mapInstance.remove();
    mapInstance = null;
  }
}

function navigate(path) {
  const fromList = ["/", "/map"].includes(location.pathname) && path.startsWith("/property/");
  history.pushState(fromList ? { shortlist: location.pathname + location.search } : {}, "", path);
  render();
  window.scrollTo(0, 0);
  resetHeaderScroll();
}

function resetHeaderScroll() {
  app.classList.remove("header-hidden");
  headerScrollTop = window.scrollY;
}

function updateHeaderOnScroll() {
  if (!mobileHeader.matches) return;
  const header = app.querySelector("[data-scroll-header]");
  const bottom = document.documentElement.scrollHeight - window.innerHeight;
  const top = Math.max(0, Math.min(window.scrollY, bottom));
  if (!header || top <= header.offsetHeight) {
    app.classList.remove("header-hidden");
  } else {
    if (Math.abs(top - headerScrollTop) < 6) return;
    app.classList.toggle("header-hidden", top > headerScrollTop);
  }
  headerScrollTop = top;
}

function header(onMap = false) {
  const filter = currentFilter();
  const query = filter.id === "all" ? "" : `?view=${filter.id}`;
  return `
    <header class="site-header"${onMap ? "" : " data-scroll-header"}>
      <h1><a class="site-title" href="/" data-link>${escapeHtml(data.title)}</a></h1>
      <div class="header-controls">
        <div class="view-switch ui-glass ui-overlay" role="group" aria-label="Home view">
          <a class="ui-button ${onMap ? "ui-quiet" : "ui-primary"}" href="/${query}" data-link ${onMap ? "" : 'aria-current="page"'}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/></svg>
            List
          </a>
          <a class="ui-button ${onMap ? "ui-primary" : "ui-quiet"}" href="/map${query}" data-link ${onMap ? 'aria-current="page"' : ""}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15"/></svg>
            Map
          </a>
        </div>
        ${data.access.family ? `<nav aria-label="Home filters">${filterDropdown()}</nav>` : ""}
        ${familyControl()}
      </div>
    </header>
  `;
}

function familyControl() {
  return data.access.family
    ? profileButton(currentProfile)
    : '<button class="family-access-control ui-button ui-glass" type="button" data-family-access>Sign in</button>';
}

function footer() {
  return `
    <footer class="site-footer">
      <button class="connect-bot ui-button ui-quiet" type="button" data-bot-settings aria-haspopup="dialog">Bot settings</button>
    </footer>
  `;
}

function researchedBadge(property) {
  if (!data.access.family) return "";
  const bot = property.researchedBy || {};
  const botName = bot.name?.trim() || "Unknown bot";
  const isDad = DAD_BOT_NAME.test(botName);
  const isRonan = !isDad && (bot.icon === "ronan" || RONAN_BOT_NAME.test(botName));
  const portrait = isDad ? "/api/bot-avatar?bot=dad" : isRonan ? "/api/bot-avatar" : null;
  const name = isRonan ? "Ronan’s bot" : botName;
  const accent = /^#[0-9a-f]{6}$/i.test(bot.accent) ? bot.accent : "#3d7f90";
  const icon = portrait
    ? `<img src="${portrait}" width="24" height="24" loading="lazy" decoding="async" alt="">`
    : (Object.hasOwn(BOT_ICONS, bot.icon) ? BOT_ICONS[bot.icon] : BOT_ICONS.compass);
  return `<button type="button" class="bot-badge ui-button" data-bot-settings style="--bot-accent: ${accent}" aria-haspopup="dialog" aria-label="Bot settings, added by ${escapeHtml(name)}" title="Bot settings · Added by ${escapeHtml(name)}">
      <span class="bot-badge-icon ${portrait ? "bot-badge-portrait" : ""}" aria-hidden="true">${icon}</span>
    </button>`;
}

function familyVotes(property) {
  if (!data.access.family) return "";
  const rows = property.votes.map(({ profile, reaction, comment }) => {
    const label = reaction === "like" ? "Liked" : "Passed";
    return `<div class="family-vote${comment ? " has-note" : ""}">
      <span class="portrait" role="img" title="${label}" aria-label="${label}">
        ${avatar(profile)}<span class="mark ${reaction}">${THUMB_ICON}</span>
      </span>
      <span class="words">${escapeHtml(profile.name)}${comment ? `<span>${escapeHtml(comment)}</span>` : ""}</span>
    </div>`;
  }).join("");
  return `<div class="family-votes" data-family="${escapeHtml(property.slug)}">${rows}</div>`;
}

function updateFamily(slug) {
  const el = app.querySelector(`[data-family="${slug}"]`);
  if (el) el.outerHTML = familyVotes(propertyBySlug(slug));
}

function switchProfile(profile) {
  familyRevision++;
  currentProfile = profile;
  const profiles = new Map(data.profiles.map(p => [p.id, p]));
  for (const home of data.properties) {
    for (const vote of home.votes) vote.profile = profiles.get(vote.profile.id) ?? vote.profile;
  }
  rememberReactions(data.properties, profile.id);
  render();
  app.querySelector(".profile-button")?.focus({ preventScroll: true });
}

function voteTitle(vote, active) {
  if (vote === "like") return active ? "Remove from saved homes" : "Save this home";
  return active ? "Clear pass" : "Pass on this home";
}

function voteButtons(slug, className) {
  const reaction = getReaction(slug);
  const buttons = ["like", "dislike"].map((vote) => {
    const active = reaction === vote;
    const title = currentProfile ? voteTitle(vote, active) :
      vote === "like" ? "Join family to save this home" : "Join family to pass on this home";
    return `
      <button class="vote-btn ${className} ui-button ui-glass ui-overlay" type="button"
        data-vote="${vote}" data-slug="${escapeHtml(slug)}"
        ${currentProfile ? `aria-pressed="${active}"` : 'data-family-access aria-haspopup="dialog"'}
        aria-label="${title}" title="${title}"
      >${THUMB_ICON}</button>`;
  }).join("");
  if (!currentProfile) return buttons;
  const hasComment = Boolean(getComment(slug));
  const label = hasComment ? "Edit comment" : "Add comment";
  return `${buttons}
    <button type="button" class="comment-btn ${className} ui-button ui-glass ui-overlay${hasComment ? " has-comment" : ""}" data-comment="${escapeHtml(slug)}"
      aria-label="${label}" title="${label}" aria-haspopup="dialog" ${reaction ? "" : "hidden"}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
        <path d="M7 4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-7l-6 3v-4.5A4 4 0 0 1 3 14V8a4 4 0 0 1 4-4Z"/>
        <path d="M8 9h8m-8 4h5"/>
      </svg>
    </button>`;
}

function syncCommentButton(button) {
  const slug = button.dataset.comment;
  const hasComment = Boolean(getComment(slug));
  button.hidden = !getReaction(slug);
  button.title = hasComment ? "Edit comment" : "Add comment";
  button.setAttribute("aria-label", button.title);
  button.classList.toggle("has-comment", hasComment);
}

function openComment(button) {
  const slug = button.dataset.comment;
  const vote = getReaction(slug);
  const original = getComment(slug);
  const dialog = document.createElement("dialog");
  dialog.className = "comment-dialog";
  dialog.setAttribute("aria-labelledby", "comment-prompt");
  dialog.innerHTML = `
    <form>
      <p>${escapeHtml(propertyBySlug(slug).title)}</p>
      <label id="comment-prompt" for="comment-text">${vote === "like" ? "What did you like?" : "What didn’t work for you?"}</label>
      <textarea id="comment-text" maxlength="500" rows="3" autocapitalize="sentences" autofocus placeholder="Add a comment"></textarea>
      <p role="alert"></p>
      <div><button type="button" class="ui-button ui-quiet">Cancel</button><button type="submit" class="ui-button ui-primary" disabled>Save</button></div>
    </form>`;
  const form = dialog.querySelector("form");
  const input = form.querySelector("textarea");
  const submit = form.querySelector('[type="submit"]');
  input.value = original;
  input.oninput = () => {
    submit.disabled = input.value.trim() === original;
    submit.textContent = original && !input.value.trim() ? "Remove comment" : "Save";
  };
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.onclick = (event) => { if (event.target === dialog) dialog.close(); };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const label = submit.textContent;
    submit.disabled = input.readOnly = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Saving…";
    try {
      familyRevision++;
      await saveReaction(slug, vote, input.value.trim());
      syncCommentButton(button);
      updateFamily(slug);
      dialog.close();
    } catch (error) {
      form.querySelector('[role="alert"]').textContent = error.status === 409
        ? "The vote changed. Refresh the page before commenting."
        : "Couldn’t save your comment. Please try again.";
      submit.disabled = input.readOnly = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = label;
    }
  };
  app.append(dialog);
  dialog.showModal();
}

async function loadNearby(slug, { refresh = false } = {}) {
  const cached = nearbyBySlug.get(slug);
  if (!refresh && cached?.status === "ok") {
    return cached;
  }
  if (nearbyInflight.has(slug)) return nearbyInflight.get(slug);
  const task = (async () => {
    try {
      const params = new URLSearchParams({ slug, nearby: "1" });
      if (refresh) params.set("refresh", "1");
      const response = await fetch(`/api/properties?${params}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "nearby failed");
      nearbyBySlug.set(slug, payload);
    } catch {
      nearbyBySlug.set(slug, {
        status: "unavailable",
        nearby: cached?.nearby || null,
      });
    }
    return nearbyBySlug.get(slug);
  })().finally(() => {
    nearbyInflight.delete(slug);
  });
  nearbyInflight.set(slug, task);
  return task;
}

function photoFigure(photo, index, extraClass = "") {
  return `
    <figure class="photo-figure ${extraClass}">
      <button class="photo-button" type="button" data-photo="${index}" aria-label="${photoOpenLabel(photo, photoCaptionText(photo) || `Open photograph ${index + 1}`)}">
        <img
          class="stream-photo"
          ${responsivePhotoAttrs(photo, "100vw")}
          width="${photo.width || ""}"
          height="${photo.height || ""}"
          alt="${escapeHtml(photoCaptionText(photo))}"
          loading="lazy" decoding="async"
        />
        ${photoAiLabelHtml(photo)}
      </button>
      ${photoCaptionText(photo) ? `<figcaption class="photo-caption">${photoCaptionHtml(photo)}</figcaption>` : ""}
    </figure>
  `;
}

const filters = [
  { id: "all", label: "All homes", matches: () => true },
  { id: "new", label: "New", matches: (slug) => getReaction(slug) === null, empty: "No homes left to vote on." },
  { id: "saved", label: "Saved", matches: isFavorite },
  { id: "passed", label: "Passed", matches: isPassed },
];

function currentFilter() {
  if (!data.access.family) return filters[0];
  const view = new URLSearchParams(location.search).get("view");
  return filters.find((filter) => filter.id === view) || filters[0];
}

function filterDropdown() {
  const options = filters.map(({ id, label, matches }) => ({
    id, label, count: data.properties.filter(({ slug }) => matches(slug)).length,
  }));
  return filterMenuHtml(options, currentFilter().id);
}

function gallery(property, eager) {
  const { photos, heroIndex, title } = property;
  const hero = photos[heroIndex];
  return `
    <div class="gallery" role="group" aria-label="${escapeHtml(title)} photos">
      <div class="gallery-stage">
        <button class="gallery-open" type="button" aria-label="Enlarge photo of ${escapeHtml(title)}">
          <img class="gallery-image" ${responsivePhotoAttrs(hero, GALLERY_SIZES)} alt="${escapeHtml(photoCaptionText(hero) || title)}" loading="${eager ? "eager" : "lazy"}" ${eager ? 'fetchpriority="high"' : 'decoding="async"'}>
          <span class="photo-count ui-glass ui-overlay" aria-live="polite">${heroIndex + 1} / ${photos.length}</span>
        </button>
        ${photos.length > 1 ? `
          <button class="gallery-arrow prev ui-button ui-glass ui-overlay" type="button" aria-label="Previous photo" title="Previous photo"></button>
          <button class="gallery-arrow next ui-button ui-glass ui-overlay" type="button" aria-label="Next photo" title="Next photo"></button>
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
          <img ${responsivePhotoAttrs(photo, PREVIEW_SIZES)} loading="lazy" decoding="async" alt="${escapeHtml(photoCaptionText(photo))}">
        </button>`).join("");
    }
    for (const button of previews.children) {
      button.setAttribute("aria-pressed", Number(button.dataset.preview) === index);
    }
  }

  function show(next) {
    index = (next + photos.length) % photos.length;
    const srcset = photoSrcset(photos[index]);
    if (srcset) {
      image.sizes = GALLERY_SIZES;
      image.srcset = srcset;
    } else {
      image.removeAttribute("srcset");
      image.removeAttribute("sizes");
    }
    image.src = photos[index].src;
    image.alt = photoCaptionText(photos[index]);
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
  }, { passive: false });
}

function propertyLocation(property) {
  const { area, island } = property;
  return `<p class="place">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>
      ${escapeHtml(area)}, ${escapeHtml(island)}
    </p>`;
}

function propertyPriceAndSpecs(property, { showTimeline = false } = {}) {
  const { bedrooms, bathrooms, interiorSqm, plotSqm, timeline } = property;
  const availability = timeline?.replace(/^turnkey$/i, "Move-in ready").replace(/^Est\.\s*(\d{4})$/i, "Expected completion $1");
  return `<p class="asking-price">${currencyPriceHtml(property)}${showTimeline && availability ? `<span class="availability-label">${escapeHtml(availability)}</span>` : ""}</p>
        <ul class="specs">
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 19V9m20 10v-6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v3h20M4 11V5h16v6M7 11V8h4v3m2 0V8h4v3"/></svg>
            ${bedrooms} bedroom${bedrooms === 1 ? "" : "s"}</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12h20m-1 0-1 4a4 4 0 0 1-4 3H8a4 4 0 0 1-4-3l-1-4m2 0V6a3 3 0 0 1 6 0M9 6h4M7 19l-1 2m11-2 1 2"/></svg>
            ${bathrooms} bathroom${bathrooms === 1 ? "" : "s"}</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 12h6V4m5 16v-7h5"/></svg>
            ${interiorSqm.toLocaleString("en-US")} m² interior</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 13 10-7 10 7-10 7zM2 13V9m20 4V9M12 6V2m0 18v-4"/></svg>
            ${plotSqm.toLocaleString("en-US")} m² plot</li>
        </ul>`;
}

function homeCard(property, index) {
  const { slug, title, viewNote, note } = property;
  const href = `/property/${escapeHtml(slug)}`;
  const badge = researchedBadge(property);
  return `
    <article class="home-card" data-home="${escapeHtml(slug)}" aria-labelledby="title-${escapeHtml(slug)}">
      ${gallery(property, index === 0)}
      <div class="home-meta">
        <h2 id="title-${escapeHtml(slug)}" class="home-title"><a href="${href}" data-link>${escapeHtml(title)}</a></h2>
        ${propertyLocation(property)}
        <div class="home-actions">
          <a class="ui-button ui-primary" href="${href}" data-link>View home</a>
          ${voteButtons(slug, "index-action")}
        </div>
        ${propertyPriceAndSpecs(property)}
        ${viewNote || (!note && badge) ? `<p class="home-view">${escapeHtml(viewNote || "")} ${badge}</p>` : ""}
        ${note ? `<p class="note">${escapeHtml(note)} ${viewNote ? "" : badge}</p>` : ""}
        ${familyVotes(property)}
      </div>
    </article>`;
}

function renderIndex() {
  document.title = data.title;
  document.body.classList.remove("is-detail");
  const filter = currentFilter();
  const homes = data.properties.filter(({ slug }) => filter.matches(slug));
  const empty = filter.id === "all" ? "No homes yet." :
    `${filter.empty ?? `No ${filter.id} homes yet.`} <a href="/" data-link>See all homes</a>`;
  app.innerHTML = `${header()}
    <main class="home-list">${homes.map(homeCard).join("") || `<p class="empty">${empty}</p>`}</main>
    ${footer()}`;
  app.querySelectorAll("[data-home]").forEach(bindGallery);
}

function visibleMapProperties() {
  const filter = currentFilter();
  return data.properties.filter((property) => {
    if (!filter.matches(property.slug)) return false;
    if (!mapBoundary) return true;
    const point = readCoordinates(property);
    if (!point) return false;
    return pointInPolygon(point.lat, point.lng, mapBoundary);
  });
}

function mapListItem(property) {
  const hero = property.photos[property.heroIndex] || property.photos[0];
  const selected = property.slug === mapSelectedSlug;
  const unmapped = !hasCoordinates(property);
  return `
    <article
      class="map-list-card ${selected ? "is-selected" : ""} ${unmapped ? "is-unmapped" : ""}"
      data-map-card="${escapeHtml(property.slug)}"
    >
      <button class="map-list-select" type="button" ${unmapped ? "disabled" : ""} data-map-select="${escapeHtml(property.slug)}" aria-pressed="${selected ? "true" : "false"}">
        ${
          hero
            ? `<img class="map-list-photo" ${responsivePhotoAttrs(hero, "88px")} loading="lazy" alt="" />`
            : `<span class="map-list-photo is-empty"></span>`
        }
        <span class="map-list-copy">
          <span class="map-list-kicker">${escapeHtml(property.locationLine)}</span>
          <span class="map-list-title">${escapeHtml(property.title)}</span>
          <span class="map-list-price">${escapeHtml(property.priceLabel)}</span>
          <span class="map-list-specs">${escapeHtml(property.specLine)}</span>
          ${unmapped ? `<span class="map-list-missing">Map pin pending</span>` : ""}
        </span>
      </button>
      <div class="map-list-actions">
        ${voteButtons(property.slug, "ui-icon")}
        <a class="map-list-link ui-button ui-primary" href="/property/${escapeHtml(property.slug)}" data-link>View home</a>
      </div>
    </article>
  `;
}

function renderMapList() {
  const list = document.querySelector("[data-map-list]");
  if (!list) return;
  const visible = visibleMapProperties();
  document.querySelectorAll("[data-clear-boundary]").forEach((button) => {
    button.hidden = !mapBoundary;
  });
  if (!visible.length) {
    const empty = mapBoundary ? "No homes sit inside this boundary." :
      currentFilter().empty ?? "No homes in the shortlist yet.";
    list.innerHTML = `<p class="map-list-empty">${empty}</p>`;
    return;
  }
  list.innerHTML = visible.map(mapListItem).join("");
}

function syncMapChrome() {
  const toggle = app.querySelector("[data-sidebar-toggle]");
  if (toggle) {
    toggle.title = sidebarOpen ? "Hide sidebar" : "Show sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(sidebarOpen));
  }
  const draw = document.querySelector("[data-draw-boundary]");
  const hint = document.querySelector("[data-draw-hint]");
  const page = document.querySelector(".map-page");
  if (draw) {
    draw.classList.toggle("is-active", mapDrawMode);
    draw.setAttribute("aria-pressed", mapDrawMode ? "true" : "false");
    draw.textContent = mapDrawMode ? "Drawing…" : "Draw";
  }
  if (hint) hint.hidden = !mapDrawMode;
  if (page) {
    page.dataset.mobileView = mapMobileView;
    page.classList.toggle("sidebar-closed", !sidebarOpen);
  }
  document.querySelectorAll("[data-map-view]").forEach((button) => {
    const active = button.dataset.mapView === mapMobileView;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function selectMapProperty(slug, { source } = {}) {
  mapSelectedSlug = slug;
  document.querySelectorAll("[data-map-card]").forEach((card) => {
    const selected = card.dataset.mapCard === slug;
    card.classList.toggle("is-selected", selected);
    const button = card.querySelector("[data-map-select]");
    if (button) button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  if (scoutMap) {
    scoutMap.highlight(slug, {
      pan: source === "list",
      openPreview: source === "list",
    });
  }
  if (source === "map" && !matchMedia("(max-width: 860px)").matches) {
    const card = document.querySelector(`[data-map-card="${CSS.escape(slug)}"]`);
    card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function applyMapBoundary(ring) {
  mapBoundary = ring;
  const visible = visibleMapProperties();
  scoutMap.setProperties(visible);
  if (mapSelectedSlug && !visible.some((property) => property.slug === mapSelectedSlug)) {
    mapSelectedSlug = null;
  }
  renderMapList();
  syncMapChrome();
}

function loadScoutMap() {
  return import("./scout-map.js");
}

async function renderMapPage() {
  document.title = `Map · ${data.title}`;
  document.body.classList.remove("is-detail");
  document.body.classList.add("is-map");
  mapDrawMode = false;
  app.innerHTML = `
    ${header(true)}
    <main class="map-page">
      <aside class="map-list-panel" id="map-sidebar" aria-label="Homes">
        <div class="map-list-toolbar">
          <button class="map-text-btn" type="button" data-clear-boundary hidden>Clear boundary</button>
        </div>
        <div class="map-list" data-map-list></div>
      </aside>
      <section class="map-stage" aria-label="Property map">
        <div class="map-stage-tools">
          <button class="sidebar-toggle ui-button ui-icon ui-glass ui-overlay" type="button" data-sidebar-toggle aria-controls="map-sidebar">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="2.5" y="4" width="19" height="16" rx="2.5"/>
              <path d="M9 4v16"/>
            </svg>
          </button>
          <button class="map-tool-btn ui-button ui-glass ui-overlay" type="button" data-draw-boundary aria-pressed="false">Draw</button>
          <button class="map-tool-btn ui-button ui-glass ui-overlay" type="button" data-clear-boundary hidden>Reset</button>
          <p class="map-draw-hint" data-draw-hint hidden>Drag around an area, then release to filter.</p>
        </div>
        <div id="scout-map"></div>
      </section>
      <div class="map-mobile-switch" role="group" aria-label="Map or list">
        <button type="button" data-map-view="map">Map</button>
        <button type="button" data-map-view="list">List</button>
      </div>
    </main>
  `;
  renderMapList();
  syncMapChrome();

  const mapEl = document.getElementById("scout-map");
  const { createScoutMap } = await loadScoutMap();
  if (!mapEl.isConnected) return;
  scoutMap = createScoutMap(mapEl, {
    onSelect: (slug) => selectMapProperty(slug, { source: "map" }),
    onBoundary: (ring) => applyMapBoundary(ring),
    onDrawMode: (active) => {
      mapDrawMode = active;
      syncMapChrome();
    },
  });
  scoutMap.setProperties(visibleMapProperties(), { fit: true });
  if (mapBoundary) scoutMap.setBoundary(mapBoundary);
  if (mapSelectedSlug) scoutMap.highlight(mapSelectedSlug);
}

function blueprintsSection(property) {
  const plans = Array.isArray(property.blueprints) ? property.blueprints : [];
  if (!plans.length) {
    return `
      <section class="blueprints">
        <h2 class="section-heading">Floor plans</h2>
        <p class="blueprint-empty">Ask the agent for plans.</p>
      </section>
    `;
  }
  const figures = plans
    .map(
      (plan, index) => `
        <figure class="photo-figure">
          <button class="photo-button" type="button" data-blueprint="${index}" aria-label="${escapeHtml(photoCaptionText(plan) || `Open floor plan ${index + 1}`)}">
            <img class="stream-photo" ${responsivePhotoAttrs(plan, BLUEPRINT_SIZES)} width="${plan.width || ""}" height="${plan.height || ""}" loading="lazy" decoding="async" alt="${escapeHtml(photoCaptionText(plan))}" />
          </button>
          ${photoCaptionText(plan) ? `<figcaption class="photo-caption">${photoCaptionHtml(plan)}</figcaption>` : ""}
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

function agencySection(property, contact) {
  const phone = contact.phone?.replace(/[^+\d]/g, "");
  return `<section class="realtor" aria-labelledby="listing-agency">
    <div class="realtor-info">
      <h2 class="section-heading" id="listing-agency">${escapeHtml(property.agency)}</h2>
      <div class="realtor-meta">
        ${contact.name ? `<span>${escapeHtml(contact.name)}</span>` : ""}
        ${contact.reference ? `<span>Ref. ${escapeHtml(contact.reference)}</span>` : ""}
      </div>
    </div>
    <div class="realtor-actions">
      ${phone ? `<a class="realtor-call ui-button ui-glass" href="tel:${escapeHtml(phone)}" aria-label="${escapeHtml(contact.phoneLabel)} ${escapeHtml(contact.phone)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h2l2 5-2.6 2.6a16 16 0 0 0 6 6L16 14l5 2v2a3 3 0 0 1-3.4 3C10.4 19.7 4.3 13.6 3 6.4A3 3 0 0 1 6 3Z"/></svg>
        ${contact.phoneLabel === "Agency phone" ? "Call agency" : "Call agent"}
      </a>` : ""}
      <a class="listing-button ui-button ui-primary" href="${escapeHtml(property.listingUrl)}" target="_blank" rel="noopener noreferrer">View full listing
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg>
      </a>
    </div>
  </section>`;
}

function agentFooter(property, contact) {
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
            <a class="listing-button ui-button ui-primary" href="${escapeHtml(property.listingUrl)}" target="_blank" rel="noopener noreferrer">View original listing ↗</a>
            ${contact.contactUrl ? `<a class="agency-link" href="${escapeHtml(contact.contactUrl)}" target="_blank" rel="noopener noreferrer">Agency contact page ↗</a>` : ""}
          </div>
          ${!phoneHref && !emailHref && !contact.contactUrl ? `<p class="agent-reference">Contact details are available on the original listing.</p>` : ""}
        </div>
      </div>
    </footer>`;
}

function bindPropertyMap(mapEl, property) {
  if (!mapEl) return;
  const section = mapEl.closest(".map-section");
  // Catch page-zoom gestures that start on the heading, margins, or legend.
  section.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  }, { passive: false });
  for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
    section.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  }
  const nearby = loadNearby(property.slug);
  const showMap = async () => {
    try {
      const { renderMap } = await import("./map.js");
      if (!mapEl.isConnected) return;
      mapInstance = renderMap(mapEl, property, data.landmarks[property.map.island] || [], {
        retryButton: section.querySelector("[data-retry-nearby]"),
        routePanel: section.querySelector("#property-map-route"),
        nearby,
        retryNearby: () => loadNearby(property.slug, { refresh: true }),
      });
    } catch {
      if (!mapEl.isConnected) return;
      mapEl.textContent = "The map could not be loaded. Refresh the page to try again.";
    }
  };
  // Keep map layout and tile requests off the first paint when opening a home.
  if (location.hash === "#map" || !("IntersectionObserver" in window)) {
    showMap();
  } else {
    mapObserver = new IntersectionObserver(([entry], observer) => {
      if (!entry.isIntersecting || observer !== mapObserver) return;
      observer.disconnect();
      mapObserver = null;
      showMap();
    }, { rootMargin: "300px 0px" });
    mapObserver.observe(mapEl);
  }
}

function bindShare(control, property) {
  const url = new URL(`/property/${property.slug}`, location.origin).href;
  const trigger = control.querySelector("[data-share-home]");
  const status = control.querySelector("[data-share-status]");
  const panel = control.querySelector("[popover]");

  async function copyLink() {
    panel.hidePopover?.();
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = "Link copied";
      clearTimeout(status.copyTimeout);
      status.copyTimeout = setTimeout(() => { status.textContent = ""; }, 3000);
    } catch {
      window.prompt("Copy this home’s link", url);
    }
  }

  async function systemShare() {
    panel.hidePopover?.();
    try {
      await navigator.share({ title: property.title, url });
    } catch (error) {
      if (error.name !== "AbortError") await copyLink();
    }
  }

  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    trigger.addEventListener("click", systemShare);
  } else if (panel.showPopover) {
    trigger.popoverTargetElement = panel;
    panel.querySelector("[data-copy-home]").addEventListener("click", copyLink);
    const more = panel.querySelector("[data-system-share]");
    if (navigator.share) more.addEventListener("click", systemShare);
    else more.remove();
  } else {
    trigger.addEventListener("click", copyLink);
  }
}

function renderProperty(property) {
  const backLabel = history.state?.shortlist?.startsWith("/map") ? "Back to map" : "Back to shortlist";
  const contact = listingContact(property);
  const badge = researchedBadge(property);
  document.title = `${property.title} · ${data.title}`;
  document.body.classList.add("is-detail");
  const hero = property.photos[property.heroIndex] || property.photos[0];
  const viewIndex = Number.isInteger(property.viewPhotoIndex) ? property.viewPhotoIndex : null;
  const viewPhoto = viewIndex != null ? property.photos[viewIndex] : null;
  const facts = FACT_ROWS.map(
    ([label, key]) => `
      <div class="fact">
        <dt>${escapeHtml(label)}</dt>
        <dd>${escapeHtml(property.facts?.[key] || "")}</dd>
      </div>
    `,
  ).join("");

  const photos = property.photos.map((photo, index) => photoFigure(photo, index)).join("");

  app.innerHTML = `
    <div class="detail-bar">
      <a class="detail-btn detail-back ui-button ui-glass ui-overlay" href="${escapeHtml(history.state?.shortlist || "/")}" data-link aria-label="${backLabel}" title="${backLabel}"></a>
      <div class="detail-actions">
        ${voteButtons(property.slug, "detail-btn")}
        <div class="share-home">
          <button type="button" class="detail-btn ui-button ui-glass ui-overlay" data-share-home aria-label="Share home" title="Share home">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 15V3m-4 4 4-4 4 4M7 10H5v11h14V10h-2"/>
            </svg>
          </button>
          <div class="share-panel" popover role="group" aria-label="Share this home">
            <div class="share-preview">
              <img ${responsivePhotoAttrs(hero, "64px")} alt="" loading="lazy">
              <div><strong>${escapeHtml(property.title)}</strong>
                <span>${escapeHtml(property.locationLine)}</span></div>
            </div>
            <div class="share-actions">
              <button type="button" class="ui-button ui-primary" data-copy-home autofocus>Copy link</button>
              <button type="button" class="ui-button ui-quiet" data-system-share>More…</button>
            </div>
          </div>
          <output class="share-status ui-glass ui-overlay" data-share-status></output>
        </div>
        ${data.access.admin ? profileButton(currentProfile) : ""}
      </div>
    </div>
    <article>
      <button class="photo-button detail-hero" type="button" data-photo="${property.heroIndex}" aria-label="${photoOpenLabel(hero, "Open hero photograph")}">
        <img
          class="hero-photo"
          fetchpriority="high"
          ${responsivePhotoAttrs(hero, DETAIL_HERO_SIZES)}
          width="${hero.width || ""}"
          height="${hero.height || ""}"
          alt="${escapeHtml(photoCaptionText(hero))}"
        />
        ${photoAiLabelHtml(hero)}
      </button>
      <div class="detail-header">
        <div class="detail-meta">
          <div class="detail-heading">
            <h1 class="detail-title">${escapeHtml(property.title)}</h1>
            ${propertyLocation(property)}
          </div>
          <div class="detail-summary">
            ${propertyPriceAndSpecs(property, { showTimeline: true })}
          </div>
          ${familyVotes(property)}
          ${property.note || (!property.overview && badge) ? `<p class="note detail-note">${escapeHtml(property.note || "")} ${property.overview ? "" : badge}</p>` : ""}
        </div>
      </div>
      ${property.overview ? `<section class="overview">
        <h2 class="section-heading">The residence</h2>
        <p class="overview-copy">${escapeHtml(property.overview)} ${badge}</p>
      </section>` : ""}
      ${
        viewPhoto
          ? `<section class="view-feature">
        <button class="photo-button view-photo" type="button" data-photo="${viewIndex}" aria-label="${photoOpenLabel(viewPhoto, "Open the view photograph")}">
          <img
            class="stream-photo"
            ${responsivePhotoAttrs(viewPhoto, "100vw")}
            width="${viewPhoto.width || ""}"
            height="${viewPhoto.height || ""}"
            alt="${escapeHtml(photoCaptionText(viewPhoto))}"
            loading="lazy" decoding="async"
          />
          ${photoAiLabelHtml(viewPhoto)}
        </button>
        <div class="view-copy">
          <h2 class="section-heading">The view</h2>
          ${property.viewNote ? `<p class="view-note">${escapeHtml(property.viewNote)}</p>` : ""}
        </div>
      </section>`
          : ""
      }
      ${agencySection(property, contact)}
      ${property.facts ? `<section class="facts">
        <h2 class="section-heading">How it fits</h2>
        <dl class="fact-list">${facts}</dl>
      </section>` : ""}
      ${blueprintsSection(property)}
      ${hasCoordinates(property) ? `<section class="map-section">
        <div class="map-wrap">
          <h2 class="section-heading">Map</h2>
          ${property.map.approximate ? `<p class="map-note">${escapeHtml(property.map.approxLabel)}</p>` : ""}
        </div>
        <div class="property-map-layout">
          <div id="map"></div>
          <aside class="coastal-route-panel ui-glass ui-overlay" id="property-map-route" hidden></aside>
        </div>
        <div class="map-wrap">
          ${mapLegendHtml()}
          <button class="map-places-retry ui-button ui-quiet" type="button" data-retry-nearby hidden>Retry places</button>
        </div>
      </section>` : '<p class="map-note map-wrap">Map pin pending</p>'}
      <section class="photo-stream">${photos}</section>
      ${agentFooter(property, contact)}
    </article>
  `;

  bindPropertyMap(document.getElementById("map"), property);

  const shareControl = app.querySelector(".share-home");
  bindShare(shareControl, property);
  app.querySelectorAll("[data-photo]").forEach((button) => {
    button.addEventListener("click", () => {
      lightbox.open(property.photos, Number(button.dataset.photo), shareControl);
    });
  });
  app.querySelectorAll("[data-blueprint]").forEach((button) => {
    button.addEventListener("click", () => {
      lightbox.open(property.blueprints, Number(button.dataset.blueprint), shareControl);
    });
  });
}

function renderMissing() {
  document.title = data.title;
  document.body.classList.remove("is-detail");
  app.innerHTML = `${header()}<p class="empty">This home is not in the shortlist.</p>${footer()}`;
}

function voteSelector(slug) {
  return `[data-vote][data-slug="${slug}"], [data-comment="${slug}"]`;
}

function syncVote(slug) {
  updateFamily(slug);
  app.querySelectorAll(voteSelector(slug)).forEach((button) => {
    if (button.hasAttribute("data-comment")) return syncCommentButton(button);
    const vote = button.dataset.vote;
    const active = getReaction(slug) === vote;
    button.setAttribute("aria-pressed", String(active));
    button.title = voteTitle(vote, active);
    button.setAttribute("aria-label", button.title);
  });
}

async function applyReaction(slug, tapped) {
  familyRevision++;
  const reaction = nextReaction(slug, tapped);
  const buttons = app.querySelectorAll(voteSelector(slug));
  buttons.forEach((button) => {
    button.disabled = true;
    if (button.hasAttribute("data-vote")) {
      button.setAttribute("aria-pressed", String(button.dataset.vote === reaction));
      if (button.dataset.vote === tapped) button.setAttribute("aria-busy", "true");
    }
  });
  app.querySelector(".reaction-error")?.remove();
  try {
    await saveReaction(slug, reaction);
    syncVote(slug);
    const nav = app.querySelector(".site-header nav");
    if (nav) {
      if (!currentFilter().matches(slug)) {
        render();
        app.querySelector("[data-filter-homes]")?.focus({ preventScroll: true });
      } else {
        nav.innerHTML = filterDropdown();
      }
    }
  } catch {
    syncVote(slug);
    const message = document.createElement("p");
    message.className = "reaction-error";
    message.setAttribute("role", "alert");
    message.textContent = "Couldn’t save that change. Please try again.";
    app.append(message);
    setTimeout(() => message.remove(), 6000);
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    });
  }
}

function render() {
  destroyMap();
  document.body.classList.remove("is-map");
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") {
    renderIndex();
    return;
  }
  if (path === "/map") {
    renderMapPage().catch(() => {
      const map = document.getElementById("scout-map");
      if (map) map.textContent = "Couldn’t load the map. Refresh to try again.";
    });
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

bindCurrencyPrices();

bindHomeFilter(id => {
  if (id !== currentFilter().id) navigate(id === "all" ? location.pathname : `${location.pathname}?view=${encodeURIComponent(id)}`);
});

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-family-access]")) {
    openFamilyAccess(pendingInvitation);
    return;
  }
  const profileControl = event.target.closest(".profile-button");
  if (profileControl) {
    profileControl.disabled = true;
    refreshFamily().finally(() => {
      profileControl.disabled = false;
      const opener = app.querySelector(".profile-button");
      if (opener && !app.querySelector("dialog.profiles")) {
        openProfiles(data.profiles, currentProfile, switchProfile, data.access, opener, data.properties);
      }
    });
    return;
  }
  const comment = event.target.closest("[data-comment]");
  if (comment) {
    openComment(comment);
    return;
  }
  const reaction = event.target.closest("[data-vote]");
  if (reaction) {
    applyReaction(reaction.dataset.slug, reaction.dataset.vote);
    return;
  }

  const settings = event.target.closest("[data-bot-settings]");
  if (settings) {
    openBotSettings(settings, data.access);
    return;
  }

  if (event.target.closest("[data-sidebar-toggle]")) {
    sidebarOpen = !sidebarOpen;
    syncMapChrome();
    scoutMap?.invalidate();
    return;
  }

  const draw = event.target.closest("[data-draw-boundary]");
  if (draw && scoutMap) {
    scoutMap.setDrawMode(!scoutMap.isDrawMode());
    return;
  }

  const clearBoundary = event.target.closest("[data-clear-boundary]");
  if (clearBoundary && scoutMap) {
    scoutMap.clearBoundary();
    return;
  }

  const viewToggle = event.target.closest("[data-map-view]");
  if (viewToggle) {
    mapMobileView = viewToggle.dataset.mapView === "list" ? "list" : "map";
    syncMapChrome();
    scoutMap?.invalidate();
    return;
  }

  const select = event.target.closest("[data-map-select]");
  if (select && scoutMap) {
    const slug = select.dataset.mapSelect;
    if (window.matchMedia("(max-width: 860px)").matches) {
      mapMobileView = "map";
      syncMapChrome();
      scoutMap?.invalidate();
    }
    selectMapProperty(slug, { source: "list" });
    return;
  }

  const link = event.target.closest("[data-link]");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href, window.location.origin);
  if (url.origin !== window.location.origin) return;
  event.preventDefault();
  if (link.getAttribute("aria-current") === "page") return;
  if (link.classList.contains("detail-back") && history.state?.shortlist != null) {
    history.back();
    return;
  }
  navigate(url.pathname + url.search);
});

window.addEventListener("scroll", updateHeaderOnScroll, { passive: true });
mobileHeader.addEventListener("change", resetHeaderScroll);

window.addEventListener("popstate", () => {
  if (lightbox.isOpen()) lightbox.close();
  render();
});

// Refresh family activity without resetting gallery positions or interrupting an edit.
async function refreshFamily() {
  const busy = () => document.hidden || app.querySelector('dialog, [data-vote]:disabled, [data-filter-homes][aria-expanded="true"]') || lightbox.isOpen();
  if (!data.access.family || busy()) return;
  const revision = ++familyRevision;
  try {
    const response = await fetch("/api/feedback");
    if (response.status === 401 || response.status === 403) {
      location.reload();
      return;
    }
    if (!response.ok) return;
    const { profiles, feedback } = await response.json();
    if (revision !== familyRevision || busy()) return;
    const profile = profiles.find(p => p.id === currentProfile?.id && p.canManage);
    data.profiles = profiles;
    if (!profile) {
      currentProfile = selectedProfile(profiles);
      for (const { slug, votes } of feedback) {
        const home = propertyBySlug(slug);
        if (home) home.votes = votes;
      }
      rememberReactions(data.properties, currentProfile?.id);
      render();
      return;
    }
    if (profile.name !== currentProfile.name || profile.photo !== currentProfile.photo) {
      currentProfile = profile;
      const button = app.querySelector(".profile-button");
      if (button) button.outerHTML = profileButton(profile);
    }
    const filter = currentFilter();
    let listChanged = false;
    let countsChanged = false;
    for (const { slug, votes } of feedback) {
      const home = propertyBySlug(slug);
      if (!home || JSON.stringify(home.votes) === JSON.stringify(votes)) continue;
      const wasVisible = filter.matches(slug);
      const previous = getReaction(slug);
      home.votes = votes;
      countsChanged ||= previous !== getReaction(slug);
      listChanged ||= wasVisible !== filter.matches(slug);
      syncVote(slug);
    }
    const nav = app.querySelector(".site-header nav");
    if (nav && listChanged) render();
    else if (nav && countsChanged) nav.innerHTML = filterDropdown();
  } catch {
    // Keep the last successful response while offline.
  }
}

async function boot() {
  // Start the map dependencies alongside the gallery on direct map visits.
  if (location.pathname === "/map") {
    loadScoutMap().catch(() => {}); // renderMapPage handles load failures.
  }
  try {
    const response = await fetch("/api/properties?view=gallery");
    if (!response.ok) throw new Error("load failed");
    data = await response.json();
    if (data.access.admin && !data.access.familySession) {
      const ownerSession = await fetch("/api/owner-session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      data.access.familySession = ownerSession.ok;
    }
    data.profiles ??= [];
    for (const property of data.properties) {
      property.votes ??= [];
      for (const key of ["note", "overview", "viewNote"]) {
        if (property[key]) property[key] = distanceText(property[key]);
      }
      for (const [key, value] of Object.entries(property.facts ?? {})) {
        if (typeof value === "string") property.facts[key] = distanceText(value);
      }
      if (property.map?.approxLabel) property.map.approxLabel = distanceText(property.map.approxLabel);
      for (const photo of [...property.photos, ...(property.blueprints ?? [])]) {
        if (photo.caption) photo.caption = distanceText(photo.caption);
      }
    }
    currentProfile = selectedProfile(data.profiles);
    rememberReactions(data.properties, currentProfile?.id);
    if (currentProfile) await migrateLegacyFavorites(data.properties);
    document.addEventListener("visibilitychange", refreshFamily);
    window.setInterval(refreshFamily, 30000);
    render();
    pendingInvitation = invitationFromLocation() || undefined;
    if (pendingInvitation && !data.access.family) openFamilyAccess(pendingInvitation);
  } catch {
    app.innerHTML = `<p class="empty">The shortlist could not be loaded.</p>`;
  }
}

const formViewport = window.visualViewport;
if (formViewport) {
  function updateFormViewport() {
    const root = document.documentElement;
    const { height, offsetTop, scale } = formViewport;
    const clipped = scale === 1 && height < window.innerHeight - 2;
    root.toggleAttribute("data-clipped-form-viewport", clipped);
    root.toggleAttribute("data-short-form-viewport", scale === 1 && height < 440);
    if (clipped) {
      root.style.setProperty("--form-viewport-height", `${height}px`);
      root.style.setProperty("--form-viewport-top", `${offsetTop}px`);
    }
  }
  formViewport.addEventListener("resize", updateFormViewport);
  formViewport.addEventListener("scroll", updateFormViewport);
  updateFormViewport();
}

boot();
