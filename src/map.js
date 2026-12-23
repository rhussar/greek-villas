import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { addCoastalTiles } from "./coastal-tiles.js";

const homeIcon = `<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor"
  stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">
  <path d="M3 11 12 3l9 8m-16-1v11h14V10m-9 11v-7h4v7"/>
</svg>`;

const landmarkIcons = {
  wind: `<path d="M5 20h15M7 17h10c3-5 4-9 3-14-6 3-11 9-13 14Zm5 0c2-4 3-7 3-10"/>`,
  village: `<path d="m2 11 6-5 6 5M4 10v10h8V10m-5 10v-5h3v5m4-9 4-4 4 4m-7 0v9h5v-9"/>`,
  airport: `<path d="m12 2 2 8 7 4v2l-7-2v5l2 2-4-1-4 1 2-2v-5l-7 2v-2l7-4 2-8Z"/>`,
};

function landmarkIcon(kind) {
  const type = Object.hasOwn(landmarkIcons, kind) ? kind : "village";
  return `<span class="coastal-symbol is-${type}" aria-hidden="true"><svg viewBox="0 0 24 24">${landmarkIcons[type]}</svg></span>`;
}

function homeMarker(property, area) {
  const badge = L.DomUtil.create("div", "coastal-badge");
  badge.innerHTML = homeIcon;
  const text = L.DomUtil.create("div", "", badge);
  const title = L.DomUtil.create("strong", "", text);
  title.textContent = property.title.length > 15 ? "This home" : property.title;
  badge.title = property.title;
  if (!property.map.approximate) badge.classList.add("confirmed");
  L.DomUtil.create("span", "", text).textContent = area;
  return L.divIcon({ html: badge, className: "coastal-home", iconSize: [0, 0] });
}

function landmark(map, place) {
  const content = L.DomUtil.create("span", "coastal-place");
  content.innerHTML = landmarkIcon(place.kind);
  const label = L.DomUtil.create("span", "coastal-label", content);
  label.textContent = place.shortName || place.name;
  const icon = L.divIcon({ html: content, className: "coastal-landmark", iconSize: [32, 32] });
  const marker = L.marker([place.lat, place.lng], { icon, title: place.name }).addTo(map);
  const popup = document.createElement("span");
  popup.textContent = place.name;
  marker.bindPopup(popup, { closeButton: false, offset: [0, -5] });
  return { marker, label, preferred: place.labelDir };
}

// Keep the real coordinates. Move only the labels when two places are close.
function arrangeLabels(map, home, places) {
  const frame = map.getContainer().getBoundingClientRect();
  const occupied = [home.getElement().firstChild.getBoundingClientRect(),
    ...Array.from(map.getContainer().querySelectorAll(".leaflet-control"), el => el.getBoundingClientRect())];
  for (const { marker, label, preferred } of places) {
    const point = map.latLngToContainerPoint(marker.getLatLng());
    const size = map.getSize();
    label.hidden = point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y;
    if (label.hidden) continue;
    let fits = false;
    for (const side of new Set([preferred || "right", "right", "left", "bottom", "top"])) {
      label.dataset.side = side;
      const box = label.getBoundingClientRect();
      const outside = box.left < frame.left + 5 || box.right > frame.right - 5 ||
        box.top < frame.top + 5 || box.bottom > frame.bottom - 20;
      const overlap = occupied.some(r => box.left < r.right + 5 && box.right > r.left - 5 &&
        box.top < r.bottom + 5 && box.bottom > r.top - 5);
      if (!outside && !overlap) {
        fits = true;
        occupied.push(box);
        break;
      }
    }
    label.hidden = !fits;
  }
}

export function renderMap(container, property, landmarks) {
  const touchDevice = navigator.maxTouchPoints > 0;
  const map = L.map(container, {
    touchZoom: true, dragging: !touchDevice,
    scrollWheelZoom: false, wheelPxPerZoomLevel: 28,
    zoomControl: false, zoomSnap: 0.25, fadeAnimation: false,
    minZoom: 4, maxZoom: 20, zoomDelta: 1.25,
  });
  // Browsers send trackpad pinches as modifier-wheel events. A regular
  // wheel event should scroll the document, even while the map has focus.
  const filterWheel = (event) => {
    if (event.ctrlKey || event.metaKey) map.scrollWheelZoom.enable();
    else map.scrollWheelZoom.disable();
  };
  container.addEventListener("wheel", filterWheel, { capture: true, passive: true });
  map.once("unload", () => container.removeEventListener("wheel", filterWheel, true));
  map.attributionControl.setPrefix(false);
  container.setAttribute("aria-label", `Map of ${property.area}, ${property.island}`);
  const { lat, lng, approximate, approxRadiusM } = property.map;
  const origin = L.latLng(lat, lng);
  const nearby = landmarks.map(place => ({
    ...place, distance: origin.distanceTo([place.lat, place.lng]),
  })).sort((a, b) => a.distance - b.distance);
  const shared = nearby.find(place => place.distance < 10 && place.kind === "village");
  const area = shared?.shortName || property.area;
  const bounds = L.latLngBounds([origin]);
  if (approximate) {
    const radius = approxRadiusM || 900;
    L.circle(origin, {
      radius, color: "#145d94", weight: 2.2,
      dashArray: "6 6", fillColor: "#286da7", fillOpacity: 0.11, interactive: false,
    }).addTo(map);
    bounds.extend(origin.toBounds(2 * radius));
  }
  const nearestWind = nearby.find(place => place.kind === "wind");
  for (const place of nearby) {
    if (place.distance <= 4000 || place === nearestWind) bounds.extend([place.lat, place.lng]);
  }
  const reset = () => map.fitBounds(bounds, {
    padding: [approximate ? 44 : Math.min(90, map.getSize().x * 0.24), 76], maxZoom: 14.5, animate: false,
  });
  reset();
  // WebKit desktop trackpads emit GestureEvents instead of wheel events.
  if (!touchDevice) {
    let initialZoom;
    let anchor;
    const start = (event) => {
      event.preventDefault();
      initialZoom = map.getZoom();
      anchor = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
        ? map.mouseEventToContainerPoint(event)
        : map.getSize().divideBy(2);
    };
    const change = (event) => {
      if (initialZoom === undefined || !Number.isFinite(event.scale) || event.scale <= 0) return;
      event.preventDefault();
      map.setZoomAround(anchor, map.getScaleZoom(event.scale ** 1.5, initialZoom), { animate: false });
    };
    const end = (event) => {
      event.preventDefault();
      initialZoom = undefined;
    };
    container.addEventListener("gesturestart", start, { passive: false });
    container.addEventListener("gesturechange", change, { passive: false });
    container.addEventListener("gestureend", end, { passive: false });
    map.once("unload", () => {
      container.removeEventListener("gesturestart", start);
      container.removeEventListener("gesturechange", change);
      container.removeEventListener("gestureend", end);
    });
  }
  addCoastalTiles(map);

  const home = L.marker(origin, {
    icon: homeMarker(property, approximate ? `${area} area` : area),
    zIndexOffset: 1000, interactive: false, keyboard: false,
  }).addTo(map);
  const places = nearby.filter(place => place !== shared).map(place => landmark(map, place));
  L.control.zoom({ position: "topright" }).addTo(map);
  L.control.scale({ maxWidth: 104, imperial: false }).addTo(map);
  const recenter = L.control({ position: "bottomright" });
  recenter.onAdd = () => {
    const button = L.DomUtil.create("button", "coastal-reset");
    button.type = "button";
    button.setAttribute("aria-label", "Return to this home");
    button.title = "Return to this home";
    button.innerHTML = `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" aria-hidden="true"><path d="M12 2v5m0 10v5M2 12h5m10 0h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z"/></svg>`;
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener("click", reset);
    return button;
  };
  recenter.addTo(map);
  const refresh = () => arrangeLabels(map, home, places);
  map.on("moveend", refresh);
  map.on("resize", reset);
  refresh();
  if (location.hash === "#map") {
    requestAnimationFrame(() => container.scrollIntoView({ block: "center" }));
  }
  return map;
}

export function mapLegendHtml() {
  return `
    <ul class="map-legend" aria-label="Map legend">
      <li>${landmarkIcon("wind")}Wind spot</li>
      <li>${landmarkIcon("village")}Village</li>
      <li>${landmarkIcon("airport")}Airport</li>
    </ul>
  `;
}
