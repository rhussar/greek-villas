// WebKit desktop trackpads emit GestureEvents instead of wheel events.
export function bindTrackpadPinch(map, strength) {
  const container = map.getContainer();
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
    map.setZoomAround(anchor, map.getScaleZoom(event.scale ** strength, initialZoom), { animate: false });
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
