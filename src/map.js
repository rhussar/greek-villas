import { createPinchMap } from "./map-gestures.js";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { addCoastalMap } from "./coastal-tiles.js";
import { readCoordinates } from "./geo.js";
import { landmarkIcon } from "./map-legend.js";
import { createRoutePanel } from "./map-routes.js";

const homeIcon = `<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor"
  stroke-linejoin="round" stroke-width="2" aria-hidden="true">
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

function landmarkCard(place) {
  const popup = L.DomUtil.create("div", "coastal-place-popup");
  const header = L.DomUtil.create("div", "coastal-popup-header", popup);
  header.innerHTML = landmarkIcon(place.kind);
  const title = L.DomUtil.create("h3", "coastal-popup-title", header);
  const link = L.DomUtil.create("a", "coastal-place-link", title);
  const query = new URLSearchParams({ api: "1", query: `${place.lat},${place.lng}` });
  link.href = `https://www.google.com/maps/search/?${query}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `See ${place.name} on Google Maps`);
  link.textContent = place.name;
  const tooltip = L.DomUtil.create("span", "coastal-place-tooltip", title);
  tooltip.setAttribute("aria-hidden", "true");
  tooltip.textContent = "See on Google Maps";
  return popup;
}

function landmark(map, place, routes, key) {
  const content = L.DomUtil.create("span", "coastal-place");
  content.innerHTML = landmarkIcon(place.kind);
  const label = L.DomUtil.create("span", "coastal-label", content);
  label.textContent = place.shortName || place.name;
  const icon = L.divIcon({
    html: content,
    className: `coastal-landmark ui-button${place.category ? " coastal-nearby" : ""}`,
    iconSize: [32, 32],
  });
  const category = place.category?.toLowerCase() === place.name.toLowerCase() ? "" : place.category;
  const title = [category, place.name].filter(Boolean).join(" · ");
  const marker = L.marker([place.lat, place.lng], { icon, title, autoPanOnFocus: false }).addTo(map);
  const markerEl = marker.getElement();
  markerEl.setAttribute("aria-label", title);
  markerEl.setAttribute("aria-expanded", "false");
  const isOpen = routes.bind(marker, landmarkCard(place), key);
  return { marker, label, preferred: place.labelDir, isOpen };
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
    const show = place.isOpen() || fits(icon, 1);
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

export function renderMap(container, property, landmarks, { routePanel, nearby: nearbyResult, retryButton, retryNearby }) {
  const touchDevice = navigator.maxTouchPoints > 0;
  const map = createPinchMap(container, {
    dragging: !touchDevice,
    scrollWheelZoom: false,
    zoomControl: false, zoomSnap: 0.25,
    minZoom: 4, maxZoom: 20, zoomDelta: 1.25,
  });
  container.setAttribute("aria-label", `Map of ${property.area}, ${property.island}`);
  const { lat, lng, approximate, approxRadiusM } = property.map;
  const origin = L.latLng(lat, lng);
  const nearby = landmarks.map((place, index) => ({
    ...place, routeKey: `landmark-${index}`,
  })).filter(place => readCoordinates({ map: place })).map(place => ({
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
  const home = L.marker(origin, {
    icon: homeMarker(property, approximate ? `${area} area` : area),
    zIndexOffset: 1000, interactive: false, keyboard: false,
  }).addTo(map);
  const places = [];
  const zoom = L.control.zoom();
  const recenter = L.control();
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
  const named = new Set([property.area, area, ...nearby.map(place => place.shortName || place.name)]);
  let nearbyMarkers = [];
  const refresh = addCoastalMap(map, (frame, occupied, fits) => {
    if (!routePanel.hidden) {
      const panelBounds = routePanel.getBoundingClientRect();
      if (panelBounds.top < frame.bottom) occupied.push(panelBounds);
    }
    arrangeLandmarks(home, [...nearbyMarkers, ...places], frame, occupied, fits);
  }, named);
  const mobileMap = matchMedia("(max-width: 640px)");
  const placeControls = () => {
    const position = mobileMap.matches ? "topright" : "bottomright";
    // Leaflet appends top controls and prepends bottom controls.
    const controls = mobileMap.matches ? [recenter, zoom] : [zoom, recenter];
    for (const control of controls) control.remove().setPosition(position).addTo(map);
    zoom.getContainer().querySelectorAll("a").forEach(link => {
      link.classList.add("ui-button", "ui-glass", "ui-overlay");
    });
    refresh();
  };
  placeControls();
  mobileMap.addEventListener("change", placeControls);
  map.once("unload", () => mobileMap.removeEventListener("change", placeControls));
  const routes = createRoutePanel(map, routePanel, { slug: property.slug, onChange: refresh });

  places.push(...nearby.map(place => landmark(map, place, routes, place.routeKey)));

  const showNearby = (result) => {
    if (!container.isConnected) return;
    const previous = nearbyMarkers;
    nearbyMarkers = [];
    for (const { marker } of previous) marker.remove();
    for (const [key, category, kind] of nearbyKinds) {
      const place = result.nearby?.[key];
      if (!readCoordinates({ map: place })) continue;
      nearbyMarkers.push(landmark(map, { ...place, category, kind }, routes, key));
    }
    retryButton.hidden = result.status !== "unavailable" && result.status !== "partial";
    refresh();
  };
  retryButton.addEventListener("click", async () => {
    retryButton.disabled = true;
    try {
      showNearby(await retryNearby());
    } finally {
      retryButton.disabled = false;
    }
  });
  void nearbyResult.then(showNearby);
  map.on("resize", () => { if (!routes.isOpen()) reset(); });
  if (location.hash === "#map") {
    requestAnimationFrame(() => container.scrollIntoView({ block: "center" }));
  }
  return map;
}
