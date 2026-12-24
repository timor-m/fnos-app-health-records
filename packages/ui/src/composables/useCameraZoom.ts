import { computed, ref } from 'vue';

type Range = { min: number; max: number; step?: number };
type Session = { track: MediaStreamTrack; range: Range; pending?: number };

function readZoom(track: MediaStreamTrack) {
  return (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
}

function snap(value: number, { min, max, step }: Range) {
  const bounded = Math.max(min, Math.min(value, max));
  if (!step || step <= 0) return +bounded.toFixed(3);
  const ticks = Math.min(Math.round((bounded - min) / step), Math.floor((max - min) / step + 1e-6));
  return +(min + ticks * step).toFixed(6);
}

export function useCameraZoom() {
  const digital = ref(false);
  const presets = ref<number[]>([]);
  const zoom = ref(1);
  const adjusting = ref(false);
  // Only crop the part of the requested zoom that the camera has not applied.
  const optical = ref(1);
  const crop = computed(() => Math.max(1, zoom.value / optical.value));
  let session: Session | undefined;
  let pinch: { distance: number; start: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function resetZoom() {
    clearTimeout(timer);
    session = pinch = undefined;
    adjusting.value = false;
    digital.value = false;
    presets.value = [];
    optical.value = zoom.value = 1;
  }

  function useDigital(value = 1) {
    resetZoom();
    digital.value = true;
    presets.value = [1, 2, 3];
    zoom.value = Math.min(3, Math.max(1, value));
  }

  function initZoom(track?: MediaStreamTrack) {
    useDigital();
    if (!track?.applyConstraints) return;
    try {
      const range = (track.getCapabilities() as MediaTrackCapabilities & { zoom?: Range }).zoom;
      if (!range || !(range.min > 0 && range.max > range.min && Number.isFinite(range.max))) return;
      const actual = readZoom(track);
      if (actual == null || !(actual >= range.min && actual <= range.max)) return;
      const stops = [range.min, 1, 2, 3, 5].filter(n => n >= range.min && n <= range.max);
      if (stops.length < 3) stops.push(range.max);
      const values = [...new Set(stops.map(n => snap(n, range)))];
      if (values.length < 2) return;
      digital.value = false;
      presets.value = values;
      optical.value = zoom.value = actual;
      session = { track, range };
    } catch { /* Camera access can be available without zoom permissions. */ }
  }

  async function setZoom(value: number) {
    if (digital.value) {
      zoom.value = snap(value, { min: 1, max: 3, step: 0.1 });
      return;
    }
    const active = session;
    if (!active) return;
    const requested = snap(value, active.range);
    zoom.value = requested;
    active.pending = requested;
    if (adjusting.value) return;
    adjusting.value = true;
    const stopsBeforeTimeout = presets.value;
    let slow = false;
    try {
      while (active.pending !== undefined) {
        const target: number = active.pending;
        active.pending = undefined;
        if (Math.abs(target - optical.value) < 1e-6) continue;
        const previous = optical.value;
        timer = setTimeout(() => {
          if (session !== active) return;
          // Keep the last requested framing, even if the driver replies late.
          slow = true;
          digital.value = true;
          adjusting.value = false;
          presets.value = [1, 2, 3];
          zoom.value = Math.min(3, Math.max(1, zoom.value));
        }, 450);
        await active.track.applyConstraints({ advanced: [{ zoom: target } as MediaTrackConstraintSet] });
        if (session !== active) return;
        clearTimeout(timer);
        const actual = readZoom(active.track);
        if (actual == null || !(actual >= active.range.min && actual <= active.range.max) ||
            Math.abs(actual - previous) < 1e-6) {
          useDigital(zoom.value / previous);
          return;
        }
        optical.value = actual;
        if (slow) {
          // A late hardware change must not multiply the digital crop.
          digital.value = false;
          presets.value = stopsBeforeTimeout;
          adjusting.value = true;
          slow = false;
          const latest = snap(zoom.value, active.range);
          if (latest === target) zoom.value = actual;
          else active.pending = zoom.value = latest;
        } else if (active.pending === undefined) zoom.value = actual;
      }
    } catch {
      if (session === active) useDigital(zoom.value / optical.value);
    } finally {
      if (session === active) {
        clearTimeout(timer);
        adjusting.value = false;
      }
    }
  }

  function onPinch(event: TouchEvent) {
    const touches = event.touches;
    if ((!session && !digital.value) || touches.length !== 2 || event.type === 'touchcancel') {
      pinch = undefined;
      return;
    }
    const [a, b] = [touches[0], touches[1]];
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (!distance) return;
    if (!pinch || event.type === 'touchstart') pinch = { distance, start: zoom.value };
    else void setZoom(pinch.start * distance / pinch.distance);
  }

  return { crop, digital, presets, zoom, adjusting, initZoom, resetZoom, setZoom, onPinch };
}
