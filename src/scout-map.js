import { bindTrackpadPinch } from "./map-gestures.js";
import { escapeHtml } from "./html.js";
import L from "leaflet";
import { addCoastalMap, coastalSource } from "./coastal-tiles.js";
import "leaflet/dist/leaflet.css";
import { compactPrice, hasCoordinates, readCoordinates, simplifyRing } from "./geo.js";

const GREECE_CENTER = [37.4, 25.2];

// Start source discovery while the gallery request is still in flight.
coastalSource();

function priceIcon(property, active) {
  const approx = property.map?.approximate ? " is-approx" : "";
  const selected = active ? " is-active" : "";
  return L.divIcon({
    className: "price-pill-wrap",
    html: `<button class="price-pill${approx}${selected}" type="button" tabindex="-1" data-slug="${escapeHtml(property.slug)}">${escapeHtml(compactPrice(property.priceEur))}</button>`,
    iconSize: [76, 30],
    iconAnchor: [38, 30],
    popupAnchor: [0, -28],
  });
}

export function previewHtml(property) {
  const hero = property.photos?.[property.heroIndex] || property.photos?.[0];
  const photo = hero
    ? `<img class="map-preview-photo" src="${escapeHtml(hero.src)}" alt="${escapeHtml(hero.caption || property.title)}" />`
    : `<div class="map-preview-photo is-empty"></div>`;
  const pinNote = property.map?.approximate
    ? `<p class="map-preview-note">${escapeHtml(property.map.approxLabel || "Approximate location")}</p>`
    : "";
  return `
    <article class="map-preview">
      ${photo}
      <div class="map-preview-body">
        <h3 class="map-preview-title">${escapeHtml(property.title)}</h3>
        <p class="map-preview-price">${escapeHtml(property.priceLabel)}</p>
        <p class="map-preview-specs">${escapeHtml(property.specLine)}</p>
        ${pinNote}
        <a class="map-preview-link" href="/property/${escapeHtml(property.slug)}" data-link>View residence <span aria-hidden="true">→</span></a>
      </div>
    </article>
  `;
}

const PINCH_STRENGTH = 2;
const WHEEL_PIXELS = 28;

// Keep Leaflet's two-finger tracking and amplify only the pinch scale.
class PropertyMap extends L.Map {
  getScaleZoom(scale, fromZoom) {
    return super.getScaleZoom(this.pinching ? scale ** PINCH_STRENGTH : scale, fromZoom);
  }
}

export function createScoutMap(container, options = {}) {
  const {
    onSelect = () => {},
    onBoundary = () => {},
    onDrawMode = () => {},
  } = options;

  const map = new PropertyMap(container, {
    scrollWheelZoom: true,
    zoomControl: false,
    wheelPxPerZoomLevel: WHEEL_PIXELS,
    wheelDebounceTime: 20,
    zoomDelta: 1.25,
    minZoom: 4,
    maxZoom: 20,
    fadeAnimation: false,
    zoomSnap: 0.25,
  });

  const updateTouches = (event) => {
    map.pinching = event.touches.length === 2;
  };
  const wheelSensitivity = (event) => {
    map.options.wheelPxPerZoomLevel = event.ctrlKey || event.metaKey
      ? WHEEL_PIXELS / PINCH_STRENGTH : WHEEL_PIXELS;
  };
  L.DomEvent.on(container, "touchstart touchend touchcancel", updateTouches);
  container.addEventListener("wheel", wheelSensitivity, { capture: true, passive: true });
  if (!navigator.maxTouchPoints) bindTrackpadPinch(map, PINCH_STRENGTH);
  map.once("unload", () => {
    L.DomEvent.off(container, "touchstart touchend touchcancel", updateTouches);
    container.removeEventListener("wheel", wheelSensitivity, true);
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
    if (!marker) return;
    marker.setIcon(priceIcon(property, property.slug === selectedSlug));
    marker.setZIndexOffset(property.slug === selectedSlug ? 900 : 400);
  }

  function clearMarkers() {
    for (const marker of markers.values()) marker.remove();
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
      }).addTo(map);
      marker.bindPopup(previewHtml(property), {
        className: "map-preview-popup",
        closeButton: true,
        maxWidth: 280,
        minWidth: 240,
        autoPan: true,
        autoPanPaddingTopLeft: popupPadding,
        autoPanPaddingBottomRight: [12, 76],
      });
      marker.on("click", () => {
        onSelect(property.slug);
      });
      const iconEl = marker.getElement();
      if (iconEl) {
        iconEl.dataset.slug = property.slug;
        iconEl.dataset.lat = String(point.lat);
        iconEl.dataset.lng = String(point.lng);
      }
      markers.set(property.slug, marker);
    }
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
    renderMarkers();
    if (fit) syncLayout({ fit: true });
  }

  function highlight(slug, { pan = false, openPreview = false } = {}) {
    selectedSlug = slug || null;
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
