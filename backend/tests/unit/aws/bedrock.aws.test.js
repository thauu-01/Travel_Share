import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { invokeBedrockText, invokeBedrockMultimodal } from '../../../src/aws/bedrock.service.js';
import { retrieveAndGenerate, listRagGuides } from '../../../src/aws/bedrock.rag.service.js';
import tripService from '../../../src/services/trip.service.js';
import userRepository from '../../../src/repositories/user.repository.js';
import tripRepository from '../../../src/repositories/trip.repository.js';

describe('AWS Module 2 & 2.5: Bedrock Text, Multimodal Vision & RAG Unit Tests', () => {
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

  it('invokeBedrockText (Mock) sinh JSON lịch trình đúng số ngày và điểm đến', async () => {
    const raw = await invokeBedrockText('Hãy tạo lịch trình du lịch tại "Đà Nẵng" trong 4 ngày.');
    const parsed = JSON.parse(raw);
    assert.strictEqual(parsed.days.length, 4);
    assert.ok(parsed.title.includes('Đà Nẵng'));
    assert.ok(parsed.days[0].activities.length > 0);
  });

  it('invokeBedrockMultimodal (Mock) phân tích ảnh và trả về JSON lịch trình có detected_location', async () => {
    const raw = await invokeBedrockMultimodal('ZmFrZS1iYXNlNjQ=', 'image/jpeg', 'Lập lịch trình 2 ngày tại "Phú Quốc"');
    const parsed = JSON.parse(raw);
    assert.strictEqual(parsed.days.length, 2);
    assert.strictEqual(parsed.detected_location, 'Phú Quốc');
  });

  it('retrieveAndGenerate (Mock RAG) đọc dữ liệu cẩm nang thực tế từ aws/rag-data/*.md và hỗ trợ tìm kiếm không dấu', async () => {
    const guides = await listRagGuides();
    assert.strictEqual(guides.length, 12);

    const danangRag = await retrieveAndGenerate('Giá vé Bà Nà Hills Đà Nẵng');
    assert.strictEqual(danangRag.isMock, true);
    assert.ok(danangRag.text.includes('Bà Nà Hills'));
    assert.ok(danangRag.text.includes('900.000đ'));
    assert.ok(danangRag.highlights.length > 0);
    assert.strictEqual(danangRag.sources[0]?.file, 'danang.md');

    const hoianUnaccented = await retrieveAndGenerate('gia ve pho co hoi an');
    assert.ok(hoianUnaccented.text.includes('Chùa Cầu'));
    assert.strictEqual(hoianUnaccented.sources[0]?.file, 'hoian.md');

    const sapaRag = await retrieveAndGenerate('Cáp treo Fansipan Sapa');
    assert.ok(sapaRag.text.includes('Fansipan'));
    assert.strictEqual(sapaRag.sources[0]?.file, 'sapa.md');

    const dalatRag = await retrieveAndGenerate('Đồi chè Cầu Đất Đà Lạt');
    assert.ok(dalatRag.text.includes('Thác Datanla'));

    const genericRag = await retrieveAndGenerate('Địa điểm chưa có file');
    assert.ok(genericRag.text.includes('TravelShare'));
  });

  it('TripService.generateAITrip chặn user hết lượt AI (không phải VIP) với lỗi 403', async () => {
    const origFindById = userRepository.findById;
    userRepository.findById = async () => ({ id: 10, is_vip: false, ai_credits: 0 });

    try {
      await assert.rejects(
        () => tripService.generateAITrip(10, { province: 'Đà Nẵng', total_days: 3 }),
        (err) => err.statusCode === 403
      );
    } finally {
      userRepository.findById = origFindById;
    }
  });

  it('TripService.generateAITrip kết hợp RAG + Bedrock Mock, lưu DB và trừ credit cho user thường', async () => {
    const origFindById = userRepository.findById;
    const origDeduct = userRepository.deductAiCredit;
    const origCreateTrip = tripRepository.create;
    const origCreateDay = tripRepository.createTripDay;
    const origAddPlace = tripRepository.addPlaceToDay;
    const origGetTripDetails = tripRepository.getTripByIdWithDetails;

    let deductedUserId = null;
    let savedPlacesCount = 0;

    userRepository.findById = async () => ({ id: 5, is_vip: false, ai_credits: 3 });
    userRepository.deductAiCredit = async (uid) => { deductedUserId = uid; };
    tripRepository.create = async (data) => ({ _id: 501, id: 501, ...data });
    tripRepository.createTripDay = async (data) => ({ _id: 601, id: 601, ...data });
    tripRepository.addPlaceToDay = async (data) => {
      savedPlacesCount += 1;
      return { _id: 700 + savedPlacesCount, ...data };
    };
    tripRepository.getTripByIdWithDetails = async (id) => ({
      id,
      _id: id,
      title: '[Bedrock Mock] Khám phá Đà Nẵng 3 ngày',
      total_days: 3
    });

    try {
      const trip = await tripService.generateAITrip(5, { province: 'Đà Nẵng', total_days: 3 });
      assert.strictEqual(trip.id, 501);
      assert.strictEqual(deductedUserId, 5);
      assert.strictEqual(savedPlacesCount, 9); // 3 days x 3 activities/day
    } finally {
      userRepository.findById = origFindById;
      userRepository.deductAiCredit = origDeduct;
      tripRepository.create = origCreateTrip;
      tripRepository.createTripDay = origCreateDay;
      tripRepository.addPlaceToDay = origAddPlace;
      tripRepository.getTripByIdWithDetails = origGetTripDetails;
    }
  });

  it('TripService.generateVisualAITrip kiểm tra ảnh đầu vào và không trừ credit của Admin', async () => {
    const origFindById = userRepository.findById;
    const origDeduct = userRepository.deductAiCredit;
    const origCreateTrip = tripRepository.create;
    const origCreateDay = tripRepository.createTripDay;
    const origAddPlace = tripRepository.addPlaceToDay;
    const origGetTripDetails = tripRepository.getTripByIdWithDetails;

    let deducted = false;
    userRepository.findById = async () => ({ id: 9, role: 'admin', is_vip: true, ai_credits: 0 });
    userRepository.deductAiCredit = async () => { deducted = true; };
    tripRepository.create = async (data) => ({ _id: 801, id: 801, ...data });
    tripRepository.createTripDay = async (data) => ({ _id: 811, id: 811, ...data });
    tripRepository.addPlaceToDay = async (data) => ({ _id: 821, ...data });
    tripRepository.getTripByIdWithDetails = async (id) => ({ id, _id: id, title: 'Vision Trip' });

    try {
      await assert.rejects(
        () => tripService.generateVisualAITrip(9, { userPrompt: 'Đà Lạt' }),
        (err) => err.statusCode === 400
      );

      const trip = await tripService.generateVisualAITrip(9, {
        imageBase64: 'ZmFrZQ==',
        mediaType: 'image/jpeg',
        userPrompt: 'Gợi ý lịch trình 2 ngày tại "Đà Lạt"',
        total_days: 2
      });

      assert.strictEqual(trip.id, 801);
      assert.strictEqual(deducted, false);
    } finally {
      userRepository.findById = origFindById;
      userRepository.deductAiCredit = origDeduct;
      tripRepository.create = origCreateTrip;
      tripRepository.createTripDay = origCreateDay;
      tripRepository.addPlaceToDay = origAddPlace;
      tripRepository.getTripByIdWithDetails = origGetTripDetails;
    }
  });
});
