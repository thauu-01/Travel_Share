import {
  GeoRoutesClient,
  CalculateRouteMatrixCommand,
  CalculateRoutesCommand
} from '@aws-sdk/client-geo-routes';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import ApiError from '../utils/apiError.js';

const VALID_TRAVEL_MODES = new Set(['Car', 'Pedestrian', 'Scooter']);

const SPEED_METERS_PER_SECOND = {
  Car: 11.1,        // ~40 km/h average urban/inter-city Vietnam speed
  Scooter: 8.9,     // ~32 km/h urban motorbike speed
  Pedestrian: 1.33  // ~4.8 km/h walking speed
};

const EARTH_RADIUS_METERS = 6371000;
const ROAD_TORTUOSITY_FACTOR = 1.32;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine distance in meters scaled by road tortuosity factor for realistic local mock routing.
 */
function estimateRoadDistanceMeters(a, b) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const straightMeters = 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));

  return Math.round(straightMeters * ROAD_TORTUOSITY_FACTOR);
}

function validateCoordinatePoint(point, label = 'điểm') {
  if (!point || typeof point !== 'object') {
    throw ApiError.badRequest(`Thiếu thông tin tọa độ cho ${label}`);
  }
  const lat = Number(point?.lat ?? point?.latitude);
  const lng = Number(point?.lng ?? point?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw ApiError.badRequest(`Tọa độ không hợp lệ tại ${label}`);
  }
  return {
    ...point,
    name: point?.name || label,
    lat,
    lng
  };
}

function validateTravelMode(travelMode = 'Car') {
  if (!VALID_TRAVEL_MODES.has(travelMode)) {
    throw ApiError.badRequest('Phương tiện không hợp lệ (chỉ hỗ trợ Car, Scooter, Pedestrian)');
  }
  return travelMode;
}

function validateWaypoints(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    throw ApiError.badRequest('Cần ít nhất 2 điểm đến có tọa độ (lat, lng) để tính lộ trình');
  }
  if (waypoints.length > 25) {
    throw ApiError.badRequest('Hỗ trợ tối đa 25 điểm đến trong một ma trận lộ trình');
  }

  return waypoints.map((wp, index) => validateCoordinatePoint(wp, `điểm thứ ${index + 1}`));
}

function generateMockRouteMatrix(normalizedWaypoints, travelMode) {
  const speed = SPEED_METERS_PER_SECOND[travelMode] || SPEED_METERS_PER_SECOND.Car;
  return normalizedWaypoints.map((origin, i) =>
    normalizedWaypoints.map((dest, j) => {
      if (i === j) {
        return { Distance: 0, DurationSeconds: 0 };
      }
      const distanceMeters = estimateRoadDistanceMeters(origin, dest);
      const durationSeconds = Math.max(60, Math.round(distanceMeters / speed));
      return {
        Distance: distanceMeters,
        DurationSeconds: durationSeconds
      };
    })
  );
}

function normalizeAwsRoutingMatrix(rawMatrix = []) {
  return rawMatrix.map((row) =>
    row.map((cell) => ({
      Distance: Number(cell?.Distance ?? 0),
      DurationSeconds: Number(cell?.Duration ?? cell?.DurationSeconds ?? 0)
    }))
  );
}

/**
 * Calculate an N x N travel distance & duration matrix via Amazon Location Service Routes API v2
 * (or deterministic Haversine road-scaled mock locally).
 * Privacy rule: Never log raw user coordinates.
 */
export async function calculateRouteMatrix(waypoints, travelMode = 'Car') {
  const normalizedWaypoints = validateWaypoints(waypoints);
  const safeMode = validateTravelMode(travelMode);

  if (!isAWSEnabled()) {
    console.info(`[Location Mock] Calculating ${safeMode} route matrix for ${normalizedWaypoints.length} stops`);
    return {
      waypoints: normalizedWaypoints,
      routeMatrix: generateMockRouteMatrix(normalizedWaypoints, safeMode),
      travelMode: safeMode,
      isMock: true
    };
  }

  const client = new GeoRoutesClient({ region: awsConfig.region });
  // Amazon Location Service expects [lng, lat]
  const positions = normalizedWaypoints.map((wp) => ({ Position: [wp.lng, wp.lat] }));

  const command = new CalculateRouteMatrixCommand({
    Origins: positions,
    Destinations: positions,
    TravelMode: safeMode
  });

  const response = await client.send(command);
  const rawMatrix = response?.RoutingMatrix || response?.RouteMatrix || [];

  return {
    waypoints: normalizedWaypoints,
    routeMatrix: normalizeAwsRoutingMatrix(rawMatrix),
    travelMode: safeMode,
    isMock: false
  };
}

/**
 * Generate a multi-point curved road-like path and Vietnamese turn-by-turn steps
 * between two stops for local Mock mode (never a plain 2-point straight line).
 */
function buildCurvedMockLegGeometry(from, to, segmentCount = 12) {
  const dLat = to.lat - from.lat;
  const dLng = to.lng - from.lng;
  const len = Math.hypot(dLat, dLng) || 1e-6;
  // Unit perpendicular vector for gentle arterial/urban curvature
  const perpLat = -dLng / len;
  const perpLng = dLat / len;
  const amplitude = Math.min(0.012, len * 0.14);

  const coords = [];
  for (let i = 0; i <= segmentCount; i++) {
    const t = i / segmentCount;
    const wave = Math.sin(t * Math.PI) * amplitude + Math.sin(t * Math.PI * 2) * (amplitude * 0.35);
    coords.push([
      Number((from.lat + dLat * t + perpLat * wave).toFixed(6)),
      Number((from.lng + dLng * t + perpLng * wave).toFixed(6))
    ]);
  }
  return coords;
}

function buildMockTurnSteps(fromName, toName, distanceMeters, durationSeconds, travelMode, isFinalLeg) {
  const modeLabel = travelMode === 'Pedestrian' ? 'đi bộ' : travelMode === 'Scooter' ? 'chạy xe máy' : 'lái xe';
  const step1Dist = Math.max(50, Math.round(distanceMeters * 0.25));
  const step2Dist = Math.max(50, Math.round(distanceMeters * 0.5));
  const step3Dist = Math.max(20, distanceMeters - step1Dist - step2Dist);

  const step1Dur = Math.max(15, Math.round(durationSeconds * 0.25));
  const step2Dur = Math.max(20, Math.round(durationSeconds * 0.5));
  const step3Dur = Math.max(15, durationSeconds - step1Dur - step2Dur);

  return [
    {
      type: 'Depart',
      instruction: `Xuất phát từ ${fromName}, ${modeLabel} ra trục đường chính`,
      distanceMeters: step1Dist,
      durationSeconds: step1Dur
    },
    {
      type: 'Continue',
      instruction: `Tiếp tục đi thẳng theo tuyến đường hướng về ${toName}`,
      distanceMeters: step2Dist,
      durationSeconds: step2Dur
    },
    {
      type: isFinalLeg ? 'Arrive' : 'Turn',
      instruction: isFinalLeg
        ? `Rẽ vào lối tiếp cận và đến điểm đích: ${toName}`
        : `Rẽ theo biển chỉ dẫn để đến điểm dừng ${toName}`,
      distanceMeters: step3Dist,
      durationSeconds: step3Dur
    }
  ];
}

function buildMockRoutes({ origin, destination, waypoints, travelMode }) {
  const orderedStops = [origin, ...waypoints, destination];
  const speed = SPEED_METERS_PER_SECOND[travelMode] || SPEED_METERS_PER_SECOND.Car;

  let totalDistanceMeters = 0;
  let totalDurationSeconds = 0;
  const polylineCoordinates = [];
  const legs = [];
  const steps = [];

  for (let i = 0; i < orderedStops.length - 1; i++) {
    const from = orderedStops[i];
    const to = orderedStops[i + 1];
    const dist = estimateRoadDistanceMeters(from, to);
    const dur = Math.max(60, Math.round(dist / speed));

    totalDistanceMeters += dist;
    totalDurationSeconds += dur;

    const legCoords = buildCurvedMockLegGeometry(from, to, 12);
    if (i === 0) {
      polylineCoordinates.push(...legCoords);
    } else {
      polylineCoordinates.push(...legCoords.slice(1));
    }

    legs.push({
      from: from.name,
      to: to.name,
      distanceMeters: dist,
      durationSeconds: dur
    });

    const legSteps = buildMockTurnSteps(
      from.name,
      to.name,
      dist,
      dur,
      travelMode,
      i === orderedStops.length - 2
    );
    steps.push(...legSteps);
  }

  return {
    travelMode,
    isMock: true,
    totalDistanceMeters,
    totalDurationSeconds,
    polylineCoordinates,
    legs,
    steps
  };
}

function formatAwsStepInstruction(step) {
  if (step?.Instruction) return step.Instruction;
  const roadName =
    step?.NextRoad?.RoadName?.[0]?.Value ||
    step?.CurrentRoad?.RoadName?.[0]?.Value ||
    '';

  const typeLabelMap = {
    Depart: 'Xuất phát',
    Continue: 'Đi thẳng',
    ContinueHighway: 'Tiếp tục trên đường lớn',
    Turn: 'Rẽ',
    Keep: 'Đi theo làn',
    EnterHighway: 'Vào đường lớn',
    Exit: 'Ra khỏi tuyến',
    Ramp: 'Đi vào đường dẫn',
    RoundaboutEnter: 'Vào vòng xuyến',
    RoundaboutExit: 'Ra khỏi vòng xuyến',
    RoundaboutPass: 'Qua vòng xuyến',
    UTurn: 'Quay đầu',
    Arrive: 'Đã đến điểm đến'
  };

  const base = typeLabelMap[step?.Type] || 'Di chuyển';
  return roadName ? `${base} vào ${roadName}` : base;
}

/**
 * Calculate full route geometry + turn-by-turn steps from origin to destination
 * (with optional ordered intermediate waypoints) via Amazon Location Routes v2 CalculateRoutesCommand.
 * Converts AWS [lng, lat] coordinates cleanly into Leaflet [lat, lng].
 */
export async function calculateRoutes({ origin, destination, waypoints = [], travelMode = 'Car' }) {
  const safeOrigin = validateCoordinatePoint(origin, 'điểm xuất phát');
  const safeDestination = validateCoordinatePoint(destination, 'điểm đích');
  const safeMode = validateTravelMode(travelMode);

  if (!Array.isArray(waypoints)) {
    throw ApiError.badRequest('waypoints phải là một mảng');
  }
  if (waypoints.length > 23) {
    throw ApiError.badRequest('Hỗ trợ tối đa 23 điểm dừng trung gian');
  }
  const safeWaypoints = waypoints.map((wp, idx) => validateCoordinatePoint(wp, `điểm dừng ${idx + 1}`));

  if (!isAWSEnabled()) {
    console.info(`[Location Mock] Calculating ${safeMode} route for ${2 + safeWaypoints.length} stops`);
    return buildMockRoutes({
      origin: safeOrigin,
      destination: safeDestination,
      waypoints: safeWaypoints,
      travelMode: safeMode
    });
  }

  const client = new GeoRoutesClient({ region: awsConfig.region });
  // Amazon Location Service strictly uses [longitude, latitude]
  const commandInput = {
    Origin: [safeOrigin.lng, safeOrigin.lat],
    Destination: [safeDestination.lng, safeDestination.lat],
    TravelMode: safeMode,
    LegGeometryFormat: 'Simple',
    LegAdditionalFeatures: ['Summary', 'TravelStepInstructions'],
    InstructionsMeasurementSystem: 'Metric',
    Languages: ['vi', 'en']
  };

  if (safeWaypoints.length > 0) {
    commandInput.Waypoints = safeWaypoints.map((wp) => ({
      Position: [wp.lng, wp.lat]
    }));
  }

  const response = await client.send(new CalculateRoutesCommand(commandInput));
  const primaryRoute = response?.Routes?.[0];
  if (!primaryRoute) {
    throw ApiError.notFound('Không tìm thấy tuyến đường phù hợp giữa các tọa độ này');
  }

  const orderedStops = [safeOrigin, ...safeWaypoints, safeDestination];
  const polylineCoordinates = [];
  const legs = [];
  const steps = [];

  let computedDistance = 0;
  let computedDuration = 0;

  (primaryRoute.Legs || []).forEach((leg, idx) => {
    const lineString = leg?.Geometry?.LineString || [];
    // Convert AWS [lng, lat] -> Leaflet [lat, lng]
    const latLngLine = lineString.map(([lng, lat]) => [lat, lng]);
    if (idx === 0) {
      polylineCoordinates.push(...latLngLine);
    } else {
      polylineCoordinates.push(...latLngLine.slice(1));
    }

    const details = leg?.VehicleLegDetails || leg?.PedestrianLegDetails || {};
    const dist = Number(details?.Summary?.Overview?.Distance ?? 0);
    const dur = Number(details?.Summary?.Overview?.Duration ?? 0);
    computedDistance += dist;
    computedDuration += dur;

    legs.push({
      from: orderedStops[idx]?.name || `Điểm ${idx + 1}`,
      to: orderedStops[idx + 1]?.name || `Điểm ${idx + 2}`,
      distanceMeters: dist,
      durationSeconds: dur
    });

    (details?.TravelSteps || []).forEach((st) => {
      steps.push({
        type: st?.Type || 'Continue',
        instruction: formatAwsStepInstruction(st),
        distanceMeters: Number(st?.Distance ?? 0),
        durationSeconds: Number(st?.Duration ?? 0)
      });
    });
  });

  return {
    travelMode: safeMode,
    isMock: false,
    totalDistanceMeters: Number(primaryRoute?.Summary?.Distance ?? computedDistance),
    totalDurationSeconds: Number(primaryRoute?.Summary?.Duration ?? computedDuration),
    polylineCoordinates,
    legs,
    steps
  };
}

function computeSequentialMetrics(indices, routeMatrix) {
  let totalDistanceMeters = 0;
  let totalDurationSeconds = 0;

  for (let k = 0; k < indices.length - 1; k++) {
    const cell = routeMatrix[indices[k]]?.[indices[k + 1]];
    if (cell) {
      totalDistanceMeters += Number(cell.Distance || 0);
      totalDurationSeconds += Number(cell.DurationSeconds ?? cell.Duration ?? 0);
    }
  }

  return { totalDistanceMeters, totalDurationSeconds };
}

/**
 * Solve Nearest Neighbor TSP starting from waypoint 0 using the distance matrix.
 */
export function optimizeWaypointOrder(waypoints, routeMatrix) {
  const count = waypoints.length;
  const originalIndices = Array.from({ length: count }, (_, i) => i);
  const visited = new Set([0]);
  const optimizedIndices = [0];

  let current = 0;
  while (optimizedIndices.length < count) {
    let nearestIdx = -1;
    let nearestDist = Infinity;

    for (let candidate = 0; candidate < count; candidate++) {
      if (visited.has(candidate)) continue;
      const dist = Number(routeMatrix[current]?.[candidate]?.Distance ?? Infinity);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = candidate;
      }
    }

    if (nearestIdx === -1) break;
    visited.add(nearestIdx);
    optimizedIndices.push(nearestIdx);
    current = nearestIdx;
  }

  const originalMetrics = computeSequentialMetrics(originalIndices, routeMatrix);
  const optimizedMetrics = computeSequentialMetrics(optimizedIndices, routeMatrix);

  const legs = [];
  const optimizedWaypoints = optimizedIndices.map((origIdx, orderPos) => {
    const wp = waypoints[origIdx];
    let legDistanceMeters = 0;
    let legDurationSeconds = 0;

    if (orderPos > 0) {
      const prevIdx = optimizedIndices[orderPos - 1];
      const cell = routeMatrix[prevIdx]?.[origIdx];
      legDistanceMeters = Number(cell?.Distance || 0);
      legDurationSeconds = Number(cell?.DurationSeconds ?? cell?.Duration ?? 0);
      legs.push({
        from: waypoints[prevIdx].name,
        to: wp.name,
        distanceMeters: legDistanceMeters,
        durationSeconds: legDurationSeconds
      });
    }

    return {
      ...wp,
      originalIndex: origIdx,
      optimizedOrder: orderPos + 1,
      legDistanceMeters,
      legDurationSeconds
    };
  });

  const savedDistanceMeters = Math.max(
    0,
    originalMetrics.totalDistanceMeters - optimizedMetrics.totalDistanceMeters
  );
  const savedPercentage =
    originalMetrics.totalDistanceMeters > 0
      ? Math.round((savedDistanceMeters / originalMetrics.totalDistanceMeters) * 100)
      : 0;

  return {
    optimizedIndices,
    optimizedWaypoints,
    legs,
    originalTotalDistanceMeters: originalMetrics.totalDistanceMeters,
    originalTotalDurationSeconds: originalMetrics.totalDurationSeconds,
    optimizedTotalDistanceMeters: optimizedMetrics.totalDistanceMeters,
    optimizedTotalDurationSeconds: optimizedMetrics.totalDurationSeconds,
    savedDistanceMeters,
    savedPercentage,
    polylineCoordinates: optimizedWaypoints.map((w) => [w.lat, w.lng]),
    originalPolylineCoordinates: waypoints.map((w) => [w.lat, w.lng])
  };
}

export default {
  calculateRouteMatrix,
  calculateRoutes,
  optimizeWaypointOrder
};
