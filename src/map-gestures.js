import L from "leaflet";

const PINCH_STRENGTH = 3.5;
const TRACKPAD_PIXELS_PER_ZOOM = 9;
const TRACKPAD_IDLE_MS = 110;

class PinchMap extends L.Map {
  getScaleZoom(scale, fromZoom) {
    // Leaflet uses this conversion for fitting bounds as well as finger pinches.
    return super.getScaleZoom(this.touchZoom?._zooming ? scale ** PINCH_STRENGTH : scale, fromZoom);
  }
}

export function createPinchMap(container, options) {
  const map = new PinchMap(container, { touchZoom: true, bounceAtZoomLimits: false, ...options });
  bindTrackpadPinch(map);
  return map;
}

function bindTrackpadPinch(map) {
  const container = map.getContainer();
  let frame;
  let idleTimer;
  let delta = 0;
  let anchor;
  let moving = false;
  let gestureScale;

  function move() {
    frame = undefined;
    const change = delta;
    delta = 0;
    if (!change || map._animatingZoom || map.touchZoom?._zooming) return;

    const startZoom = map.getZoom();
    const zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), startZoom + change));
    if (zoom === startZoom) return;
    if (!moving) {
      map._stop();
      map._moveStart(true);
      moving = true;
    }

    const scale = map.getZoomScale(zoom, startZoom);
    const offset = anchor.subtract(map.getSize().divideBy(2)).multiplyBy(scale - 1);
    const center = map.unproject(map.project(map.getCenter(), zoom).add(offset), zoom);
    // Use Leaflet's touch-zoom lifecycle so each frame moves the tiles without resetting the grid.
    map._move(center, zoom, { pinch: true, round: false });
  }

  function queue(change, event) {
    if (!Number.isFinite(change) || change === 0) return;
    delta += change;
    anchor = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? map.mouseEventToContainerPoint(event)
      : map.getSize().divideBy(2);
    frame ??= requestAnimationFrame(move);
  }

  function finish() {
    clearTimeout(idleTimer);
    cancelAnimationFrame(frame);
    move();
    if (!moving) return;
    moving = false;
    map._moveEnd(true);
    map.fire("viewreset");
  }

  const wheel = (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (gestureScale !== undefined) return;
    queue(L.DomEvent.getWheelDelta(event) / TRACKPAD_PIXELS_PER_ZOOM, event);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(finish, TRACKPAD_IDLE_MS);
  };

  // Safari on desktop supplies a cumulative scale through GestureEvents.
  const start = (event) => {
    event.preventDefault();
    finish();
    gestureScale = 1;
  };
  const change = (event) => {
    if (gestureScale === undefined || !Number.isFinite(event.scale) || event.scale <= 0) return;
    event.preventDefault();
    queue(Math.log2(event.scale / gestureScale) * PINCH_STRENGTH, event);
    gestureScale = event.scale;
  };
  const end = (event) => {
    event.preventDefault();
    gestureScale = undefined;
    finish();
  };

  container.addEventListener("wheel", wheel, { capture: true, passive: false });
  if (!navigator.maxTouchPoints) {
    container.addEventListener("gesturestart", start, { passive: false });
    container.addEventListener("gesturechange", change, { passive: false });
    container.addEventListener("gestureend", end, { passive: false });
  }
  map.once("unload", () => {
    clearTimeout(idleTimer);
    cancelAnimationFrame(frame);
    container.removeEventListener("wheel", wheel, true);
    container.removeEventListener("gesturestart", start);
    container.removeEventListener("gesturechange", change);
    container.removeEventListener("gestureend", end);
  });
}
