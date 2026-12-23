import L from "leaflet";
import "leaflet/dist/leaflet.css";

const TILES = "https://tile.openstreetmap.de/{z}/{x}/{y}.png";

const ICONS = {
  wind: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 19.5c2.4-6.8 5.2-11.4 10.2-15.2.4 4.8-.4 9.2-2.6 13.2H7Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 19.5h10.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12.2 8.2c.8 2.4.8 5.2 0 8.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`,
  village: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 11.2 9 7.4l4.5 3.8V19H4.5v-7.8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13.2 12.2 16.6 9.4 20 12.2V19h-6.8v-6.8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  airport: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.8 13.2 20.4 8.4c.7-.2 1.3.5 1 1.1l-1.2 2.3-5.4 1.2 1.8 5.2-1.8.6-3.2-4.6-4.4 1-.8 2.2-1.6.4.6-2.6-2.2-.8.6-1.2Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  property: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11.2 12 5.4l7 5.8V19H5v-7.8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 19v-5h4v5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
};

function pinIcon(kind, extraClass = "") {
  return L.divIcon({
    className: "",
    html: `<div class="map-pin map-pin-${kind} ${extraClass}"><span class="map-pin-icon">${ICONS[kind]}</span></div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

function nearlySame(aLat, aLng, bLat, bLng) {
  return Math.abs(aLat - bLat) < 0.0012 && Math.abs(aLng - bLng) < 0.004;
}

function distanceKm(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function tooltipOffset(direction) {
  if (direction === "left") return [-22, 0];
  if (direction === "right") return [22, 0];
  if (direction === "bottom") return [0, 22];
  return [0, -22];
}

function separateNearbyPins(map, residence, landmarks) {
  const minDist = 42;
  const origin = map.latLngToContainerPoint(residence.getLatLng());
  for (const item of landmarks) {
    const point = map.latLngToContainerPoint(item.latLng);
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const dist = Math.hypot(dx, dy);
    if (dist >= minDist) {
      item.marker.setLatLng(item.latLng);
      continue;
    }
    const angle = dist < 1 ? Math.PI / 2 : Math.atan2(dy, dx);
    const shifted = L.point(
      origin.x + Math.cos(angle) * minDist,
      origin.y + Math.sin(angle) * minDist
    );
    item.marker.setLatLng(map.containerPointToLatLng(shifted));
  }
}

export function renderMap(container, property, landmarks) {
  const map = L.map(container, {
    scrollWheelZoom: true,
    zoomControl: true,
    attributionControl: true,
  });

  L.tileLayer(TILES, {
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
  }).addTo(map);

  const bounds = [];
  const { lat, lng, approximate, approxLabel, approxRadiusM } = property.map;

  let residence;
  if (approximate) {
    L.circle([lat, lng], {
      radius: approxRadiusM || 900,
      color: "#3a3a3a",
      weight: 1.25,
      dashArray: "5 7",
      fillColor: "#3a3a3a",
      fillOpacity: 0.06,
    }).addTo(map);
    residence = L.marker([lat, lng], { icon: pinIcon("property", "is-approx"), zIndexOffset: 800 })
      .addTo(map)
      .bindTooltip(approxLabel, {
        permanent: false,
        direction: "top",
        offset: [0, -18],
        className: "map-tooltip map-tooltip-property",
      });
  } else {
    residence = L.marker([lat, lng], { icon: pinIcon("property"), zIndexOffset: 800 })
      .addTo(map)
      .bindTooltip(property.area || property.title, {
        permanent: true,
        direction: "top",
        offset: [0, -20],
        className: "map-tooltip map-tooltip-property",
      });
  }
  bounds.push([lat, lng]);
  const localBounds = [[lat, lng]];
  const areaName = (property.area || "").toLowerCase();
  const placedLandmarks = [];
  let nearestWind = null;
  let nearestWindKm = Infinity;

  for (const place of landmarks) {
    const shortName = (place.shortName || place.name || "").toLowerCase();
    if (nearlySame(lat, lng, place.lat, place.lng) || (!approximate && shortName === areaName)) {
      continue;
    }
    const kind = place.kind || "village";
    const km = distanceKm(lat, lng, place.lat, place.lng);
    if (kind === "wind" && km < nearestWindKm) {
      nearestWind = place;
      nearestWindKm = km;
    }
    const latLng = L.latLng(place.lat, place.lng);
    const marker = L.marker(latLng, {
      icon: pinIcon(kind),
    }).addTo(map);
    const direction = place.labelDir || "right";
    marker.bindTooltip(place.shortName || place.name, {
      permanent: true,
      direction,
      offset: tooltipOffset(direction),
      className: "map-tooltip",
    });
    marker.bindPopup(place.name, { closeButton: false, className: "map-popup" });
    placedLandmarks.push({ marker, latLng });
    bounds.push([place.lat, place.lng]);
    if (km <= 4) {
      localBounds.push([place.lat, place.lng]);
    }
  }

  if (nearestWind) {
    localBounds.push([nearestWind.lat, nearestWind.lng]);
  }

  map.fitBounds(localBounds.length > 1 ? localBounds : bounds, {
    padding: [56, 56],
    maxZoom: 14,
  });
  const refreshPins = () => separateNearbyPins(map, residence, placedLandmarks);
  map.on("zoomend moveend", refreshPins);
  requestAnimationFrame(() => {
    map.invalidateSize();
    refreshPins();
  });
  return map;
}

export function mapLegendHtml() {
  return `
    <ul class="map-legend" aria-label="Map legend">
      <li><span class="map-pin map-pin-property"><span class="map-pin-icon">${ICONS.property}</span></span>Residence</li>
      <li><span class="map-pin map-pin-wind"><span class="map-pin-icon">${ICONS.wind}</span></span>Wind spot</li>
      <li><span class="map-pin map-pin-village"><span class="map-pin-icon">${ICONS.village}</span></span>Village</li>
      <li><span class="map-pin map-pin-airport"><span class="map-pin-icon">${ICONS.airport}</span></span>Airport</li>
    </ul>
  `;
}
