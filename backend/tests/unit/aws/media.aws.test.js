import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { DetectLabelsCommand, DetectModerationLabelsCommand } from '@aws-sdk/client-rekognition';
import { isAWSEnabled } from '../../../src/aws/aws.config.js';
import { generatePresignedUrl } from '../../../src/aws/s3.service.js';
import { detectImageLabels } from '../../../src/aws/rekognition.service.js';
import { processS3Record } from '../../../../aws/lambda/imageProcessor/handler.js';

const testCommands = {
  GetObjectCommand,
  PutObjectCommand,
  DetectLabelsCommand,
  DetectModerationLabelsCommand
};

describe('AWS Module 1: S3, Rekognition & Lambda ImageProcessor Unit Tests', () => {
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

  it('isAWSEnabled() trả về false khi chạy local mock', () => {
    assert.strictEqual(isAWSEnabled(), false);
  });

  it('generatePresignedUrl trả về mock URL chuẩn khi không có AWS credentials', async () => {
    const res = await generatePresignedUrl('uploads', 'my-khe-beach.jpg', 'image/jpeg');
    assert.strictEqual(res.isMock, true);
    assert.match(res.fileKey, /^uploads\/[a-f0-9-]+-my-khe-beach\.jpg$/);
    assert.ok(res.uploadUrl.startsWith('/api/upload/mock-s3?key='));
    assert.ok(res.publicUrl.startsWith('/api/upload/mock-files/'));
  });

  it('generatePresignedUrl chặn định dạng file không phải ảnh', async () => {
    await assert.rejects(
      () => generatePresignedUrl('uploads', 'malware.exe', 'application/octet-stream'),
      (err) => err.statusCode === 400
    );
  });

  it('detectImageLabels (Mock) nhận diện từ khóa cảnh biển và ẩm thực chính xác', async () => {
    const beachResult = await detectImageLabels('local-bucket', 'uploads/123-mykhe-beach.jpg');
    assert.strictEqual(beachResult.isMock, true);
    assert.strictEqual(beachResult.isFlagged, false);
    assert.ok(beachResult.labels.includes('Beach'));

    const foodResult = await detectImageLabels('local-bucket', 'uploads/456-pho-bo.png');
    assert.ok(foodResult.labels.includes('Food'));
  });

  it('detectImageLabels (Mock) gắn cờ kiểm duyệt khi tên file chứa nsfw_test', async () => {
    const flagged = await detectImageLabels('local-bucket', 'uploads/nsfw_test_photo.jpg');
    assert.strictEqual(flagged.isFlagged, true);
    assert.strictEqual(flagged.labels.length, 0);
    assert.ok(flagged.moderationLabels.length > 0);
  });

  it('Lambda processS3Record bỏ qua file nằm ngoài tiền tố uploads/ để tránh vòng lặp', async () => {
    const res = await processS3Record({
      s3: { bucket: { name: 'travelshare-media' }, object: { key: 'processed/150w/abc.webp' } }
    });
    assert.strictEqual(res.status, 'IGNORED');
  });

  it('Lambda processS3Record xử lý ảnh hợp lệ, gắn tag Rekognition và tạo 3 thumbnails', async () => {
    const putCommands = [];
    const mockRekog = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'DetectModerationLabelsCommand') {
          return { ModerationLabels: [] };
        }
        return { Labels: [{ Name: 'Beach' }, { Name: 'Ocean' }] };
      }
    };
    const mockS3 = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'GetObjectCommand') {
          return { Body: Buffer.from('fake-image-bytes') };
        }
        putCommands.push(cmd.input);
        return {};
      }
    };
    const mockSharp = () => ({
      resize: () => ({
        webp: () => ({
          toBuffer: async () => Buffer.from('resized-webp')
        })
      })
    });

    let callbackPayload = null;
    const result = await processS3Record(
      { s3: { bucket: { name: 'travelshare-media' }, object: { key: 'uploads/sample.jpg' } } },
      {
        commands: testCommands,
        rekogClient: mockRekog,
        s3Client: mockS3,
        sharp: mockSharp,
        onProcessed: async (data) => { callbackPayload = data; }
      }
    );

    assert.strictEqual(result.status, 'PROCESSED');
    assert.deepStrictEqual(result.autoTags, ['Beach', 'Ocean']);
    assert.strictEqual(putCommands.length, 3);
    assert.deepStrictEqual(
      putCommands.map((c) => c.Key),
      ['processed/150w/sample.webp', 'processed/600w/sample.webp', 'processed/1200w/sample.webp']
    );
    assert.ok(callbackPayload);
  });

  it('Lambda processS3Record dừng tạo thumbnail và báo FLAGGED_MODERATION nếu phát hiện vi phạm', async () => {
    const mockRekog = {
      send: async () => ({ ModerationLabels: [{ Name: 'Explicit Nudity' }] })
    };
    let flaggedCalled = false;
    let publishedMetric = null;
    const result = await processS3Record(
      { s3: { bucket: { name: 'travelshare-media' }, object: { key: 'uploads/bad.jpg' } } },
      {
        commands: testCommands,
        rekogClient: mockRekog,
        s3Client: { send: async () => ({}) },
        onMetric: async (m) => { publishedMetric = m; },
        onModerationFlagged: async () => { flaggedCalled = true; }
      }
    );

    assert.strictEqual(result.status, 'FLAGGED_MODERATION');
    assert.deepStrictEqual(result.moderationLabels, ['Explicit Nudity']);
    assert.strictEqual(flaggedCalled, true);
    assert.deepStrictEqual(publishedMetric, {
      namespace: 'TravelShare/Media',
      metricName: 'ModerationFlaggedCount',
      value: 1
    });
  });
});
