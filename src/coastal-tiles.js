import L from "leaflet";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

const attribution = '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>';
const tileSize = 512;
const water = "#7ad4ea";
const land = {
  rock: "#e9e6da", sand: "#f9eac4", farmland: "#e5efdb", grass: "#c0efda",
  wetland: "#afe8d7", wood: "#9be5c1", park: "#adeacc", residential: "#e9e8e3",
  industrial: "#e0e0da", commercial: "#e5e4df", building: "#d7d7d3",
};

function drawTile(canvas, buffer, zoom) {
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(buffer)));
  const ctx = canvas.getContext("2d");
  ctx.scale(canvas.width / tileSize, canvas.height / tileSize);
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

export async function addCoastalTiles(map, updateNames) {
  let removed = false;
  map.once("unload", () => { removed = true; });
  const fallback = () => {
    if (removed) return;
    L.tileLayer("https://tile.openstreetmap.de/{z}/{x}/{y}.png", {
      maxNativeZoom: 18, maxZoom: map.getMaxZoom(),
      attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    }).addTo(map);
  };

  try {
    const response = await fetch("https://tiles.openfreemap.org/planet");
    const { tiles, maxzoom } = await response.json();
    if (!tiles?.[0]) throw new Error("Map source unavailable");
    if (removed) return;
    // OpenFreeMap uses 512px tiles, one zoom below Leaflet’s 256px grid.
    const layer = L.gridLayer({ tileSize, maxNativeZoom: maxzoom + 1, maxZoom: map.getMaxZoom(), attribution });
    const labels = new Map();
    layer.on("tileunload", ({ tile }) => labels.delete(tile));
    layer.on("load", () => {
      const zoom = Math.min(Math.round(map.getZoom()), maxzoom + 1);
      updateNames([...labels.values()].filter(tile => tile.z === zoom).flatMap(tile => tile.names));
    });
    layer.createTile = ({ x, y, z }, done) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = tileSize * Math.min(window.devicePixelRatio || 1, 2);
      const url = L.Util.template(tiles[0], { x, y, z: z - 1 });
      fetch(url).then(response => {
        if (!response.ok) throw new Error("Map tile unavailable");
        return response.arrayBuffer();
      }).then(buffer => {
        if (removed || !map.hasLayer(layer)) return;
        const places = drawTile(canvas, buffer, z);
        if (canvas.isConnected) labels.set(canvas, { z, names: towns(places, x, y, z) });
        done(null, canvas);
      }).catch(error => {
        if (!removed && map.hasLayer(layer)) done(error, canvas);
      });
      return canvas;
    };
    layer.once("tileerror", () => {
      if (removed) return;
      map.removeLayer(layer);
      updateNames([]);
      fallback();
    });
    layer.addTo(map);
  } catch {
    fallback();
  }
}
