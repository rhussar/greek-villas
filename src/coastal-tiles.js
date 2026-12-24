import L from "leaflet";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

const attribution = '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>';
const rasterUrl = "https://tile.openstreetmap.de/{z}/{x}/{y}.png";
const tileSize = 512;
const tileBleed = 2;
const tileCache = new Map();
const tileCacheLimit = 12 * 1024 * 1024;
let tileCacheBytes = 0;

const water = "#7ad4ea";
const land = {
  rock: "#e9e6da", sand: "#f9eac4", farmland: "#e5efdb", grass: "#c0efda",
  wetland: "#afe8d7", wood: "#9be5c1", park: "#adeacc", residential: "#e9e8e3",
  industrial: "#e0e0da", commercial: "#e5e4df", building: "#d7d7d3",
};

function drawTile(canvas, buffer, zoom) {
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(buffer)));
  const ctx = canvas.getContext("2d");
  const scale = (canvas.width - tileBleed) / tileSize;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "#f3efe3";
  ctx.fillRect(0, 0, tileSize, tileSize);
  ctx.lineCap = ctx.lineJoin = "round";

  const paths = new Map();
  for (const key of ["landcover", "landuse", "park", "building", "transportation", "water", "waterway", "aeroway", "boundary"]) {
    const layer = layers[key];
    if (!layer) continue;
    const scale = tileSize / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const props = feature.properties;
      let group = props.class;
      if (key === "boundary") {
        if (props.maritime || props.admin_level > 4) continue;
        group = "boundary";
      }
      if (key === "park" || key === "building") group = key;
      if (key === "water") group = group === "ocean" ? "ocean" : "lake";
      if (!paths.has(group)) paths.set(group, new Path2D());
      const path = paths.get(group);
      for (const ring of feature.loadGeometry()) {
        path.moveTo(ring[0].x * scale, ring[0].y * scale);
        for (let j = 1; j < ring.length; j++) path.lineTo(ring[j].x * scale, ring[j].y * scale);
        if (feature.type === 3) path.closePath();
      }
    }
  }
  function stroke(kinds, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (const kind of kinds) if (paths.has(kind)) ctx.stroke(paths.get(kind));
  }
  for (const [kind, color] of Object.entries(land)) {
    ctx.fillStyle = color;
    if (paths.has(kind)) ctx.fill(paths.get(kind));
  }
  ctx.fillStyle = water;
  if (paths.has("lake")) ctx.fill(paths.get("lake"));
  stroke(["stream", "river"], water, 1.2);
  ctx.setLineDash([3, 4]);
  stroke(["path", "track"], "#c4bdb0", 1);
  stroke(["boundary"], "#87847e", 1);
  ctx.setLineDash([]);
  const streets = ["minor", "service", "residential"];
  const main = ["primary", "secondary", "tertiary", "trunk", "motorway"];
  const width = zoom >= 14 ? 4 : zoom >= 11 ? 2.6 : 1.4;
  stroke(streets, "#dadbd8", width + 0.6);
  stroke(streets, "#ffffff", width);
  stroke(main, "#fbfaf7", width + 1.6);
  stroke(main, "#b3bdce", width);
  stroke(["runway", "taxiway"], "#bfc5c4", 5);
  if (paths.has("ocean")) ctx.fill(paths.get("ocean"));
  return layers.place;
}

// Read only the settlements owned by this tile, excluding the vector tile buffer.
function towns(layer, x, y, z) {
  const result = [];
  if (!layer) return result;
  const minZoom = { country: 3, city: 4, town: 7, village: 10, hamlet: 13 };
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const props = feature.properties;
    const kind = props.class;
    if (feature.type !== 1 || !minZoom[kind] || z < minZoom[kind] || (kind === "country" && z > 7)) continue;
    const name = props["name:en"] || props["name:latin"] || props.name;
    const point = feature.loadGeometry()[0][0];
    if (!name || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent) continue;
    const latLng = L.CRS.EPSG3857.pointToLatLng(
      L.point(x + point.x / layer.extent, y + point.y / layer.extent).multiplyBy(tileSize), z,
    );
    result.push({ name, latLng, kind, rank: props.rank ?? 20 });
  }
  return result;
}

function arrangeTownNames(map, towns, nameLayer, occupied, fits) {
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

export function addCoastalMap(map, placeMarkers, named = new Set()) {
  map.attributionControl.setPrefix(false);
  const nameLayer = L.DomUtil.create("div", "map-towns leaflet-zoom-hide", map.getPane("overlayPane"));
  let towns = [];
  let refreshFrame;
  const layoutNames = () => {
    refreshFrame = undefined;
    if (nameLayer.hidden) return;
    const frame = map.getContainer().getBoundingClientRect();
    const occupied = Array.from(map.getContainer().querySelectorAll(".leaflet-control"), el => el.getBoundingClientRect());
    const fits = (box, gap, self) => box.left >= frame.left + 5 && box.right <= frame.right - 5 &&
      box.top >= frame.top + 5 && box.bottom <= frame.bottom - 20 &&
      !occupied.some(r => r !== self && box.left < r.right + gap && box.right > r.left - gap &&
        box.top < r.bottom + gap && box.bottom > r.top - gap);
    placeMarkers(frame, occupied, fits);
    arrangeTownNames(map, towns, nameLayer, occupied, fits);
  };
  const refresh = () => {
    if (!nameLayer.hidden) refreshFrame ??= requestAnimationFrame(layoutNames);
  };
  addCoastalTiles(map, names => {
    towns = names.filter(place => !named.has(place.name)).sort((a, b) => a.rank - b.rank);
    refresh();
  });
  map.on("zoomstart", () => { nameLayer.hidden = true; });
  map.on("zoomend", () => { nameLayer.hidden = false; });
  map.on("moveend", refresh);
  map.once("unload", () => cancelAnimationFrame(refreshFrame));
  refresh();
  return refresh;
}

// Both map views use the same versioned tile URLs for this session.
let source;
async function loadSource() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch("https://tiles.openfreemap.org/planet", { signal: controller.signal });
    if (!response.ok) throw new Error("Map source unavailable");
    const { tiles, maxzoom } = await response.json();
    if (!tiles?.[0] || !Number.isFinite(maxzoom)) throw new Error("Map source unavailable");
    return { tiles, maxzoom };
  } finally {
    clearTimeout(timeout);
  }
}

export function coastalSource() {
  source ??= loadSource().catch(() => {
    source = null;
    return null;
  });
  return source;
}

async function readTile(url, signal) {
  const hit = tileCache.get(url);
  if (hit) {
    tileCache.delete(url);
    tileCache.set(url, hit);
    return hit;
  }

  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Map tile unavailable");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength <= tileCacheLimit && !tileCache.has(url)) {
    while (tileCache.size >= 80 || tileCacheBytes + buffer.byteLength > tileCacheLimit) {
      const [oldest, tile] = tileCache.entries().next().value;
      tileCache.delete(oldest);
      tileCacheBytes -= tile.byteLength;
    }
    tileCache.set(url, buffer);
    tileCacheBytes += buffer.byteLength;
  }
  return buffer;
}

async function drawRasterTile(canvas, coords, signal) {
  const image = new Image();
  const abort = () => { image.src = L.Util.emptyImageUrl; };
  signal.addEventListener("abort", abort, { once: true });
  try {
    image.src = L.Util.template(rasterUrl, coords);
    await image.decode();
    if (!signal.aborted) {
      const ctx = canvas.getContext("2d");
      const size = canvas.width - tileBleed;
      ctx.resetTransform();
      ctx.drawImage(image, 0, 0, size, size);
    }
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

function bleedTileEdges(canvas) {
  // Repeat the last row and column so fractional zoom cannot expose the map background.
  const ctx = canvas.getContext("2d");
  const size = canvas.width - tileBleed;
  ctx.resetTransform();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(canvas, size - 1, 0, 1, size, size, 0, tileBleed, size);
  ctx.drawImage(canvas, 0, size - 1, canvas.width, 1, 0, size, canvas.width, tileBleed);
}

const CoastalGrid = L.GridLayer.extend({
  _initTile(tile) {
    L.GridLayer.prototype._initTile.call(this, tile);
    const size = tileSize * tile.width / (tile.width - tileBleed);
    tile.style.width = tile.style.height = `${size}px`;
  },

  _abortLoading() {
    // Mirror Leaflet's raster layer: keep finished tiles as coverage while cancelling obsolete requests.
    for (const [key, tile] of Object.entries(this._tiles)) {
      if (tile.coords.z !== this._tileZoom && !tile.loaded) this._removeTile(key);
    }
  },
});

async function addCoastalTiles(map, updateNames) {
  let removed = false;
  map.once("unload", () => { removed = true; });
  const fallback = () => {
    if (removed) return;
    L.tileLayer(rasterUrl, {
      maxNativeZoom: 18, maxZoom: map.getMaxZoom(),
      attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    }).addTo(map);
  };

  try {
    const metadata = await coastalSource();
    if (!metadata) return fallback();
    const { tiles, maxzoom } = metadata;
    if (removed) return;
    // OpenFreeMap uses 512px tiles, one zoom below Leaflet’s 256px grid.
    const layer = new CoastalGrid({
      tileSize, updateWhenIdle: true, updateWhenZooming: true,
      maxNativeZoom: maxzoom + 1, maxZoom: map.getMaxZoom(), attribution,
    });
    const labels = new Map();
    const requests = new Map();
    layer.on("tileunload", ({ tile }) => {
      requests.get(tile)?.abort();
      requests.delete(tile);
      labels.delete(tile);
    });
    const refreshNames = () => {
      const zoom = Math.min(Math.round(map.getZoom()), maxzoom + 1);
      updateNames([...labels.values()].filter(tile => tile.z === zoom).flatMap(tile => tile.names));
    };
    layer.on("load", refreshNames);
    map.on("zoomend", refreshNames);
    map.once("unload", () => map.off("zoomend", refreshNames));
    layer.createTile = ({ x, y, z }, done) => {
      const canvas = document.createElement("canvas");
      const pixels = Math.round(tileSize * Math.min(window.devicePixelRatio || 1, 2));
      canvas.width = canvas.height = pixels + tileBleed;
      const coords = { x, y, z: z - 1 };
      const controller = new AbortController();
      const { signal } = controller;
      requests.set(canvas, controller);
      const finish = (error) => {
        requests.delete(canvas);
        if (!removed && !signal.aborted) done(error, canvas);
      };
      readTile(L.Util.template(tiles[0], coords), signal).then(buffer => {
        if (signal.aborted) return;
        const places = drawTile(canvas, buffer, z);
        labels.set(canvas, { z, names: towns(places, x, y, z) });
      }).catch(() => {
        if (!signal.aborted) return drawRasterTile(canvas, coords, signal);
      }).then(() => {
        if (!signal.aborted) bleedTileEdges(canvas);
      }).then(() => finish(null), finish);
      return canvas;
    };
    layer.addTo(map);
  } catch {
    fallback();
  }
}
