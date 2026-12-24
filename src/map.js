import { bindTrackpadPinch } from "./map-gestures.js";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { addCoastalMap } from "./coastal-tiles.js";
import { readCoordinates } from "./geo.js";
import { landmarkIcon } from "./map-legend.js";

const homeIcon = `<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor"
  stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">
  <path d="M3 11 12 3l9 8m-16-1v11h14V10m-9 11v-7h4v7"/>
</svg>`;

const nearbyKinds = [
  ["taverna", "Taverna", "taverna"],
  ["bakery", "Bakery", "bakery"],
  ["beach", "Beach", "beach"],
  ["kiteBeach", "Kite beach", "wind"],
];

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
  label.textContent = [place.shortName || place.name, place.distanceLabel].filter(Boolean).join(" · ");
  const icon = L.divIcon({
    html: content,
    className: `coastal-landmark ui-button ui-glass ui-overlay${place.category ? " coastal-nearby" : ""}`,
    iconSize: [32, 32],
  });
  const title = place.category ? `${place.category} · ${label.textContent}` : place.name;
  const marker = L.marker([place.lat, place.lng], { icon, title }).addTo(map);
  marker.getElement().setAttribute("aria-label", title);
  const popup = L.DomUtil.create("div", place.category ? "coastal-place-popup" : "");
  L.DomUtil.create(place.category ? "strong" : "span", "", popup).textContent = place.name;
  if (place.category) {
    const distance = place.distanceLabel && `${place.distanceLabel} in a straight line`;
    L.DomUtil.create("span", "", popup).textContent = [place.category, distance].filter(Boolean).join(" · ");
    if (place.url?.startsWith("https://")) {
      const link = L.DomUtil.create("a", "", popup);
      link.href = place.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "View place ↗";
    }
  }
  marker.bindPopup(popup, { closeButton: Boolean(place.category), offset: [0, -5] });
  return { marker, label, preferred: place.labelDir };
}

// Keep the real coordinates. Give the home and nearer landmarks first choice of space.
function arrangeLandmarks(home, places, frame, occupied, fits) {
  const badge = home.getElement().firstChild;
  const pin = home.getElement().getBoundingClientRect();
  badge.classList.toggle("label-left", pin.x + badge.offsetWidth - 17 > frame.right - 12);
  occupied.push(badge.getBoundingClientRect());
  const visible = [];
  for (const place of places) {
    const marker = place.marker.getElement();
    const icon = marker.querySelector(".coastal-symbol").getBoundingClientRect();
    const show = place.marker.isPopupOpen() || fits(icon, 1);
    marker.style.visibility = show ? "" : "hidden";
    if (show) {
      occupied.push(icon);
      visible.push({ ...place, icon });
    }
  }
  for (const { label, preferred, icon } of visible) {
    label.hidden = false;
    let placed = false;
    for (const side of new Set([preferred || "right", "right", "left", "bottom", "top"])) {
      label.dataset.side = side;
      const box = label.getBoundingClientRect();
      if (fits(box, 5, icon)) {
        placed = true;
        occupied.push(box);
        break;
      }
    }
    label.hidden = !placed;
  }
}

export function renderMap(container, property, landmarks, { legend, nearby: nearbyResult, retryNearby }) {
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
      radius, color: "#be4365", weight: 1.7,
      dashArray: "5 5", fillColor: "#f5557c", fillOpacity: 0.08, interactive: false,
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
  if (!touchDevice) bindTrackpadPinch(map, 1.5);
  const home = L.marker(origin, {
    icon: homeMarker(property, approximate ? `${area} area` : area),
    zIndexOffset: 1000, interactive: false, keyboard: false,
  }).addTo(map);
  const places = nearby.filter(place => place !== shared).map(place => landmark(map, place));
  const zoom = L.control.zoom({ position: "bottomright" }).addTo(map);
  zoom.getContainer().querySelectorAll("a").forEach(link => {
    link.classList.add("ui-button", "ui-glass", "ui-overlay");
  });
  L.control.scale({ maxWidth: 104, imperial: false }).addTo(map);
  const recenter = L.control({ position: "bottomright" });
  recenter.onAdd = () => {
    const button = L.DomUtil.create("button", "coastal-reset ui-button ui-glass ui-overlay");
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
  const named = new Set([property.area, area, ...nearby.map(place => place.shortName || place.name)]);
  let nearbyMarkers = [];
  const refresh = addCoastalMap(map, (frame, occupied, fits) => {
    arrangeLandmarks(home, [...nearbyMarkers, ...places], frame, occupied, fits);
  }, named);
  map.on("popupopen popupclose", refresh);
  map.once("unload", () => map.off("popupopen popupclose", refresh));

  const windLegend = legend.querySelector("[data-wind-legend]");
  const showNearby = (result) => {
    if (!container.isConnected) return;
    const previous = nearbyMarkers;
    nearbyMarkers = [];
    for (const { marker } of previous) marker.remove();
    for (const item of legend.querySelectorAll("[data-map-place]")) item.remove();
    windLegend.hidden = false;

    for (const [key, category, kind] of nearbyKinds) {
      const place = result.nearby?.[key];
      if (!readCoordinates({ map: place })) continue;
      const pin = landmark(map, { ...place, category, kind });
      nearbyMarkers.push(pin);
      const item = L.DomUtil.create("li");
      item.dataset.mapPlace = key;
      const button = L.DomUtil.create("button", "map-place-button", item);
      button.type = "button";
      button.setAttribute("aria-label", `Show ${category.toLowerCase()} on map`);
      button.innerHTML = landmarkIcon(kind);
      button.append(category);
      button.addEventListener("click", () => {
        container.scrollIntoView({ block: "center" });
        map.setView(pin.marker.getLatLng(), Math.max(map.getZoom(), 14.5), { animate: false });
        pin.marker.openPopup();
      });
      if (key === "kiteBeach") {
        windLegend.hidden = true;
        windLegend.after(item);
      } else {
        legend.append(item);
      }
    }
    if (result.status === "unavailable" || result.status === "partial") {
      const item = L.DomUtil.create("li", "", legend);
      item.dataset.mapPlace = "retry";
      const button = L.DomUtil.create("button", "map-place-button", item);
      button.type = "button";
      button.textContent = "Retry places";
      button.addEventListener("click", async () => {
        button.disabled = true;
        showNearby(await retryNearby());
      });
    }
    refresh();
  };
  void nearbyResult.then(showNearby);
  map.on("resize", reset);
  if (location.hash === "#map") {
    requestAnimationFrame(() => container.scrollIntoView({ block: "center" }));
  }
  return map;
}
