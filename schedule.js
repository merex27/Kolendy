function randomized(items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Use the same numeric order for the list, normal playback and the shared clock.
function trackNumber(track) {
  return Number(track.file.match(/^\s*\d+/)?.[0] ?? Infinity);
}
tracks.sort((a, b) => trackNumber(a) - trackNumber(b));
const lengths = tracks.map(track => Math.round(track.seconds * 1000));
const period = lengths.reduce((total, length) => total + length, 0);
let clockOffset = 0;

function livePosition(now = Date.now() + clockOffset) {
  let elapsed = now % period;
  let index = 0;
  while (elapsed >= lengths[index]) elapsed -= lengths[index++];
  return {
    track: tracks[index], seconds: elapsed / 1000,
    remaining: Math.ceil((lengths[index] - elapsed) / 1000)
  };
}

// HTTP Date is rounded to seconds. Intersect three samples taken at different
// points in the second to estimate the host clock without an external time API.
async function checkClock() {
  if (location.protocol === "file:") return;
  let low = -Infinity, high = Infinity;
  try {
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise(resolve => setTimeout(resolve, 330));
      const start = Date.now();
      const response = await fetch("snow.svg?clock=" + start, {
        method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(2500)
      });
      const end = Date.now();
      const date = Date.parse(response.headers.get("Date"));
      if (!response.ok || !Number.isFinite(date) || Number(response.headers.get("Age")) > 0) return;
      low = Math.max(low, date - end);
      high = Math.min(high, date + 1000 - start);
    }
    if (high > low && high - low < 900) {
      const offset = Math.round((high + low) / 2);
      clockOffset = Math.abs(offset) < 200 ? 0 : offset;
    }
  } catch {
    // Offline and static hosts without fresh Date headers use the device clock.
  }
}
