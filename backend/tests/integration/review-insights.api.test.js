import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import app from '../../src/app.js';
import { generateAccessToken } from '../../src/utils/token.util.js';
import postRepository from '../../src/repositories/post.repository.js';
import commentRepository from '../../src/repositories/comment.repository.js';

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

describe('Integration: Post Review Sentiment Analysis & Amazon Translate Endpoints', () => {
  const validToken = generateAccessToken({ id: 1, email: 'reviewer@travelshare.vn', role: 'user' });
  const origFindById = postRepository.findById;
  const origUpdateById = postRepository.updateById;
  const origGetComments = commentRepository.getCommentsByPostId;

  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    postRepository.findById = origFindById;
    postRepository.updateById = origUpdateById;
    commentRepository.getCommentsByPostId = origGetComments;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('POST /api/posts/:id/analyze-reviews từ chối khi chưa đăng nhập (401)', async () => {
    const res = await httpRequest(`${baseUrl}/api/posts/1/analyze-reviews`, { method: 'POST' });
    assert.strictEqual(res.status, 401);
  });

  it('POST /api/posts/:id/analyze-reviews trả về 404 nếu bài viết không tồn tại và 400 nếu chưa có bình luận', async () => {
    postRepository.findById = async () => null;
    const notFound = await httpRequest(`${baseUrl}/api/posts/999/analyze-reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` }
    });
    assert.strictEqual(notFound.status, 404);

    postRepository.findById = async (id) => ({ _id: id, title: 'Bài viết test' });
    commentRepository.getCommentsByPostId = async () => [];
    const noComments = await httpRequest(`${baseUrl}/api/posts/1/analyze-reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` }
    });
    assert.strictEqual(noComments.status, 400);
  });

  it('POST /api/posts/:id/analyze-reviews phân tích bình luận + replies và lưu review_insights vào Post', async () => {
    let savedInsights = null;
    postRepository.findById = async (id) => ({ _id: id, title: 'Kinh nghiệm đi Phú Quốc 3N2Đ' });
    commentRepository.getCommentsByPostId = async () => [
      {
        content: 'Biển rất đẹp và sạch sẽ, đồ ăn hải sản ngon',
        replies: [{ content: 'Đồng ý, dịch vụ cũng rất thân thiện và nhiệt tình' }]
      },
      {
        content: 'Cuối tuần hơi đông khách một chút nhưng vẫn rất đáng đi'
      }
    ];
    postRepository.updateById = async (_id, data) => {
      savedInsights = data.review_insights;
      return { _id, ...data };
    };

    const res = await httpRequest(`${baseUrl}/api/posts/10/analyze-reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = res.json()?.data;
    assert.strictEqual(data.isMock, true);
    assert.strictEqual(data.commentCount, 3);
    assert.ok(['POSITIVE', 'MIXED'].includes(data.sentiment));
    assert.ok(Array.isArray(data.pros) && data.pros.length > 0);
    assert.ok(Array.isArray(data.cons));
    assert.ok(savedInsights && savedInsights.commentCount === 3);
  });

  it('POST /api/ai/translate từ chối 401 khi chưa đăng nhập, báo lỗi 400 nếu thiếu text và dịch insights thành công', async () => {
    const unauth = await httpRequest(`${baseUrl}/api/ai/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Xin chào' })
    });
    assert.strictEqual(unauth.status, 401);

    const bad = await httpRequest(`${baseUrl}/api/ai/translate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({ text: '   ' })
    });
    assert.strictEqual(bad.status, 400);

    const ok = await httpRequest(`${baseUrl}/api/ai/translate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validToken}`
      },
      body: JSON.stringify({
        insights: {
          summary: 'Đa số du khách đánh giá tích cực',
          pros: ['Cảnh đẹp'],
          cons: ['Hơi đông vào cuối tuần']
        },
        targetLanguage: 'en',
        sourceLanguage: 'vi'
      })
    });
    assert.strictEqual(ok.status, 200);
    const data = ok.json()?.data;
    assert.strictEqual(data.isMock, true);
    assert.strictEqual(data.summary, '[Mock Translation to en] Đa số du khách đánh giá tích cực');
    assert.deepStrictEqual(data.pros, ['[Mock Translation to en] Cảnh đẹp']);
  });
});
