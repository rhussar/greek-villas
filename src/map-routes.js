import L from "leaflet";

const modes = {
  walking: {
    label: "Walking", color: "#126855", dashArray: "7 6",
    icon: '<circle cx="14" cy="4" r="2"/><path d="m7 21 3-5 1-4m6 9-3-5-2-3 1-4m-7 4 3-1 3-4 3 2 3 1"/>',
  },
  driving: {
    label: "Driving", color: "#195891",
    icon: '<path d="m5 10 2-5h10l2 5m-14 0h14a2 2 0 0 1 2 2v4H3v-4a2 2 0 0 1 2-2Zm1 6v3m12-3v3M7 13h1m8 0h1"/>',
  },
};
const routeAttribution = 'Routes: <a href="https://routing.openstreetmap.de/about.html">OSRM / FOSSGIS</a> · <a href="https://www.openstreetmap.org/fixthemap">Fix the map</a>';

function distanceLabel(meters) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

function routeDistance(route, checking) {
  if (route?.status === "ok") return distanceLabel(route.distanceMeters);
  if (route?.status === "no-route") return "No route";
  return checking ? "Checking…" : "—";
}

function coveredRouteLength(points, rectangle) {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const segment = L.LineUtil.clipSegment(points[i - 1], points[i], rectangle);
    if (segment) length += segment[0].distanceTo(segment[1]) + 1;
  }
  return length;
}

export function createRoutePanel(map, panel, { slug, origin, onChange }) {
  const layout = panel.parentElement;
  let active;
  let layer;
  let attributed = false;
  let routePoints = [];
  let positionFrame = 0;

  const closeButton = L.DomUtil.create("button", "coastal-route-close");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Close route");
  closeButton.textContent = "×";

  function showAttribution(visible) {
    if (visible === attributed) return;
    attributed = visible;
    if (visible) map.attributionControl.addAttribution(routeAttribution);
    else map.attributionControl.removeAttribution(routeAttribution);
  }

  function positionCard() {
    positionFrame = 0;
    if (!active || !routePoints.length) return;
    const size = map.getSize();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const positions = [
      { corner: "top-right", x: size.x - width - 14, y: 14 },
      { corner: "top-left", x: 14, y: 14 },
    ];
    if (size.x - width >= 76 && size.y - height >= 80) {
      positions.push({ corner: "bottom-left", x: 14, y: size.y - height - 44 });
    }
    const points = routePoints.map(point => map.latLngToContainerPoint(point));
    const covered = ({ x, y }) => coveredRouteLength(points, L.bounds([x - 6, y - 6], [x + width + 6, y + height + 6]));
    const current = positions.find(position => position.corner === panel.dataset.corner) ?? positions[0];
    let best = current;
    let overlap = covered(current);
    for (const position of positions) {
      if (!overlap) break;
      if (position === current) continue;
      const candidate = covered(position);
      if (!candidate || candidate + 8 < overlap) {
        best = position;
        overlap = candidate;
      }
    }
    if (panel.dataset.corner !== best.corner) {
      panel.dataset.corner = best.corner;
      onChange();
    }
  }

  function scheduleCardPosition() {
    if (routePoints.length && !positionFrame) positionFrame = requestAnimationFrame(positionCard);
  }

  function close({ restoreFocus = false, updateMarkers = true } = {}) {
    if (!active) return;
    const markerEl = active;
    active = undefined;
    markerEl.setAttribute("aria-expanded", "false");
    layer?.remove();
    layer = undefined;
    routePoints = [];
    cancelAnimationFrame(positionFrame);
    positionFrame = 0;
    showAttribution(false);
    panel.hidden = true;
    panel.replaceChildren();
    if (updateMarkers) onChange();
    if (restoreFocus) markerEl.focus({ preventScroll: true });
  }

  closeButton.addEventListener("click", () => close({ restoreFocus: true }));
  layout.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !active) return;
    event.preventDefault();
    close({ restoreFocus: true });
  });
  map.on("move zoomanim resize", scheduleCardPosition);
  map.once("unload", () => close({ updateMarkers: false }));

  function bind(marker, card, key) {
    const markerEl = marker.getElement();
    const destination = marker.getLatLng();
    markerEl.setAttribute("aria-controls", panel.id);
    const choices = L.DomUtil.create("div", "coastal-route-choices", card);
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "Route from this home");
    const straightLine = L.DomUtil.create("p", "coastal-route-straight-line", card);
    straightLine.textContent = `${distanceLabel(origin.distanceTo(destination))} straight line`;
    const isOpen = () => active === markerEl;
    let mode = "walking";
    let routes;
    let request;

    const rows = Object.entries(modes).map(([id, { label, icon }]) => {
      const button = L.DomUtil.create("button", "coastal-route-mode ui-button ui-quiet", choices);
      button.type = "button";
      button.dataset.routeMode = id;
      button.innerHTML = `<svg class="coastal-route-icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
      button.append(`${label} `);
      const distance = L.DomUtil.create("strong", "", button);
      distance.setAttribute("aria-live", "polite");
      button.addEventListener("click", () => {
        if (mode === id) return;
        mode = id;
        refresh();
      });
      return { id, button, distance };
    });

    function refresh() {
      straightLine.hidden = rows.every(({ id }) => routes?.[id]?.status === "ok");
      for (const { id, button, distance } of rows) {
        button.setAttribute("aria-pressed", String(id === mode));
        const label = routeDistance(routes?.[id], !routes || Boolean(request));
        if (label !== distance.textContent) distance.textContent = label;
      }
      if (!isOpen()) return;
      showAttribution(Object.values(routes ?? {}).some(route => route?.status === "ok"));
      layer?.remove();
      layer = undefined;
      routePoints = [];
      const route = routes?.[mode];
      if (route?.status !== "ok") return;

      routePoints = route.coordinates.map(([lng, lat]) => [lat, lng]);
      const { color, dashArray } = modes[mode];
      layer = L.layerGroup([
        L.polyline(routePoints, { color: "white", weight: 8, interactive: false }),
        L.polyline(routePoints, {
          color, weight: 5, dashArray, interactive: false,
          className: `coastal-route-line is-${mode}`,
        }),
      ]).addTo(map);
      scheduleCardPosition();
    }

    function loadRoutes() {
      if (request || rows.every(({ id }) => ["ok", "no-route"].includes(routes?.[id]?.status))) return;
      request = (async () => {
        try {
          const params = new URLSearchParams({ slug, nearby: "1", place: key });
          const response = await fetch(`/api/properties?${params}`, { signal: AbortSignal.timeout(12000) });
          if (!response.ok) throw new Error("Directions unavailable");
          const result = await response.json();
          if (!destination.equals(result.destination, 0.00001)) throw new Error("Nearby place changed");
          routes = result;
        } catch {
          routes ??= {};
        } finally {
          request = null;
        }
        refresh();
      })();
    }

    function open() {
      close({ updateMarkers: false });
      active = markerEl;
      panel.setAttribute("aria-label", `Route to ${card.querySelector(".coastal-place-link").textContent}`);
      panel.replaceChildren(card, closeButton);
      panel.dataset.corner = "top-right";
      panel.hidden = false;
      markerEl.setAttribute("aria-expanded", "true");
      loadRoutes();
      refresh();
      onChange();
      rows.find(row => row.id === mode).button.focus({ preventScroll: true });
    }

    function toggle() {
      if (isOpen()) close({ restoreFocus: true });
      else open();
    }

    marker.on("click", toggle);
    marker.on("remove", () => { if (isOpen()) close(); });
    markerEl.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      toggle();
    });
    return isOpen;
  }

  return { bind, isOpen: () => Boolean(active) };
}
