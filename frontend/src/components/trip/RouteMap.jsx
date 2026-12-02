import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Circle,
  useMap,
  useMapEvents
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import toast from 'react-hot-toast';
import {
  FiNavigation,
  FiClock,
  FiTrendingDown,
  FiMapPin,
  FiZap,
  FiCrosshair,
  FiAlertTriangle,
  FiPlay,
  FiSquare,
  FiList
} from 'react-icons/fi';
import awsAPI from '../../services/aws.api';
import { minDistanceToPolylineMeters } from '../../utils/geo.util';

const TRAVEL_MODES = [
  { id: 'Car', label: '🚗 Ô tô' },
  { id: 'Scooter', label: '🛵 Xe máy' },
  { id: 'Pedestrian', label: '🚶 Đi bộ' }
];

const GEOLOCATION_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0
};

const REROUTE_DISTANCE_THRESHOLD_METERS = 50;
const REROUTE_COOLDOWN_MS = 30000;

function createNumberedIcon(num, isOptimized = false) {
  const bg = isOptimized ? '#059669' : '#2563eb';
  return L.divIcon({
    className: 'custom-route-marker',
    html: `<div style="background:${bg};color:#fff;width:28px;height:28px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);">${num}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });
}

function createDestinationIcon() {
  return L.divIcon({
    className: 'custom-destination-marker',
    html: `<div style="background:#e11d48;color:#fff;width:32px;height:32px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(225,29,72,0.45);">🏁</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });
}

function createUserLocationIcon() {
  return L.divIcon({
    className: 'custom-user-location-marker',
    html: `<div style="position:relative;width:26px;height:26px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;inset:-4px;border-radius:9999px;background:rgba(14,165,233,0.28);border:1.5px solid rgba(14,165,233,0.6);"></span>
      <span style="width:16px;height:16px;border-radius:9999px;background:#0284c7;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(2,132,199,0.55);display:block;"></span>
    </div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13]
  });
}

function FitBoundsController({ points, fitSignal, panTarget }) {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => {
    const pts = pointsRef.current;
    if (!fitSignal || !pts || pts.length === 0) return;
    if (pts.length === 1) {
      map.setView([pts[0].lat, pts[0].lng], 14);
      return;
    }
    const bounds = L.latLngBounds(pts.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, { padding: [42, 42], maxZoom: 15 });
  }, [fitSignal, map]);

  useEffect(() => {
    if (panTarget?.lat && panTarget?.lng) {
      map.setView([panTarget.lat, panTarget.lng], Math.max(map.getZoom(), 15), { animate: true });
    }
  }, [panTarget, map]);

  return null;
}

function MapClickOriginSetter({ enabled, onPickOrigin }) {
  useMapEvents({
    click(e) {
      if (enabled && onPickOrigin) {
        onPickOrigin({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
          accuracy: 0,
          isManual: true
        });
      }
    }
  });
  return null;
}

function formatDistance(meters = 0) {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds = 0) {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} phút`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} giờ ${rem} phút` : `${hrs} giờ`;
}

function formatStepIcon(type) {
  switch (type) {
    case 'Depart': return '🚩';
    case 'Arrive': return '🏁';
    case 'Turn':
    case 'RoundaboutEnter':
    case 'RoundaboutExit':
      return '↪️';
    default: return '⬆️';
  }
}

function getGeolocationErrorMessage(error) {
  if (!error) return 'Không thể xác định vị trí hiện tại. Vui lòng chọn điểm xuất phát thủ công trên bản đồ.';
  switch (error.code) {
    case 1:
      return 'Bạn đã từ chối quyền truy cập vị trí. Hãy cấp quyền trong cài đặt trình duyệt hoặc bấm trực tiếp lên bản đồ để chọn điểm xuất phát.';
    case 2:
      return 'Không thể xác định được vị trí (tín hiệu GPS/mạng không khả dụng). Vui lòng bấm lên bản đồ để chọn điểm xuất phát thủ công.';
    case 3:
      return 'Hết thời gian chờ lấy vị trí (10 giây). Vui lòng bấm "Vị trí của tôi" để thử lại hoặc bấm lên bản đồ để chọn thủ công.';
    default:
      return 'Lỗi định vị trình duyệt. Vui lòng bấm lên bản đồ để chọn điểm xuất phát thủ công.';
  }
}

export function RouteMap({
  waypoints = [],
  directionsTarget = null,
  directionsTrigger = 0,
  onClearDirections = null,
  title = 'Bản đồ & Tối ưu Lộ trình (AWS Location Routes v2)',
  height = 360
}) {
  const isDirectionsMode = Boolean(directionsTarget);

  const [travelMode, setTravelMode] = useState('Car');
  const [loading, setLoading] = useState(false);

  // Multi-stop matrix result & realistic road route result
  const [routeResult, setRouteResult] = useState(null);
  const [detailedRoute, setDetailedRoute] = useState(null);

  // User origin & geolocation state (never saved to DB or logged)
  const [userLocation, setUserLocation] = useState(null); // { lat, lng, accuracy, isManual }
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [manualPickActive, setManualPickActive] = useState(false);
  const [panTarget, setPanTarget] = useState(null);
  const [fitSignal, setFitSignal] = useState(1);

  // Toggle for multi-stop optimization starting from user's location
  const [startFromMyLocation, setStartFromMyLocation] = useState(false);

  // Live watchPosition tracking state
  const [isTracking, setIsTracking] = useState(false);
  const watchIdRef = useRef(null);
  const lastRerouteAtRef = useRef(0);
  const activePolylineRef = useRef([]);
  const userMarkerRef = useRef(null);

  const waypointKey = useMemo(
    () => waypoints.map((w) => `${w.lat},${w.lng}`).join('|'),
    [waypoints]
  );

  // Cleanup watchPosition on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTracking(false);
  }, []);

  // Reset cached route result & refit map when destination/waypoints list changes
  useEffect(() => {
    setRouteResult(null);
    if (!isDirectionsMode) {
      setDetailedRoute(null);
      if (waypoints.length > 0) {
        setFitSignal((c) => c + 1);
      }
    }
  }, [waypointKey, isDirectionsMode, waypoints.length]);

  const computePointToPointDirections = useCallback(async (originLoc, targetPlace, mode, shouldFitBounds = false) => {
    if (!originLoc || !targetPlace) return;
    setLoading(true);
    try {
      const res = await awsAPI.calculateRoutes({
        origin: { name: 'Vị trí của bạn', lat: originLoc.lat, lng: originLoc.lng },
        destination: { name: targetPlace.name, lat: targetPlace.lat, lng: targetPlace.lng },
        travelMode: mode
      });
      setDetailedRoute(res.data.data);
      lastRerouteAtRef.current = Date.now();
      if (shouldFitBounds) {
        setFitSignal((c) => c + 1);
      }
    } catch (err) {
      if (err.response?.status === 401) {
        toast.error('Vui lòng đăng nhập để sử dụng chỉ đường Amazon Location');
      } else {
        toast.error(err.response?.data?.message || 'Lỗi tính toán đường đi');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const handleOptimizeMultiStop = useCallback(async (
    modeOverride = travelMode,
    includeUserOrigin = startFromMyLocation,
    originOverride = userLocation,
    shouldFitBounds = false
  ) => {
    const inputStops = includeUserOrigin && originOverride
      ? [
          {
            id: 'user-origin',
            name: 'Vị trí của bạn',
            lat: originOverride.lat,
            lng: originOverride.lng,
            isOrigin: true
          },
          ...waypoints
        ]
      : waypoints;

    if (inputStops.length < 2) {
      toast.error('Cần ít nhất 2 điểm có tọa độ bản đồ để tính lộ trình');
      return;
    }

    setLoading(true);
    try {
      const matrixRes = await awsAPI.calculateRouteMatrix(inputStops, modeOverride);
      const matrixData = matrixRes.data.data;
      setRouteResult(matrixData);

      // Fetch real road geometry & turn-by-turn steps across the optimized stop order
      const ordered = matrixData.optimizedWaypoints || inputStops;
      if (ordered.length >= 2) {
        const routeRes = await awsAPI.calculateRoutes({
          origin: ordered[0],
          destination: ordered[ordered.length - 1],
          waypoints: ordered.slice(1, -1),
          travelMode: modeOverride
        });
        setDetailedRoute(routeRes.data.data);
        lastRerouteAtRef.current = Date.now();
      }

      if (shouldFitBounds) {
        setFitSignal((c) => c + 1);
      }

      toast.success('Đã tối ưu lộ trình và tính đường đi thực tế!');
    } catch (err) {
      if (err.response?.status === 401) {
        toast.error('Vui lòng đăng nhập để tính toán lộ trình');
      } else {
        toast.error(err.response?.data?.message || 'Lỗi tính toán lộ trình');
      }
    } finally {
      setLoading(false);
    }
  }, [travelMode, startFromMyLocation, userLocation, waypoints]);

  const requestUserLocation = useCallback(({ panToLocation = true, autoRouteTarget = null, fitAfterLocate = false } = {}) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const msg = 'Trình duyệt của bạn không hỗ trợ định vị GPS. Vui lòng bấm trực tiếp lên bản đồ để chọn điểm xuất phát.';
      setGeoError(msg);
      setManualPickActive(true);
      toast.error(msg);
      return;
    }

    setLocating(true);
    setGeoError('');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: pos.coords.accuracy || 0,
          isManual: false
        };
        setLocating(false);
        setUserLocation(loc);
        if (panToLocation) {
          setPanTarget({ lat: loc.lat, lng: loc.lng, ts: Date.now() });
        }
        if (loc.accuracy > 100) {
          setManualPickActive(true);
        }

        if (autoRouteTarget) {
          computePointToPointDirections(loc, autoRouteTarget, travelMode, fitAfterLocate);
        } else if (startFromMyLocation && waypoints.length >= 1) {
          handleOptimizeMultiStop(travelMode, true, loc, fitAfterLocate);
        }
      },
      (err) => {
        setLocating(false);
        const msg = getGeolocationErrorMessage(err);
        setGeoError(msg);
        setManualPickActive(true);
        toast.error(msg);
      },
      GEOLOCATION_OPTIONS
    );
  }, [computePointToPointDirections, travelMode, startFromMyLocation, waypoints.length, handleOptimizeMultiStop]);

  // Triggered ONLY when user explicitly clicked "🧭 Chỉ đường" button
  useEffect(() => {
    if (directionsTarget && directionsTrigger > 0) {
      stopTracking();
      setDetailedRoute(null);
      setRouteResult(null);
      if (userLocation) {
        computePointToPointDirections(userLocation, directionsTarget, travelMode, true);
      } else {
        setFitSignal((c) => c + 1);
        requestUserLocation({ panToLocation: false, autoRouteTarget: directionsTarget, fitAfterLocate: true });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directionsTarget, directionsTrigger]);

  // Manual origin adjustment (click map or drag marker) — preserves current map zoom & view!
  const handleManualOriginUpdate = useCallback((newLoc) => {
    setUserLocation(newLoc);
    setGeoError('');
    toast.success('Đã cập nhật điểm xuất phát thủ công!');
    if (isDirectionsMode && directionsTarget) {
      computePointToPointDirections(newLoc, directionsTarget, travelMode, false);
    } else if (startFromMyLocation && waypoints.length >= 1) {
      handleOptimizeMultiStop(travelMode, true, newLoc, false);
    }
  }, [isDirectionsMode, directionsTarget, travelMode, startFromMyLocation, waypoints.length, computePointToPointDirections, handleOptimizeMultiStop]);

  // Toggle "Bắt đầu từ vị trí của tôi" in multi-stop mode
  const handleToggleStartFromMyLocation = (checked) => {
    setStartFromMyLocation(checked);
    stopTracking();
    if (!checked) {
      setRouteResult(null);
      setDetailedRoute(null);
      setFitSignal((c) => c + 1);
      return;
    }
    if (userLocation) {
      handleOptimizeMultiStop(travelMode, true, userLocation, true);
    } else {
      requestUserLocation({ panToLocation: true, fitAfterLocate: false });
    }
  };

  // Start / Stop live GPS tracking via watchPosition
  const handleToggleTracking = () => {
    if (isTracking) {
      stopTracking();
      toast('Đã dừng theo dõi vị trí');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Trình duyệt không hỗ trợ theo dõi vị trí trực tiếp');
      return;
    }

    setIsTracking(true);
    toast.success('Đang theo dõi vị trí di chuyển trực tiếp...');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const updatedLoc = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: pos.coords.accuracy || 0,
          isManual: false
        };
        setUserLocation(updatedLoc);
        setGeoError('');

        // Throttled reroute: only if >50m off current route AND >=30s since last call
        const activePoly = activePolylineRef.current;
        const now = Date.now();
        if (activePoly.length >= 2) {
          const deviation = minDistanceToPolylineMeters(updatedLoc, activePoly);
          if (deviation > REROUTE_DISTANCE_THRESHOLD_METERS && now - lastRerouteAtRef.current >= REROUTE_COOLDOWN_MS) {
            lastRerouteAtRef.current = now;
            toast('🔄 Bạn đã đi lệch tuyến hơn 50m, đang tự động tính lại đường đi...');
            if (isDirectionsMode && directionsTarget) {
              computePointToPointDirections(updatedLoc, directionsTarget, travelMode);
            } else if (startFromMyLocation && waypoints.length >= 1) {
              handleOptimizeMultiStop(travelMode, true, updatedLoc);
            }
          }
        }
      },
      (err) => {
        setGeoError(getGeolocationErrorMessage(err));
        stopTracking();
      },
      GEOLOCATION_OPTIONS
    );
  };

  const handleTravelModeChange = (newMode) => {
    setTravelMode(newMode);
    if (isDirectionsMode && directionsTarget && userLocation) {
      computePointToPointDirections(userLocation, directionsTarget, newMode);
    } else if (routeResult) {
      handleOptimizeMultiStop(newMode, startFromMyLocation, userLocation);
    }
  };

  const activeStops = useMemo(() => {
    if (isDirectionsMode && directionsTarget) {
      return userLocation ? [userLocation, directionsTarget] : [directionsTarget];
    }
    return routeResult?.optimizedWaypoints || waypoints;
  }, [isDirectionsMode, directionsTarget, userLocation, routeResult, waypoints]);

  const routePolyline = useMemo(() => {
    if (detailedRoute?.polylineCoordinates?.length >= 2) {
      return detailedRoute.polylineCoordinates;
    }
    if (routeResult?.polylineCoordinates?.length >= 2) {
      return routeResult.polylineCoordinates;
    }
    return [];
  }, [detailedRoute, routeResult]);

  useEffect(() => {
    activePolylineRef.current = routePolyline;
  }, [routePolyline]);

  const originalPolyline = useMemo(
    () => (routeResult?.originalPolylineCoordinates?.length >= 2 ? routeResult.originalPolylineCoordinates : []),
    [routeResult]
  );

  const fitBoundsPoints = useMemo(() => {
    const pts = [...activeStops];
    if (userLocation && !pts.some((p) => p.isOrigin)) {
      pts.push(userLocation);
    }
    return pts;
  }, [activeStops, userLocation]);

  const totalDistanceMeters = detailedRoute?.totalDistanceMeters ?? routeResult?.optimizedTotalDistanceMeters;
  const totalDurationSeconds = detailedRoute?.totalDurationSeconds ?? routeResult?.optimizedTotalDurationSeconds;
  const routeSteps = detailedRoute?.steps || [];
  const canStartTracking = Boolean(
    (isDirectionsMode && directionsTarget && routePolyline.length >= 2) ||
    (!isDirectionsMode && startFromMyLocation && routePolyline.length >= 2)
  );

  if (!isDirectionsMode && waypoints.length === 0) {
    return null;
  }

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <FiNavigation className="text-blue-600 shrink-0" />
            <span>
              {isDirectionsMode
                ? `Chỉ đường đến ${directionsTarget.name}`
                : title}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isDirectionsMode
              ? 'Dẫn đường theo tuyến thực tế qua Amazon Location Service Routes v2'
              : `${waypoints.length} điểm dừng có tọa độ • Amazon Location Routes v2`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Travel Mode Switcher */}
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {TRAVEL_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleTravelModeChange(m.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border-none ${
                  travelMode === m.id
                    ? 'bg-white text-blue-600 shadow-sm'
                    : 'bg-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Recenter / Get My Location Button */}
          <button
            type="button"
            onClick={() => requestUserLocation({ panToLocation: true, autoRouteTarget: isDirectionsMode ? directionsTarget : null })}
            disabled={locating}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FiCrosshair size={13} />
            {locating ? 'Đang định vị...' : '📍 Vị trí của tôi'}
          </button>

          {/* Manual Pick Toggle */}
          {(isDirectionsMode || startFromMyLocation || geoError) && (
            <button
              type="button"
              onClick={() => setManualPickActive((prev) => !prev)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer flex items-center gap-1 ${
                manualPickActive
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              🖱️ {manualPickActive ? 'Đang chọn điểm trên bản đồ' : 'Chỉnh điểm xuất phát'}
            </button>
          )}

          {/* Action button for multi-stop vs live tracking */}
          {!isDirectionsMode && (
            <button
              type="button"
              onClick={() => handleOptimizeMultiStop(travelMode, startFromMyLocation, userLocation, true)}
              disabled={loading || (startFromMyLocation ? waypoints.length < 1 : waypoints.length < 2)}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-700 hover:to-indigo-700 disabled:opacity-50 flex items-center gap-1.5 shadow-sm cursor-pointer border-none"
            >
              <FiZap size={13} />
              {loading ? 'Đang tính...' : routeResult ? 'Tính lại lộ trình' : 'Tối ưu Lộ trình'}
            </button>
          )}

          {canStartTracking && (
            <button
              type="button"
              onClick={handleToggleTracking}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border-none cursor-pointer shadow-sm ${
                isTracking
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              {isTracking ? <><FiSquare size={12} /> Dừng</> : <><FiPlay size={12} /> Bắt đầu đi</>}
            </button>
          )}

          {isDirectionsMode && onClearDirections && (
            <button
              type="button"
              onClick={() => {
                stopTracking();
                onClearDirections();
              }}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 border-none cursor-pointer"
            >
              Đóng chỉ đường
            </button>
          )}
        </div>
      </div>

      {/* Multi-stop toggle: Bắt đầu từ vị trí của tôi */}
      {!isDirectionsMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 rounded-2xl border border-slate-200/70">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={startFromMyLocation}
              onChange={(e) => handleToggleStartFromMyLocation(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
            />
            <span>Bắt đầu từ vị trí của tôi</span>
          </label>
          <span className="text-[11px] text-slate-500">
            {startFromMyLocation
              ? 'Vị trí hiện tại là điểm xuất phát cố định; thống kê bao gồm chặng đầu tiên.'
              : 'Chỉ tối ưu thứ tự giữa các địa điểm du lịch đã chọn.'}
          </span>
        </div>
      )}

      {/* GPS Accuracy > 100m warning */}
      {userLocation && !userLocation.isManual && userLocation.accuracy > 100 && (
        <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
          <FiAlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Độ chính xác GPS thấp (±{Math.round(userLocation.accuracy)}m):</strong> Vị trí định vị có thể bị lệch.
            Bạn có thể <strong>kéo thả chấm xanh "Bạn đang ở đây"</strong> hoặc <strong>bấm trực tiếp lên bản đồ</strong> để chỉnh lại điểm xuất phát chính xác hơn.
          </div>
        </div>
      )}

      {/* Geolocation Error Banner (always permits manual click on map) */}
      {geoError && (
        <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
          <FiAlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{geoError}</div>
            <div className="font-semibold text-rose-900">
              💡 Mẹo: Hãy bấm trực tiếp lên bản đồ bên dưới để đặt điểm xuất phát thủ công.
            </div>
          </div>
        </div>
      )}

      {/* Manual origin guide */}
      {manualPickActive && !geoError && (
        <div className="text-xs bg-sky-50 border border-sky-200 text-sky-900 px-3.5 py-2 rounded-xl flex items-center justify-between gap-2">
          <span>🖱️ Chạm/bấm lên bản đồ hoặc kéo thả marker <strong>"Bạn đang ở đây"</strong> để đổi điểm xuất phát.</span>
          {userLocation && (
            <button
              type="button"
              onClick={() => setManualPickActive(false)}
              className="text-sky-700 font-bold underline bg-transparent border-none cursor-pointer shrink-0"
            >
              Xong
            </button>
          )}
        </div>
      )}

      {/* Metrics Summary */}
      {(detailedRoute || routeResult) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-3.5">
          <div>
            <div className="text-[11px] text-emerald-700 font-semibold">Tổng quãng đường</div>
            <div className="text-base font-extrabold text-emerald-950 flex items-center gap-1">
              <FiMapPin size={14} className="text-emerald-600" />
              {formatDistance(totalDistanceMeters)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-emerald-700 font-semibold">Thời gian dự kiến</div>
            <div className="text-base font-extrabold text-emerald-950 flex items-center gap-1">
              <FiClock size={14} className="text-emerald-600" />
              {formatDuration(totalDurationSeconds)}
            </div>
          </div>
          {!isDirectionsMode && routeResult ? (
            <div>
              <div className="text-[11px] text-emerald-700 font-semibold">Tiết kiệm đường đi</div>
              <div className="text-base font-extrabold text-emerald-700 flex items-center gap-1">
                <FiTrendingDown size={14} />
                {routeResult.savedDistanceMeters > 0
                  ? `${formatDistance(routeResult.savedDistanceMeters)} (${routeResult.savedPercentage}%)`
                  : 'Đã tối ưu sẵn'}
              </div>
            </div>
          ) : (
            <div>
              <div className="text-[11px] text-emerald-700 font-semibold">Phương tiện</div>
              <div className="text-sm font-extrabold text-emerald-950">
                {TRAVEL_MODES.find((m) => m.id === travelMode)?.label || travelMode}
              </div>
            </div>
          )}
          <div className="flex items-center justify-end">
            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-white border border-emerald-200 text-emerald-800">
              {(detailedRoute?.isMock ?? routeResult?.isMock) ? 'Location Mock Routes v2' : 'AWS Location Routes v2'}
            </span>
          </div>
        </div>
      )}

      {/* Leaflet Map */}
      <div className="rounded-2xl overflow-hidden border border-slate-200 relative z-0">
        <MapContainer
          center={[
            directionsTarget?.lat || waypoints[0]?.lat || 16.0544,
            directionsTarget?.lng || waypoints[0]?.lng || 108.2472
          ]}
          zoom={13}
          style={{ height, width: '100%' }}
          scrollWheelZoom={true}
        >
          <TileLayer
            attribution='&copy; <a href="https://osm.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitBoundsController points={fitBoundsPoints} fitSignal={fitSignal} panTarget={panTarget} />
          <MapClickOriginSetter enabled={manualPickActive || isDirectionsMode || startFromMyLocation} onPickOrigin={handleManualOriginUpdate} />

          {/* User GPS accuracy circle */}
          {userLocation && userLocation.accuracy > 0 && (
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={userLocation.accuracy}
              pathOptions={{
                color: '#0284c7',
                fillColor: '#38bdf8',
                fillOpacity: 0.16,
                weight: 1.5
              }}
            />
          )}

          {/* Distinct Draggable User Marker: "Bạn đang ở đây" */}
          {userLocation && (
            <Marker
              ref={userMarkerRef}
              position={[userLocation.lat, userLocation.lng]}
              icon={createUserLocationIcon()}
              draggable={true}
              eventHandlers={{
                dragend(e) {
                  const pos = e.target.getLatLng();
                  handleManualOriginUpdate({
                    lat: Number(pos.lat.toFixed(6)),
                    lng: Number(pos.lng.toFixed(6)),
                    accuracy: 0,
                    isManual: true
                  });
                }
              }}
            >
              <Popup>
                <div className="text-xs font-sans space-y-1">
                  <div className="font-bold text-sky-700">📍 Bạn đang ở đây</div>
                  <div className="text-slate-600">
                    {userLocation.isManual
                      ? 'Điểm xuất phát đã chỉnh thủ công'
                      : `Độ chính xác GPS: ±${Math.round(userLocation.accuracy)}m`}
                  </div>
                  <div className="text-[11px] text-slate-400">Kéo thả để chỉnh lại vị trí</div>
                </div>
              </Popup>
            </Marker>
          )}

          {/* Faint dashed original order for comparison when multi-stop optimized */}
          {!isDirectionsMode && originalPolyline.length >= 2 && (
            <Polyline
              positions={originalPolyline}
              pathOptions={{ color: '#94a3b8', weight: 2, dashArray: '6 6', opacity: 0.65 }}
            />
          )}

          {/* Realistic road-shaped route polyline */}
          {routePolyline.length >= 2 && (
            <Polyline
              positions={routePolyline}
              pathOptions={{
                color: isDirectionsMode ? '#0284c7' : '#059669',
                weight: 5,
                opacity: 0.9
              }}
            />
          )}

          {/* Destination / Stop Markers */}
          {isDirectionsMode && directionsTarget ? (
            <Marker position={[directionsTarget.lat, directionsTarget.lng]} icon={createDestinationIcon()}>
              <Popup>
                <div className="text-xs font-sans space-y-1">
                  <div className="font-bold text-rose-700">🏁 {directionsTarget.name}</div>
                  {directionsTarget.province && <div className="text-slate-500">{directionsTarget.province}</div>}
                </div>
              </Popup>
            </Marker>
          ) : (
            (routeResult?.optimizedWaypoints || waypoints).map((pt, idx) => {
              if (pt.isOrigin) return null; // User origin already rendered by distinctive marker above
              return (
                <Marker
                  key={`${pt.lat}-${pt.lng}-${idx}`}
                  position={[pt.lat, pt.lng]}
                  icon={createNumberedIcon(idx + 1, Boolean(routeResult))}
                >
                  <Popup>
                    <div className="text-xs font-sans space-y-1">
                      <div className="font-bold text-slate-900">
                        #{idx + 1}. {pt.name}
                      </div>
                      {pt.province && <div className="text-slate-500">{pt.province}</div>}
                      {routeResult && idx > 0 && (
                        <div className="text-emerald-700 font-semibold">
                          Từ điểm trước: {formatDistance(pt.legDistanceMeters)} (~{formatDuration(pt.legDurationSeconds)})
                        </div>
                      )}
                    </div>
                  </Popup>
                </Marker>
              );
            })
          )}
        </MapContainer>
      </div>

      {/* Turn-by-turn instructions (when CalculateRoutes returned steps) */}
      {routeSteps.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
            <FiList size={14} className="text-blue-600" />
            <span>Hướng dẫn di chuyển từng bước ({routeSteps.length} chặng)</span>
          </div>
          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
            {routeSteps.map((step, sIdx) => (
              <div
                key={sIdx}
                className="flex items-center justify-between gap-3 text-xs bg-slate-50 border border-slate-100 rounded-xl px-3 py-2"
              >
                <span className="text-slate-700 font-medium flex items-center gap-2">
                  <span>{formatStepIcon(step.type)}</span>
                  <span>{step.instruction}</span>
                </span>
                <span className="shrink-0 font-bold text-slate-700">
                  {formatDistance(step.distanceMeters)} • {formatDuration(step.durationSeconds)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Multi-stop Optimized Legs Breakdown */}
      {!isDirectionsMode && routeResult?.legs?.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-xs font-bold text-slate-700">Thứ tự di chuyển tối ưu gợi ý:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {routeResult.legs.map((leg, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between text-xs bg-slate-50 border border-slate-100 rounded-xl px-3 py-2"
              >
                <span className="truncate font-medium text-slate-700 mr-2">
                  <strong className="text-emerald-600">{idx + 1}.</strong> {leg.from} → {leg.to}
                </span>
                <span className="shrink-0 font-bold text-slate-800">
                  {formatDistance(leg.distanceMeters)} • {formatDuration(leg.durationSeconds)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default RouteMap;
