import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import {
  invokeBedrockText,
  invokeBedrockMultimodal,
  inferDestinationFromSignals
} from '../../../src/aws/bedrock.service.js';
import { retrieveAndGenerate, listRagGuides, clearS3RagCache } from '../../../src/aws/bedrock.rag.service.js';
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

  it('invokeBedrockMultimodal dùng Amazon Rekognition (DetectLabels + DetectText) + Location tối ưu lộ trình', async () => {
    const mockRekognitionClient = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'DetectLabelsCommand') {
          return { Labels: [{ Name: 'Mountain', Confidence: 98 }, { Name: 'Peak', Confidence: 94 }] };
        }
        if (cmd.constructor.name === 'DetectTextCommand') {
          return { TextDetections: [{ Type: 'LINE', Confidence: 96, DetectedText: 'FANSIPAN LEGEND' }] };
        }
        return {};
      }
    };

    const mockPlaces = [
      { name: 'Đỉnh Fansipan', latitude: 22.3033, longitude: 103.775, description: 'Nóc nhà Đông Dương' },
      { name: 'Bản Cát Cát', latitude: 22.3264, longitude: 103.833, description: 'Bản làng người H\'Mông' },
      { name: 'Nhà thờ Đá Sapa', latitude: 22.3364, longitude: 103.8438, description: 'Trung tâm thị xã Sapa' }
    ];

    const raw = await invokeBedrockMultimodal('ZmFrZS1qcGVn', 'image/jpeg', 'Lập lịch trình 2 ngày', {
      duration: 2,
      deps: {
        rekognitionClient: mockRekognitionClient,
        places: mockPlaces
      }
    });

    const parsed = JSON.parse(raw);
    assert.strictEqual(parsed.detected_location, 'Sapa');
    assert.strictEqual(parsed.provider, 'aws-rekognition-location-s3');
    assert.strictEqual(parsed.route_optimized, true);
    assert.strictEqual(parsed.days.length, 2);
    assert.ok(parsed.detected_labels.includes('Mountain'));
    assert.ok(parsed.detected_texts.includes('FANSIPAN LEGEND'));

    assert.strictEqual(
      inferDestinationFromSignals({ prompt: 'Chuyến đi biển', detectedLabels: ['Beach', 'Ocean'] }),
      'Nha Trang'
    );
    assert.strictEqual(
      inferDestinationFromSignals({
        prompt: 'Nhận diện địa danh trong ảnh và lập lịch trình chi tiết kèm giá vé thực tế',
        detectedLabels: ['Nature', 'Outdoors', 'Sea', 'Water']
      }),
      'Nha Trang'
    );
    assert.strictEqual(
      inferDestinationFromSignals({
        prompt: 'Nhận diện địa danh trong ảnh và lập lịch trình chi tiết kèm giá vé thực tế',
        detectedLabels: ['Bridge', 'Sculpture', 'Hand', 'Sky']
      }),
      'Đà Nẵng'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Beach', 'Sunset', 'Palm Tree', 'Ocean'] }),
      'Phú Quốc'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Lantern', 'River', 'Boat', 'Night', 'Architecture'] }),
      'Hội An'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Bay', 'Cliff', 'Boat', 'Island', 'Sea'] }),
      'Hạ Long'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Mountain', 'Terrace', 'Valley', 'Fog'] }),
      'Sapa'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Waterfall', 'Pine', 'Forest', 'Mist'] }),
      'Đà Lạt'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Palace', 'Gate', 'Historic', 'Architecture'] }),
      'Huế'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['Cave', 'River', 'Cliff', 'Rowboat'] }),
      'Ninh Bình'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['River', 'Boat', 'Market', 'Fruit'] }),
      'Cần Thơ'
    );
    assert.strictEqual(
      inferDestinationFromSignals({ detectedLabels: ['City', 'Skyscraper', 'Skyline', 'Downtown'] }),
      'TP. Hồ Chí Minh'
    );
  });

  it('retrieveAndGenerate và listRagGuides đọc trực tiếp cẩm nang từ Amazon S3 RAGKnowledgeBucket', async () => {
    clearS3RagCache();
    let getObjectCalls = 0;

    const mockS3Client = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'ListObjectsV2Command') {
          return {
            Contents: [
              { Key: 'travel-guides/nhatrang.md' },
              { Key: 'travel-guides/sapa.md' }
            ]
          };
        }
        if (cmd.constructor.name === 'GetObjectCommand') {
          getObjectCalls += 1;
          return {
            Body: '# Cẩm nang Nha Trang\n- **Tháp Bà Ponagar**: Vé vào cổng 30.000đ.\n- **Tắm bùn I-Resort**: 250.000đ/khách.'
          };
        }
        return {};
      }
    };

    const guides = await listRagGuides({ s3Client: mockS3Client, bucket: 'travelshare-rag-prod' });
    assert.strictEqual(guides.length, 2);
    assert.strictEqual(guides[0].s3Uri, 's3://travelshare-rag-prod/travel-guides/nhatrang.md');

    const res = await retrieveAndGenerate('Giá vé Tháp Bà Nha Trang', {
      s3Client: mockS3Client,
      bucket: 'travelshare-rag-prod'
    });
    assert.strictEqual(res.isMock, false);
    assert.strictEqual(res.provider, 'amazon-s3-rag');
    assert.ok(res.text.includes('Tháp Bà Ponagar'));
    assert.strictEqual(res.sources[0].location, 's3://travelshare-rag-prod/travel-guides/nhatrang.md');

    // Second call should hit in-memory S3 cache
    await retrieveAndGenerate('Tắm bùn Nha Trang', {
      s3Client: mockS3Client,
      bucket: 'travelshare-rag-prod'
    });
    assert.strictEqual(getObjectCalls, 1);
  });

  it('Lịch trình 6 ngày không bị lặp hoạt động và parse S3 RAG không cắt nhầm giờ 08:30 hay Địa chỉ', async () => {
    const sampleDalatMd = `# Cẩm nang Du lịch Đà Lạt
## Địa điểm nổi bật
### Hồ Xuân Hương & Quảng trường Lâm Viên
- **Địa chỉ**: Trung tâm TP. Đà Lạt, Lâm Đồng
- **Giờ mở cửa**: Cả ngày
### Thác Datanla
- **Địa chỉ**: Đèo Prenn, Phường 3, Đà Lạt
- **Giá vé vào cổng**: 50.000đ
## Ẩm thực Đặc sản
- Bánh ướt lòng gà Trang: 40.000 – 60.000đ/tô
- Lẩu gà lá é Tao Ngộ: 200.000 – 300.000đ/nồi`;

    const raw = await invokeBedrockText('Tạo lịch trình 6 ngày tại Đà Lạt', {
      destination: 'Đà Lạt',
      duration: 6,
      ragText: sampleDalatMd,
      deps: {
        forceAwsNative: true,
        places: [{ name: 'Đà Lạt', description: 'Thành phố ngàn hoa' }]
      }
    });

    const parsed = JSON.parse(raw);
    assert.strictEqual(parsed.days.length, 6);
    const allNames = parsed.days.flatMap((d) => d.activities.map((a) => a.name));
    assert.strictEqual(allNames.length, 18);
    assert.strictEqual(new Set(allNames).size, 18);
    assert.ok(!allNames.some((n) => n.includes('Địa chỉ') || n.includes('Giờ mở cửa') || n.includes('08')));
  });
});
