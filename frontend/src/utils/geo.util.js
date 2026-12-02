const EARTH_RADIUS_METERS = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine distance between two { lat, lng } coordinates in meters.
 */
export function haversineDistanceMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Shortest distance in meters from a point { lat, lng } to a line segment [lat1, lng1] -> [lat2, lng2].
 */
function pointToSegmentMeters(point, segStart, segEnd) {
  const refLatRad = toRad(point.lat);
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos(refLatRad);

  const px = (point.lng - segStart[1]) * metersPerDegLng;
  const py = (point.lat - segStart[0]) * metersPerDegLat;
  const dx = (segEnd[1] - segStart[1]) * metersPerDegLng;
  const dy = (segEnd[0] - segStart[0]) * metersPerDegLat;

  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px, py);
  }

  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
  const projX = t * dx;
  const projY = t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Compute minimum distance in meters from point { lat, lng } to a [[lat, lng], ...] polyline.
 */
export function minDistanceToPolylineMeters(point, polylineCoords = []) {
  if (!point || !Array.isArray(polylineCoords) || polylineCoords.length === 0) {
    return Infinity;
  }
  if (polylineCoords.length === 1) {
    return haversineDistanceMeters(point, { lat: polylineCoords[0][0], lng: polylineCoords[0][1] });
  }

  let minDist = Infinity;
  for (let i = 0; i < polylineCoords.length - 1; i++) {
    const d = pointToSegmentMeters(point, polylineCoords[i], polylineCoords[i + 1]);
    if (d < minDist) minDist = d;
  }
  return minDist;
}
