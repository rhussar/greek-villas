export function readCoordinates(property) {
  const { lat, lng } = property?.map ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export function hasCoordinates(property) {
  return readCoordinates(property) != null;
}

export function pointInPolygon(lat, lng, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i].lat;
    const xi = ring[i].lng;
    const yj = ring[j].lat;
    const xj = ring[j].lng;
    const intersects =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function compactPrice(priceEur) {
  if (!Number.isFinite(priceEur)) return "—";
  if (priceEur >= 1_000_000) {
    const millions = priceEur / 1_000_000;
    const text = millions.toFixed(2).replace(/\.?0+$/, "");
    return `€${text}M`;
  }
  if (priceEur >= 1000) return `€${Math.round(priceEur / 1000)}k`;
  return `€${Math.round(priceEur)}`;
}

export function simplifyRing(points, minDistance = 0.00018) {
  if (points.length <= 3) return points.slice();
  const simplified = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = simplified[simplified.length - 1];
    const next = points[i];
    if (Math.hypot(next.lat - prev.lat, next.lng - prev.lng) >= minDistance) {
      simplified.push(next);
    }
  }
  simplified.push(points[points.length - 1]);
  return simplified.length >= 3 ? simplified : points.slice();
}

// Keep the geographic anchor fixed. Move only labels whose hit areas collide,
// choosing the closest free edge of the labels in the same column.
export function priceOffsets(points, width, height) {
  const occupied = [];
  return points.map(({ x, y }) => {
    const column = occupied.filter(pin => Math.abs(pin.x - x) < width);
    const free = bottom => column.every(pin => Math.abs(pin.y - bottom) >= height);
    let bottom = y;
    if (!free(y)) {
      bottom = column.flatMap(pin => [pin.y - height, pin.y + height])
        .filter(free).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0];
    }
    occupied.push({ x, y: bottom });
    return bottom - y;
  });
}

// Collapse dense groups at overview zoom. Keep pairs and triples directly selectable.
export function priceGroups(points, width, height) {
  const remaining = new Set(points);
  const groups = [];
  for (const point of points) {
    if (!remaining.has(point)) continue;
    const nearby = [...remaining].filter(other =>
      Math.abs(point.x - other.x) < width && Math.abs(point.y - other.y) < height);
    if (nearby.length < 4) continue;
    groups.push(nearby);
    for (const member of nearby) remaining.delete(member);
  }
  return groups;
}
