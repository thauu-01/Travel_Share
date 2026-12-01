import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import app from '../../src/app.js';
import { generateAccessToken } from '../../src/utils/token.util.js';

function httpRequest(targetUrl, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      targetUrl,
      { method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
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

describe('Integration: AI Visual Trip Planner & RAG Endpoints', () => {
  const validToken = generateAccessToken({ id: 1, email: 'test@travelshare.vn', role: 'user' });
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('POST /api/ai/visual-trip-planner từ chối khi chưa đăng nhập (401)', async () => {
    const res = await httpRequest(`${baseUrl}/api/ai/visual-trip-planner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: 'ZmFrZQ==' })
    });
    assert.strictEqual(res.status, 401);
  });

  it('POST /api/ai/rag-search từ chối khi chưa đăng nhập (401)', async () => {
    const res = await httpRequest(`${baseUrl}/api/ai/rag-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Đà Nẵng' })
    });
    assert.strictEqual(res.status, 401);
  });

  it('POST /api/ai/rag-search báo lỗi 400 nếu thiếu query', async () => {
    const res = await httpRequest(`${baseUrl}/api/ai/rag-search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ query: '   ' })
    });
    assert.strictEqual(res.status, 400);
  });

  it('POST /api/ai/rag-search trả về dữ liệu cẩm nang Đà Nẵng từ aws/rag-data', async () => {
    const res = await httpRequest(`${baseUrl}/api/ai/rag-search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ query: 'Thông tin Bà Nà Hills Đà Nẵng' })
    });
    assert.strictEqual(res.status, 200);
    const data = res.json()?.data;
    assert.strictEqual(data.isMock, true);
    assert.ok(data.text.includes('Bà Nà Hills'));
    assert.ok(data.text.includes('Cầu Rồng'));
    assert.ok(Array.isArray(data.highlights));
    assert.strictEqual(data.sources[0]?.file, 'danang.md');
  });

  it('GET /api/ai/rag-guides từ chối khi chưa đăng nhập (401) và trả danh sách 12 cẩm nang khi đã đăng nhập', async () => {
    const unauth = await httpRequest(`${baseUrl}/api/ai/rag-guides`);
    assert.strictEqual(unauth.status, 401);

    const res = await httpRequest(`${baseUrl}/api/ai/rag-guides`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${validToken}` }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json()?.data?.length, 12);
  });
});
