import { createPinchMap } from "./map-gestures.js";
import { escapeHtml } from "./html.js";
import L from "leaflet";
import { addCoastalMap, coastalSource } from "./coastal-tiles.js";
import "leaflet/dist/leaflet.css";
import { compactPrice, hasCoordinates, priceGroups, priceOffsets, readCoordinates, simplifyRing } from "./geo.js";
import { responsivePhotoAttrs } from "./photo-sizes.js";

const GREECE_CENTER = [37.4, 25.2];
const PREVIEW_WIDTH = 272;
const PRICE_WIDTH = 76;
const PRICE_HEIGHT = 32;

// Start source discovery while the gallery request is still in flight.
coastalSource();

function priceIcon(property, active) {
  const approx = property.map?.approximate ? " is-approx" : "";
  const selected = active ? " is-active" : "";
  return L.divIcon({
    className: "price-pill-wrap",
    html: `<span class="price-pill${approx}${selected}">${escapeHtml(compactPrice(property.priceEur))}</span>`,
    iconSize: [PRICE_WIDTH, PRICE_HEIGHT],
    iconAnchor: [PRICE_WIDTH / 2, PRICE_HEIGHT],
    popupAnchor: [0, -PRICE_HEIGHT],
  });
}

export function previewHtml(property) {
  const hero = property.photos?.[property.heroIndex] || property.photos?.[0];
  const location = property.locationLine || [property.area, property.island].filter(Boolean).join(", ");
  const photo = hero
    ? `<img class="map-preview-photo" ${responsivePhotoAttrs(hero, `${PREVIEW_WIDTH}px`)} alt="${escapeHtml(hero.caption || property.title)}" />`
    : `<div class="map-preview-photo is-empty"></div>`;
  const { bedrooms, bathrooms, interiorSqm, plotSqm } = property;
  const specs = [
    [bedrooms, bedrooms === 1 ? "bed" : "beds"],
    [bathrooms, bathrooms === 1 ? "bath" : "baths"],
    [interiorSqm, "m² interior"],
    [plotSqm, "m² plot"],
  ].filter(([value]) => Number.isFinite(value))
    .map(([value, label]) => `<li>${value.toLocaleString("en-US")} ${label}</li>`).join("");
  const pinNote = property.map?.approximate
    ? `<small class="map-preview-note">${escapeHtml(property.map.approxLabel || "Approximate location")}</small>`
    : "";
  return `
    <article class="map-preview">
      ${photo}
      <div class="map-preview-body">
        <div class="map-preview-heading">
          ${location ? `<span class="map-preview-location">${escapeHtml(location)}</span>` : ""}
          <h3 class="map-preview-title">${escapeHtml(property.title)}</h3>
        </div>
        ${specs ? `<ul class="map-preview-specs">${specs}</ul>` : ""}
        ${pinNote}
        <div class="map-preview-actions">
          <strong class="map-preview-price">${escapeHtml(property.priceLabel)}</strong>
          <a class="map-preview-link ui-button ui-primary" href="/property/${escapeHtml(property.slug)}" data-link>View home</a>
        </div>
      </div>
    </article>
  `;
}

export function createScoutMap(container, options = {}) {
  const {
    onSelect = () => {},
    onBoundary = () => {},
    onDrawMode = () => {},
  } = options;

  const map = createPinchMap(container, {
    scrollWheelZoom: true,
    zoomControl: false,
    wheelPxPerZoomLevel: 28,
    wheelDebounceTime: 20,
    zoomDelta: 1.25,
    minZoom: 4,
    maxZoom: 20,
    zoomSnap: 0.25,
  });

  const zoom = L.control.zoom({ position: "topright" }).addTo(map);
  zoom.getContainer().querySelectorAll("a").forEach(link => {
    link.classList.add("ui-button", "ui-glass", "ui-overlay");
  });

  // Attach the tile layer only after the initial fit, so we fetch one view.
  map.once("load", () => {
    addCoastalMap(map, (frame, occupied) => {
      for (const pin of container.querySelectorAll(".price-pill")) {
        occupied.push(pin.getBoundingClientRect());
      }
    });
  });

  // Leaflet spans the whole page, but homes belong in the unobscured area.
  const sidebar = document.getElementById("map-sidebar");
  const sidebarWidth = () => matchMedia("(max-width: 860px)").matches ? 0 : sidebar.offsetWidth;
  let inset = sidebarWidth();
  const popupPadding = L.point(inset + 12, 84);

  const markers = new Map();
  const groups = [];
  let properties = [];
  let selectedSlug = null;
  let boundaryLayer = null;
  let draftLine = null;
  let drawMode = false;
  let drawing = false;
  let draftPoints = [];

  const drawLayer = L.DomUtil.create("div", "draw-capture", container);
  drawLayer.setAttribute("aria-hidden", "true");

  function mappedProperties() {
    return properties.filter(hasCoordinates);
  }

  function fitToProperties() {
    const mapped = mappedProperties();
    if (!mapped.length) {
      map.setView(GREECE_CENTER, 7);
      return;
    }
    const bounds = L.latLngBounds(
      mapped.map((property) => {
        const point = readCoordinates(property);
        return [point.lat, point.lng];
      }),
    );
    map.fitBounds(bounds, {
      paddingTopLeft: [inset + 64, 48], paddingBottomRight: [64, 48],
      maxZoom: 11, animate: false,
    });
  }

  function alignSidebar() {
    const next = sidebarWidth();
    if (next === inset) return;
    const offset = (inset - next) / 2;
    inset = next;
    popupPadding.x = inset + 12;
    map.panBy([offset, 0], { animate: false });
  }
  map.on("resize", alignSidebar);

  function syncLayout({ fit = false } = {}) {
    map.invalidateSize({ animate: false });
    alignSidebar();
    if (fit) fitToProperties();
  }

  function refreshMarker(property) {
    const marker = markers.get(property.slug);
    if (!marker?.getElement()) return;
    marker.getElement().querySelector(".price-pill").classList.toggle("is-active", property.slug === selectedSlug);
    marker.setZIndexOffset(property.slug === selectedSlug ? 900 : 400);
  }

  function enableKeyboard(marker, label) {
    const el = marker.getElement();
    el.setAttribute("aria-label", label);
    el.addEventListener("keydown", event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) el.click();
    });
  }

  function groupMarker(members) {
    const bounds = L.latLngBounds(members.map(({ marker }) => marker.getLatLng()));
    const label = `${members.length} homes`;
    const marker = L.marker(bounds.getCenter(), {
      icon: L.divIcon({
        className: "price-pill-wrap",
        html: `<span class="price-pill price-group">${label}</span>`,
        iconSize: [PRICE_WIDTH, PRICE_HEIGHT],
        iconAnchor: [PRICE_WIDTH / 2, PRICE_HEIGHT],
      }),
    }).addTo(map);
    enableKeyboard(marker, `Zoom in to ${label}`);
    marker.on("click", () => {
      const fit = map.getBoundsZoom(bounds, false, L.point(inset + 112, 160));
      const level = Math.min(map.getMaxZoom(), Math.max(map.getZoom() + 2, fit));
      const center = map.project(bounds.getCenter(), level).subtract([inset / 2, 0]);
      map.setView(map.unproject(center, level), level, { animate: false });
    });
    return marker;
  }

  function layoutPrices() {
    for (const group of groups.splice(0)) group.remove();
    const candidates = [];
    for (const [slug, marker] of markers) {
      if (slug === selectedSlug || map.getZoom() >= map.getMaxZoom()) continue;
      const point = map.latLngToLayerPoint(marker.getLatLng());
      candidates.push({ x: point.x, y: point.y, marker });
    }
    const hidden = new Set();
    for (const members of priceGroups(candidates, PRICE_WIDTH, PRICE_HEIGHT)) {
      for (const { marker } of members) hidden.add(marker);
      groups.push(groupMarker(members));
    }
    const pins = [...groups];
    for (const marker of markers.values()) {
      if (hidden.has(marker)) marker.remove();
      else pins.push(marker.addTo(map));
    }
    const points = pins.map(marker => map.latLngToLayerPoint(marker.getLatLng()));
    const offsets = priceOffsets(points, PRICE_WIDTH + 4, PRICE_HEIGHT + 6);
    pins.forEach((marker, i) => {
      const dy = offsets[i];
      const el = marker.getElement();
      el.style.marginTop = `${dy - PRICE_HEIGHT}px`;
      el.style.setProperty("--anchor-offset", `${-dy}px`);
      marker.options.icon.options.popupAnchor = [0, dy - PRICE_HEIGHT];
      if (marker.isPopupOpen()) marker.getPopup().update();
    });
  }
  map.on("zoomend", layoutPrices);

  function clearMarkers() {
    for (const marker of markers.values()) marker.remove();
    for (const group of groups.splice(0)) group.remove();
    markers.clear();
  }

  function renderMarkers() {
    clearMarkers();
    for (const property of mappedProperties()) {
      const point = readCoordinates(property);
      const marker = L.marker([point.lat, point.lng], {
        icon: priceIcon(property, property.slug === selectedSlug),
        zIndexOffset: property.slug === selectedSlug ? 900 : 400,
        keyboard: true,
        title: `${property.title}, ${property.priceLabel}`,
        riseOnHover: true,
      });
      marker.bindPopup(previewHtml(property), {
        className: "map-preview-popup",
        closeButton: true,
        maxWidth: PREVIEW_WIDTH,
        minWidth: PREVIEW_WIDTH,
        autoPan: true,
        autoPanPaddingTopLeft: popupPadding,
        autoPanPaddingBottomRight: [12, 76],
      });
      marker.on("popupopen", ({ popup }) => {
        popup.getElement()?.querySelector(".leaflet-popup-close-button")?.classList.add("ui-button", "ui-glass", "ui-overlay");
      });
      marker.on("click", () => {
        onSelect(property.slug);
      });
      marker.on("add", () => {
        const iconEl = marker.getElement();
        iconEl.dataset.slug = property.slug;
        iconEl.dataset.lat = String(point.lat);
        iconEl.dataset.lng = String(point.lng);
        enableKeyboard(marker, `${property.title}, ${compactPrice(property.priceEur)}`);
        refreshMarker(property);
      });
      markers.set(property.slug, marker);
    }
    layoutPrices();
  }

  function setDraftLine(points) {
    if (draftLine) {
      draftLine.setLatLngs(points);
      return;
    }
    draftLine = L.polyline(points, {
      color: "#1a1a1a",
      weight: 2,
      opacity: 0.9,
      dashArray: "6 6",
      interactive: false,
    }).addTo(map);
  }

  function clearDraft() {
    if (draftLine) {
      draftLine.remove();
      draftLine = null;
    }
    draftPoints = [];
    drawing = false;
  }

  function setBoundary(ring) {
    if (boundaryLayer) {
      boundaryLayer.remove();
      boundaryLayer = null;
    }
    if (!ring?.length) return;
    boundaryLayer = L.polygon(ring, {
      color: "#1a1a1a",
      weight: 2,
      opacity: 0.92,
      fillColor: "#1a1a1a",
      fillOpacity: 0.08,
      interactive: false,
    }).addTo(map);
  }

  function latLngFromEvent(event) {
    const rect = container.getBoundingClientRect();
    return map.containerPointToLatLng(
      L.point(event.clientX - rect.left, event.clientY - rect.top),
    );
  }

  function finishDraw() {
    if (!drawing) return;
    drawing = false;
    const ring = simplifyRing(draftPoints);
    clearDraft();
    if (ring.length < 3) return;
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first.lat !== last.lat || first.lng !== last.lng) ring.push({ ...first });
    setBoundary(ring);
    setDrawMode(false);
    onBoundary(ring);
  }

  function onPointerDown(event) {
    if (!drawMode) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    drawing = true;
    draftPoints = [latLngFromEvent(event)];
    setDraftLine(draftPoints);
    try {
      drawLayer.setPointerCapture(event.pointerId);
    } catch {
      // Some browsers reject capture if the pointer already ended.
    }
  }

  function onPointerMove(event) {
    if (!drawing) return;
    event.preventDefault();
    const next = latLngFromEvent(event);
    const prev = draftPoints[draftPoints.length - 1];
    if (prev && Math.hypot(next.lat - prev.lat, next.lng - prev.lng) < 0.00004) return;
    draftPoints.push(next);
    setDraftLine(draftPoints);
  }

  function onPointerUp(event) {
    if (!drawing) return;
    event.preventDefault();
    finishDraw();
  }

  drawLayer.addEventListener("pointerdown", onPointerDown);
  drawLayer.addEventListener("pointermove", onPointerMove);
  drawLayer.addEventListener("pointerup", onPointerUp);
  drawLayer.addEventListener("pointercancel", clearDraft);

  function setDrawMode(next) {
    drawMode = Boolean(next);
    container.classList.toggle("is-drawing", drawMode);
    drawLayer.classList.toggle("is-active", drawMode);
    if (drawMode) {
      map.dragging.disable();
      map.doubleClickZoom.disable();
      map.boxZoom.disable();
      map.keyboard.disable();
      if (map.tapHold) map.tapHold.disable();
      clearDraft();
    } else {
      map.dragging.enable();
      map.doubleClickZoom.enable();
      map.boxZoom.enable();
      map.keyboard.enable();
      if (map.tapHold) map.tapHold.enable();
      clearDraft();
    }
    onDrawMode(drawMode);
  }

  function setProperties(nextProperties, { fit = false } = {}) {
    properties = Array.isArray(nextProperties) ? nextProperties : [];
    if (selectedSlug && !properties.some((property) => property.slug === selectedSlug)) {
      selectedSlug = null;
      map.closePopup();
    }
    if (fit || map.getZoom() == null) syncLayout({ fit: true });
    renderMarkers();
  }

  function highlight(slug, { pan = false, openPreview = false } = {}) {
    selectedSlug = slug || null;
    if (markers.has(slug) && !map.hasLayer(markers.get(slug))) layoutPrices();
    for (const property of mappedProperties()) refreshMarker(property);
    const property = properties.find((item) => item.slug === slug);
    const marker = slug ? markers.get(slug) : null;
    if (pan && property && hasCoordinates(property)) {
      const point = readCoordinates(property);
      const center = map.project([point.lat, point.lng]).subtract([inset / 2, 0]);
      map.panTo(map.unproject(center), { animate: false });
    }
    if (openPreview && marker) marker.openPopup();
    if (!slug) map.closePopup();
  }

  function clearBoundary() {
    setBoundary(null);
    clearDraft();
    setDrawMode(false);
    onBoundary(null);
  }

  return {
    map,
    setProperties,
    highlight,
    setDrawMode,
    isDrawMode: () => drawMode,
    setBoundary,
    clearBoundary,
    fitToProperties,
    invalidate() {
      syncLayout();
    },
    destroy() {
      drawLayer.removeEventListener("pointerdown", onPointerDown);
      drawLayer.removeEventListener("pointermove", onPointerMove);
      drawLayer.removeEventListener("pointerup", onPointerUp);
      drawLayer.removeEventListener("pointercancel", clearDraft);
      drawLayer.remove();
      clearMarkers();
      map.remove();
    },
  };
}
