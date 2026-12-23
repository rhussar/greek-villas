import L from "leaflet";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

const attribution = '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>';
const tileSize = 512;
const land = {
  sand: "#f8e0af", farmland: "#e8edd9", grass: "#dbe9ca", wetland: "#dbe9ca",
  wood: "#c5ddbf", rock: "#e6e2d5", residential: "#ece5da", park: "#d6e7ca",
};

function drawTile(canvas, buffer) {
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(buffer)));
  const ctx = canvas.getContext("2d");
  ctx.scale(canvas.width / tileSize, canvas.height / tileSize);
  ctx.fillStyle = "#f5f1e6";
  ctx.fillRect(0, 0, tileSize, tileSize);
  ctx.lineCap = ctx.lineJoin = "round";

  const paths = new Map();
  const shore = new Path2D();
  for (const key of ["landcover", "landuse", "transportation", "water", "waterway", "aeroway"]) {
    const layer = layers[key];
    if (!layer) continue;
    const scale = tileSize / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const kind = feature.properties.class;
      const group = key === "water" && kind !== "ocean" ? "lake" : kind;
      if (!paths.has(group)) paths.set(group, new Path2D());
      const path = paths.get(group);
      for (const ring of feature.loadGeometry()) {
        path.moveTo(ring[0].x * scale, ring[0].y * scale);
        if (kind === "ocean") shore.moveTo(ring[0].x * scale, ring[0].y * scale);
        for (let j = 1; j < ring.length; j++) {
          const a = ring[j - 1], b = ring[j];
          const x = b.x * scale, y = b.y * scale;
          path.lineTo(x, y);
          if (kind !== "ocean") continue;
          // Exclude straight tile boundaries from the pale coastal band.
          const edge = ["x", "y"].some(k => a[k] === b[k] && (a[k] <= 0 || a[k] >= layer.extent));
          if (edge) shore.moveTo(x, y);
          else shore.lineTo(x, y);
        }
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
  ctx.fillStyle = "#addce2";
  if (paths.has("lake")) ctx.fill(paths.get("lake"));
  stroke(["stream", "river"], "#addce2", 1.1);
  ctx.setLineDash([3, 4]);
  stroke(["path", "track"], "#bdaf98", 1);
  ctx.setLineDash([]);
  const streets = ["minor", "service"];
  const main = ["primary", "secondary", "tertiary", "trunk", "motorway"];
  stroke(streets, "#d9d1c1", 3.2);
  stroke(streets, "#ffffff", 2);
  stroke(main, "#d5ba8c", 4.4);
  stroke(main, "#ffdc9e", 3);
  stroke(["runway", "taxiway"], "#bfc4c0", 5);

  const sea = paths.get("ocean");
  if (!sea) return;
  ctx.fillStyle = "#99d5e2";
  ctx.fill(sea);
  ctx.clip(sea);
  ctx.strokeStyle = "rgba(228,255,239,.085)";
  for (let n = 8; n > 0; n--) {
    ctx.lineWidth = 1.35 * n * n;
    ctx.stroke(shore);
  }
}

export async function addCoastalTiles(map) {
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
    layer.createTile = ({ x, y, z }, done) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = tileSize * Math.min(window.devicePixelRatio || 1, 2);
      const url = L.Util.template(tiles[0], { x, y, z: z - 1 });
      fetch(url).then(response => {
        if (!response.ok) throw new Error("Map tile unavailable");
        return response.arrayBuffer();
      }).then(buffer => {
        if (removed || !map.hasLayer(layer)) return;
        drawTile(canvas, buffer);
        done(null, canvas);
      }).catch(error => {
        if (!removed && map.hasLayer(layer)) done(error, canvas);
      });
      return canvas;
    };
    layer.once("tileerror", () => {
      if (removed) return;
      map.removeLayer(layer);
      fallback();
    });
    layer.addTo(map);
  } catch {
    fallback();
  }
}
