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

  it('analyzeReviewsSentiment chạy thật qua Amazon Comprehend + Amazon Translate (vi <-> en)', async () => {
    const mockComprehendClient = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'DetectSentimentCommand') {
          const text = cmd.input.Text.toLowerCase();
          if (text.includes('amazing') || text.includes('delicious')) {
            return {
              Sentiment: 'POSITIVE',
              SentimentScore: { Positive: 0.96, Negative: 0.01, Neutral: 0.02, Mixed: 0.01 }
            };
          }
          return {
            Sentiment: 'NEGATIVE',
            SentimentScore: { Positive: 0.04, Negative: 0.91, Neutral: 0.03, Mixed: 0.02 }
          };
        }
        if (cmd.constructor.name === 'DetectKeyPhrasesCommand') {
          return {
            KeyPhrases: [
              { Text: 'Nha Trang beach', Score: 0.98 },
              { Text: 'fresh seafood', Score: 0.95 }
            ]
          };
        }
        return {};
      }
    };

    const res = await analyzeReviewsSentiment(
      ['Biển Nha Trang rất đẹp, hải sản tươi ngon', 'Cuối tuần hơi đông'],
      { postTitle: 'Nha Trang' },
      {
        comprehendClient: mockComprehendClient,
        translateText: async (text) => ({
          translatedText: text.includes('đẹp') ? 'Nha Trang beach is amazing and seafood is delicious' : 'Too crowded on weekends'
        }),
        translateTexts: async (items) => ({
          translations: items.map((p) => (p.includes('beach') ? 'bãi biển Nha Trang' : 'hải sản tươi sống'))
        }),
        publishMetric: () => {}
      }
    );

    assert.strictEqual(res.isMock, false);
    assert.strictEqual(res.provider, 'amazon-comprehend');
    assert.strictEqual(res.sentiment, 'MIXED');
    assert.strictEqual(res.commentCount, 2);
    assert.ok(res.pros.length > 0);
    assert.ok(res.cons.length > 0);
    assert.ok(res.keyPhrases.includes('bãi biển Nha Trang'));
    assert.ok(res.summary.includes('Nha Trang'));
  });

  it('analyzeReviewsSentiment xếp đúng "Mát mẻ" vào Ưu điểm, "Giá cao" vào Điểm cần lưu ý và lọc từ nhiễu "long"', async () => {
    const mockComprehendClient = {
      send: async (cmd) => {
        if (cmd.constructor.name === 'DetectSentimentCommand') {
          const text = cmd.input.Text.toLowerCase();
          // Simulate Amazon Translate + Comprehend edge cases:
          // "Mát mẻ" -> "Chilly" (NEGATIVE in generic English)
          // "Giá cao" -> "High price" (POSITIVE in generic English)
          if (text.includes('chilly')) {
            return { Sentiment: 'NEGATIVE', SentimentScore: { Positive: 0.1, Negative: 0.8, Neutral: 0.08, Mixed: 0.02 } };
          }
          if (text.includes('high price')) {
            return { Sentiment: 'POSITIVE', SentimentScore: { Positive: 0.75, Negative: 0.05, Neutral: 0.15, Mixed: 0.05 } };
          }
          return { Sentiment: 'POSITIVE', SentimentScore: { Positive: 0.9, Negative: 0.02, Neutral: 0.06, Mixed: 0.02 } };
        }
        if (cmd.constructor.name === 'DetectKeyPhrasesCommand') {
          return {
            KeyPhrases: [
              { Text: 'Mountain', Score: 0.99 },
              { Text: 'long', Score: 0.95 },
              { Text: 'Landscape', Score: 0.93 }
            ]
          };
        }
        return {};
      }
    };

    const res = await analyzeReviewsSentiment(
      ['Mát mẻ', 'Quá hùng vĩ', 'Giá cao'],
      { postTitle: 'Fansipan' },
      {
        comprehendClient: mockComprehendClient,
        translateText: async (text) => {
          if (text === 'Mát mẻ') return { translatedText: 'Chilly' };
          if (text === 'Giá cao') return { translatedText: 'High price' };
          return { translatedText: 'So majestic' };
        },
        translateTexts: async (items) => ({
          translations: items.map((p) => (p === 'Mountain' ? 'Núi' : p === 'Landscape' ? 'Phong cảnh' : p))
        }),
        publishMetric: () => {}
      }
    );

    assert.ok(res.pros.includes('Mát mẻ'));
    assert.ok(!res.cons.includes('Mát mẻ'));
    assert.ok(res.cons.includes('Giá cao'));
    assert.ok(!res.pros.includes('Giá cao'));
    assert.ok(!res.keyPhrases.includes('long'));
    assert.deepStrictEqual(res.keyPhrases, ['Núi', 'Phong cảnh']);
  });
});
