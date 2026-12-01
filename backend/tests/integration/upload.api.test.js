import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import app from '../../src/app.js';
import { generateAccessToken } from '../../src/utils/token.util.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UPLOADS_DIR = path.resolve(__dirname, '../../../uploads');

function httpRequest(targetUrl, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      targetUrl,
      { method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString('utf8');
          resolve({
            status: res.statusCode,
            headers: res.headers,
            buffer,
            json() {
              return JSON.parse(text);
            }
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('Integration: Upload Presign & Mock S3 Pipeline', () => {
  const validToken = generateAccessToken({ id: 1, email: 'test@travelshare.vn', role: 'user' });
  const createdFiles = [];
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    for (const file of createdFiles) {
      await fs.unlink(path.join(LOCAL_UPLOADS_DIR, file)).catch(() => {});
    }
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('POST /api/upload/presign từ chối khi chưa đăng nhập (401)', async () => {
    const res = await httpRequest(`${baseUrl}/api/upload/presign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'beach.jpg', contentType: 'image/jpeg' })
    });
    assert.strictEqual(res.status, 401);
  });

  it('POST /api/upload/presign báo lỗi 400 nếu thiếu filename hoặc contentType', async () => {
    const res = await httpRequest(`${baseUrl}/api/upload/presign`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ filename: 'beach.jpg' })
    });
    assert.strictEqual(res.status, 400);
  });

  it('POST /api/upload/presign + PUT mock-s3 + GET mock-files + POST analyze hoạt động đồng bộ', async () => {
    // 1. Xin Presigned URL
    const presignRes = await httpRequest(`${baseUrl}/api/upload/presign`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ filename: 'mykhe-beach.png', contentType: 'image/png', folder: 'uploads' })
    });
    assert.strictEqual(presignRes.status, 200);
    const data = presignRes.json()?.data;
    assert.ok(data.uploadUrl);
    assert.ok(data.fileKey);
    assert.ok(data.publicUrl);

    createdFiles.push(path.basename(data.fileKey));

    // 2. Upload binary lên Mock S3 URL
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const putRes = await httpRequest(`${baseUrl}${data.uploadUrl}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': fakePng.length
      },
      body: fakePng
    });
    assert.strictEqual(putRes.status, 200);
    assert.strictEqual(putRes.json()?.data?.size, fakePng.length);

    // 3. Tải lại ảnh qua GET /api/upload/mock-files/:filename
    const getRes = await httpRequest(`${baseUrl}${data.publicUrl}`);
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.headers['content-type'], 'image/png');
    assert.deepStrictEqual(getRes.buffer, fakePng);

    // 4. Phân tích ảnh qua Rekognition Mock
    const analyzeRes = await httpRequest(`${baseUrl}/api/upload/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ fileKey: data.fileKey })
    });
    assert.strictEqual(analyzeRes.status, 200);
    assert.ok(analyzeRes.json()?.data?.labels.includes('Beach'));
  });
});
