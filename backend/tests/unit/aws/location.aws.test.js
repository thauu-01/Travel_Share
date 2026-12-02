import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { calculateRouteMatrix, calculateRoutes, optimizeWaypointOrder } from '../../../src/aws/location.service.js';

describe('AWS Module 3: Amazon Location Service Routes v2 & Optimizer Unit Tests', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_EXECUTION_ENV;
    process.env.USE_AWS_MOCK = 'true';
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('calculateRouteMatrix từ chối khi có ít hơn 2 điểm đến hoặc tọa độ sai', async () => {
    await assert.rejects(
      () => calculateRouteMatrix([{ name: 'Chỉ 1 điểm', lat: 21.0285, lng: 105.8542 }]),
      (err) => err.statusCode === 400
    );

    await assert.rejects(
      () => calculateRouteMatrix([
        { name: 'A', lat: 999, lng: 105.85 },
        { name: 'B', lat: 21.03, lng: 105.83 }
      ]),
      (err) => err.statusCode === 400
    );
  });

  it('calculateRouteMatrix (Mock) trả ma trận N x N với đường chéo 0 và thời gian đi bộ lâu hơn ô tô', async () => {
    const stops = [
      { name: 'Hồ Hoàn Kiếm', lat: 21.0285, lng: 105.8542 },
      { name: 'Lăng Bác', lat: 21.0367, lng: 105.8347 }
    ];

    const carRes = await calculateRouteMatrix(stops, 'Car');
    const walkRes = await calculateRouteMatrix(stops, 'Pedestrian');

    assert.strictEqual(carRes.isMock, true);
    assert.strictEqual(carRes.routeMatrix.length, 2);
    assert.strictEqual(carRes.routeMatrix[0][0].Distance, 0);
    assert.strictEqual(carRes.routeMatrix[1][1].DurationSeconds, 0);
    assert.ok(carRes.routeMatrix[0][1].Distance > 1500);
    assert.ok(walkRes.routeMatrix[0][1].DurationSeconds > carRes.routeMatrix[0][1].DurationSeconds);
  });

  it('optimizeWaypointOrder rút ngắn quãng đường khi thứ tự ban đầu bị đi ziczac', async () => {
    // Thứ tự ban đầu bị ziczac: Hồ Gươm -> Mỹ Đình (rất xa) -> Nhà Thờ Lớn (cạnh Hồ Gươm) -> Lăng Bác
    const zigzagStops = [
      { name: 'Hồ Hoàn Kiếm', lat: 21.0285, lng: 105.8542 },
      { name: 'Mỹ Đình', lat: 21.0205, lng: 105.7639 },
      { name: 'Nhà Thờ Lớn', lat: 21.0288, lng: 105.8491 },
      { name: 'Lăng Bác', lat: 21.0367, lng: 105.8347 }
    ];

    const { waypoints, routeMatrix } = await calculateRouteMatrix(zigzagStops, 'Car');
    const opt = optimizeWaypointOrder(waypoints, routeMatrix);

    assert.strictEqual(opt.optimizedWaypoints[0].name, 'Hồ Hoàn Kiếm');
    assert.strictEqual(opt.optimizedWaypoints[1].name, 'Nhà Thờ Lớn');
    assert.strictEqual(opt.optimizedWaypoints[2].name, 'Lăng Bác');
    assert.strictEqual(opt.optimizedWaypoints[3].name, 'Mỹ Đình');
    assert.ok(opt.savedDistanceMeters > 5000);
    assert.ok(opt.savedPercentage > 30);
    assert.strictEqual(opt.legs.length, 3);
    assert.strictEqual(opt.polylineCoordinates.length, 4);
  });

  it('calculateRoutes kiểm tra tọa độ, travelMode hợp lệ và vẽ tuyến nhiều điểm + hướng dẫn từng bước', async () => {
    const origin = { name: 'Vị trí của bạn', lat: 16.0544, lng: 108.2022 };
    const destination = { name: 'Bãi biển Mỹ Khê', lat: 16.0592, lng: 108.2481 };

    await assert.rejects(
      () => calculateRoutes({ origin: { lat: 200, lng: 108 }, destination }),
      (err) => err.statusCode === 400
    );

    await assert.rejects(
      () => calculateRoutes({ origin, destination, travelMode: 'Airplane' }),
      (err) => err.statusCode === 400
    );

    const carRoute = await calculateRoutes({ origin, destination, travelMode: 'Car' });
    const scooterRoute = await calculateRoutes({ origin, destination, travelMode: 'Scooter' });
    const walkRoute = await calculateRoutes({ origin, destination, travelMode: 'Pedestrian' });

    assert.strictEqual(carRoute.isMock, true);
    assert.ok(carRoute.polylineCoordinates.length > 2); // Tuyến cong nhiều điểm, không nối thẳng 2 điểm
    assert.ok(carRoute.totalDistanceMeters > 3000);
    assert.ok(carRoute.steps.length >= 3);
    assert.strictEqual(carRoute.legs.length, 1);
    assert.ok(walkRoute.totalDurationSeconds > scooterRoute.totalDurationSeconds);
    assert.ok(scooterRoute.totalDurationSeconds > carRoute.totalDurationSeconds);
  });
});
