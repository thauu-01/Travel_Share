import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert';
import {
  resolveOrCreateCategoryFromLabels,
  translateRekognitionLabelsToVi
} from '../../../src/services/post.service.js';
import { Counter, syncSequenceMinValue, getNextSequenceValue } from '../../../src/models/counter.js';

describe('Category Auto-Resolve & Counter Sync Unit Tests', () => {
  const originalFindById = Counter.findById;
  const originalCreate = Counter.create;
  const originalUpdateOne = Counter.updateOne;
  const originalFindByIdAndUpdate = Counter.findByIdAndUpdate;

  afterEach(() => {
    Counter.findById = originalFindById;
    Counter.create = originalCreate;
    Counter.updateOne = originalUpdateOne;
    Counter.findByIdAndUpdate = originalFindByIdAndUpdate;
  });

  it('tái sử dụng danh mục sẵn có khi nhãn Rekognition khớp slug hoặc matchTerms', async () => {
    let createCalled = false;
    const mockCategoryModel = {
      find: () => ({
        lean: async () => [
          { _id: 1, name: 'Biển đảo', slug: 'bien-dao', icon: '🏖️' },
          { _id: 2, name: 'Núi', slug: 'nui', icon: '⛰️' }
        ]
      }),
      create: async () => {
        createCalled = true;
        return null;
      }
    };

    const result = await resolveOrCreateCategoryFromLabels(
      ['Mountain', 'Nature'],
      ['Núi rừng', 'Thiên nhiên'],
      { CategoryModel: mockCategoryModel }
    );

    assert.strictEqual(result._id, 2);
    assert.strictEqual(result.name, 'Núi');
    assert.strictEqual(createCalled, false);
  });

  it('tạo danh mục mới khi chủ đề chưa tồn tại trong DB', async () => {
    let createdPayload = null;
    const mockCategoryModel = {
      find: () => ({
        lean: async () => [
          { _id: 1, name: 'Biển đảo', slug: 'bien-dao', icon: '🏖️' }
        ]
      }),
      create: async (payload) => {
        createdPayload = payload;
        return { _id: 9, ...payload };
      }
    };

    const result = await resolveOrCreateCategoryFromLabels(
      ['Waterfall', 'Nature'],
      ['Thác nước', 'Thiên nhiên'],
      { CategoryModel: mockCategoryModel }
    );

    assert.strictEqual(result._id, 9);
    assert.deepStrictEqual(createdPayload, {
      name: 'Thiên nhiên & Phong cảnh',
      slug: 'thien-nhien-phong-canh',
      icon: '🌿'
    });
  });

  it('khi gặp E11000 do đồng thời tạo cùng slug thì trả về bản ghi hiện có', async () => {
    const dupErr = Object.assign(new Error('E11000 duplicate key error slug'), { code: 11000 });
    const mockCategoryModel = {
      find: () => ({ lean: async () => [] }),
      create: async () => { throw dupErr; },
      findOne: ({ slug }) => ({
        lean: async () => ({ _id: 10, name: 'Thiên nhiên & Phong cảnh', slug, icon: '🌿' })
      })
    };

    const result = await resolveOrCreateCategoryFromLabels(
      ['Waterfall'],
      ['Thác nước'],
      { CategoryModel: mockCategoryModel }
    );

    assert.strictEqual(result._id, 10);
    assert.strictEqual(result.slug, 'thien-nhien-phong-canh');
  });

  it('khi gặp E11000 do lệch _id Counter thì đồng bộ Counter và thử tạo lại', async () => {
    const dupIdErr = Object.assign(new Error('E11000 duplicate key error _id'), { code: 11000 });
    let attempts = 0;
    let synced = false;

    const mockCategoryModel = {
      find: () => ({ lean: async () => [] }),
      findOne: () => ({ lean: async () => null }),
      create: async (payload) => {
        attempts += 1;
        if (attempts === 1) throw dupIdErr;
        return { _id: 9, ...payload };
      }
    };

    const result = await resolveOrCreateCategoryFromLabels(
      ['Waterfall'],
      ['Thác nước'],
      {
        CategoryModel: mockCategoryModel,
        syncSequenceMinValue: async (seqName) => {
          if (seqName === 'categories') synced = true;
        }
      }
    );

    assert.strictEqual(synced, true);
    assert.strictEqual(attempts, 2);
    assert.strictEqual(result._id, 9);
  });

  it('syncSequenceMinValue và getNextSequenceValue tự nâng Counter lên max(_id) của bảng seeded', async () => {
    let counterDoc = null;

    const mockModel = {
      findOne: () => ({
        sort: () => ({
          select: () => ({
            lean: async () => ({ _id: 8 })
          })
        })
      })
    };

    Counter.findById = () => ({ lean: async () => counterDoc });
    Counter.create = async (doc) => {
      counterDoc = { ...doc };
      return counterDoc;
    };
    Counter.updateOne = async (_filter, update) => {
      counterDoc = { ...counterDoc, ...update.$set };
      return { modifiedCount: 1 };
    };
    Counter.findByIdAndUpdate = async (id, update) => {
      const inc = update?.$inc?.seq || 0;
      const nextSeq = (counterDoc?._id === id ? counterDoc.seq : 0) + inc;
      counterDoc = { _id: id, seq: nextSeq };
      return counterDoc;
    };

    const nextId = await getNextSequenceValue('categories', mockModel);
    assert.strictEqual(nextId, 9);

    // Simulate counter lagging behind manually seeded id 12
    counterDoc = { _id: 'categories', seq: 9 };
    const mockModelLag = {
      findOne: () => ({
        sort: () => ({
          select: () => ({
            lean: async () => ({ _id: 12 })
          })
        })
      })
    };

    await syncSequenceMinValue('categories', mockModelLag);
    assert.strictEqual(counterDoc.seq, 12);

    const afterLagId = await getNextSequenceValue('categories', mockModelLag);
    assert.strictEqual(afterLagId, 13);
  });

  it('translateRekognitionLabelsToVi dịch chuẩn Vegetation/Path/Herbal/Daisy/Summer/Trail sang tiếng Việt', async () => {
    let translateCalled = false;
    const viTags = await translateRekognitionLabelsToVi(
      ['Vegetation', 'Path', 'Herbal', 'Daisy', 'Summer', 'Trail'],
      {
        translateTexts: async () => {
          translateCalled = true;
          return { translations: [], isMock: false };
        }
      }
    );

    assert.strictEqual(translateCalled, false);
    assert.deepStrictEqual(viTags, [
      'Thảm thực vật',
      'Lối đi',
      'Thảo mộc',
      'Hoa cúc',
      'Mùa hè',
      'Đường mòn'
    ]);
  });

  it('translateRekognitionLabelsToVi đọc đúng field translations từ Amazon Translate cho nhãn lạ và bỏ qua nhãn đã có dấu tiếng Việt', async () => {
    let receivedUnknown = [];
    const viTags = await translateRekognitionLabelsToVi(
      ['Hoa dã quỳ', 'Glacier', 'Suspension Bridge'],
      {
        translateTexts: async (items) => {
          receivedUnknown = items;
          return {
            translations: ['sông băng', 'cầu treo'],
            isMock: false
          };
        }
      }
    );

    assert.deepStrictEqual(receivedUnknown, ['Glacier', 'Suspension Bridge']);
    assert.deepStrictEqual(viTags, ['Hoa dã quỳ', 'Sông băng', 'Cầu treo']);
  });

  it('translateRekognitionLabelsToVi không làm rò chuỗi [Mock Translation] khi chạy local mock', async () => {
    const viTags = await translateRekognitionLabelsToVi(
      ['Glacier'],
      {
        translateTexts: async (items) => ({
          translations: items.map((i) => `[Mock Translation to vi] ${i}`),
          isMock: true
        })
      }
    );

    assert.deepStrictEqual(viTags, ['Glacier']);
  });

  it('resolveOrCreateCategoryFromLabels gom nhóm ảnh cây cỏ/hoa vào "Thiên nhiên & Phong cảnh" thay vì tạo danh mục tiếng Anh', async () => {
    let createdPayload = null;
    const mockCategoryModel = {
      find: () => ({
        lean: async () => [
          { _id: 1, name: 'Biển đảo', slug: 'bien-dao', icon: '🏖️' },
          { _id: 2, name: 'Núi', slug: 'nui', icon: '⛰️' }
        ]
      }),
      create: async (payload) => {
        createdPayload = payload;
        return { _id: 9, ...payload };
      }
    };

    const result = await resolveOrCreateCategoryFromLabels(
      ['Vegetation', 'Path', 'Herbal', 'Daisy', 'Summer', 'Trail'],
      ['Thảm thực vật', 'Lối đi', 'Thảo mộc', 'Hoa cúc', 'Mùa hè', 'Đường mòn'],
      { CategoryModel: mockCategoryModel }
    );

    assert.strictEqual(result._id, 9);
    assert.strictEqual(createdPayload.name, 'Thiên nhiên & Phong cảnh');
    assert.strictEqual(createdPayload.slug, 'thien-nhien-phong-canh');
  });
});
