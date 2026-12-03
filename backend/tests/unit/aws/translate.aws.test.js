import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import {
  translateText,
  translateTexts,
  translateReviewInsights
} from '../../../src/aws/translate.service.js';
import { analyzeReviewsSentiment } from '../../../src/aws/bedrock.service.js';

describe('AWS Module 5: Amazon Translate & Bedrock Review Sentiment Unit Tests', () => {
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

  it('translateText từ chối text rỗng và ngôn ngữ không hợp lệ', async () => {
    await assert.rejects(
      () => translateText('   ', 'en', 'vi'),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => translateText('Xin chào', 'xx', 'vi'),
      (err) => err.statusCode === 400
    );
  });

  it('translateText trả về bản dịch mock chuẩn khi AWS tắt', async () => {
    const res = await translateText('Bãi biển Mỹ Khê rất đẹp và sạch sẽ', 'en', 'vi');
    assert.strictEqual(res.isMock, true);
    assert.strictEqual(res.targetLanguage, 'en');
    assert.strictEqual(res.translatedText, '[Mock Translation to en] Bãi biển Mỹ Khê rất đẹp và sạch sẽ');
  });

  it('translateTexts và translateReviewInsights dịch đầy đủ summary, pros và cons', async () => {
    const batch = await translateTexts(['Cảnh đẹp', 'Giá hợp lý'], 'en', 'vi');
    assert.strictEqual(batch.isMock, true);
    assert.deepStrictEqual(batch.translations, [
      '[Mock Translation to en] Cảnh đẹp',
      '[Mock Translation to en] Giá hợp lý'
    ]);

    const translatedCard = await translateReviewInsights(
      {
        summary: 'Đa số du khách hài lòng',
        pros: ['Không gian thoáng mát'],
        cons: ['Đông vào cuối tuần']
      },
      'en',
      'vi'
    );
    assert.strictEqual(translatedCard.summary, '[Mock Translation to en] Đa số du khách hài lòng');
    assert.deepStrictEqual(translatedCard.pros, ['[Mock Translation to en] Không gian thoáng mát']);
    assert.deepStrictEqual(translatedCard.cons, ['[Mock Translation to en] Đông vào cuối tuần']);
  });

  it('analyzeReviewsSentiment phân loại chính xác cảm xúc tích cực, tiêu cực và đa chiều', async () => {
    const pos = await analyzeReviewsSentiment(
      ['Cảnh đẹp tuyệt vời, nhân viên thân thiện và đồ ăn rất ngon', 'Không gian sạch sẽ, giá rẻ'],
      { postTitle: 'Review Hội An' }
    );
    assert.strictEqual(pos.isMock, true);
    assert.strictEqual(pos.sentiment, 'POSITIVE');
    assert.ok(pos.positivePercentage >= 70);
    assert.strictEqual(pos.commentCount, 2);
    assert.ok(pos.pros.length > 0);

    const neg = await analyzeReviewsSentiment(
      ['Quá tệ, đồ ăn dở và giá đắt', 'Bẩn, phục vụ chậm, rất thất vọng'],
      { postTitle: 'Review quán ăn' }
    );
    assert.strictEqual(neg.sentiment, 'NEGATIVE');
    assert.ok(neg.positivePercentage <= 35);
    assert.ok(neg.cons.length > 0);

    const mixed = await analyzeReviewsSentiment(
      ['Cảnh quan đẹp tuyệt vời', 'Cuối tuần hơi đông và kẹt xe khó chịu'],
      { postTitle: 'Review Đà Lạt' }
    );
    assert.strictEqual(mixed.sentiment, 'MIXED');
    assert.strictEqual(mixed.positivePercentage, 50);
  });
});
