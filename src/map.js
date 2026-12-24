import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { addCoastalTiles } from "./coastal-tiles.js";
import { landmarkIcon } from "./map-legend.js";

const homeIcon = `<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor"
  stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">
  <path d="M3 11 12 3l9 8m-16-1v11h14V10m-9 11v-7h4v7"/>
</svg>`;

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
  const icon = L.divIcon({
    html: content,
    className: "coastal-landmark ui-button ui-glass ui-overlay",
    iconSize: [32, 32],
  });
  const marker = L.marker([place.lat, place.lng], { icon, title: place.name }).addTo(map);
  const popup = document.createElement("span");
  popup.textContent = place.name;
  marker.bindPopup(popup, { closeButton: false, offset: [0, -5] });
  return { marker, label, preferred: place.labelDir };
}

// Keep the real coordinates. Give the home and nearer landmarks first choice of space.
function arrangeLabels(map, home, places, towns, nameLayer) {
  const frame = map.getContainer().getBoundingClientRect();
  const badge = home.getElement().firstChild;
  const pin = home.getElement().getBoundingClientRect();
  badge.classList.toggle("label-left", pin.x + badge.offsetWidth - 17 > frame.right - 12);
  const occupied = [badge.getBoundingClientRect(),
    ...Array.from(map.getContainer().querySelectorAll(".leaflet-control"), el => el.getBoundingClientRect())];
  const fits = (box, gap, self) => box.left >= frame.left + 5 && box.right <= frame.right - 5 &&
    box.top >= frame.top + 5 && box.bottom <= frame.bottom - 20 &&
    !occupied.some(r => r !== self && box.left < r.right + gap && box.right > r.left - gap &&
      box.top < r.bottom + gap && box.bottom > r.top - gap);
  const visible = [];
  for (const place of places) {
    const marker = place.marker.getElement();
    const icon = marker.querySelector(".coastal-symbol").getBoundingClientRect();
    const show = fits(icon, 1);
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

  // Lay out town names across tile edges, giving the home's landmarks priority.
  const candidates = document.createDocumentFragment();
  const bounds = map.getBounds();
  for (const { name, kind, latLng } of towns) {
    if (!bounds.contains(latLng)) continue;
    const label = L.DomUtil.create("span", "map-town " + kind, candidates);
    label.textContent = name;
    L.DomUtil.setPosition(label, map.latLngToLayerPoint(latLng));
  }
  nameLayer.replaceChildren(candidates);
  const rejected = [];
  for (const label of nameLayer.children) {
    const box = label.getBoundingClientRect();
    // Give small hamlet labels extra clearance around the landmarks.
    if (fits(box, label.classList.contains("hamlet") ? 44 : 14)) occupied.push(box);
    else rejected.push(label);
  }
  for (const label of rejected) label.remove();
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
  const nameLayer = L.DomUtil.create("div", "map-towns leaflet-zoom-hide", map.getPane("overlayPane"));
  const named = new Set([property.area, area, ...nearby.map(place => place.shortName || place.name)]);
  let towns = [];
  const refresh = () => arrangeLabels(map, home, places, towns, nameLayer);
  addCoastalTiles(map, names => {
    towns = names.filter(place => !named.has(place.name)).sort((a, b) => a.rank - b.rank);
    refresh();
  });
  map.on("moveend", refresh);
  map.on("resize", reset);
  refresh();
  if (location.hash === "#map") {
    requestAnimationFrame(() => container.scrollIntoView({ block: "center" }));
  }
  return map;
}
