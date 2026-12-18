import postRepository from '../repositories/post.repository.js';
import commentRepository from '../repositories/comment.repository.js';
import placeRepository from '../repositories/place.repository.js';
import tripRepository from '../repositories/trip.repository.js';
import appEventEmitter from '../events/eventEmitter.js';
import eventTypes from '../events/eventTypes.js';
import { detectImageLabels } from '../aws/rekognition.service.js';
import { translateTexts } from '../aws/translate.service.js';
import { analyzeReviewsSentiment } from '../aws/bedrock.service.js';
import { awsConfig } from '../aws/aws.config.js';
import Category from '../models/Category.js';
import { syncSequenceMinValue } from '../models/counter.js';
import { slugify as createSlug } from '../utils/slug.util.js';
import ApiError from '../utils/apiError.js';

const REKOGNITION_VI_MAP = {
  nature: 'Thiên nhiên',
  outdoors: 'Ngoài trời',
  scenery: 'Phong cảnh',
  landscape: 'Cảnh quan',
  mountain: 'Núi rừng',
  'mountain range': 'Dãy núi',
  peak: 'Đỉnh núi',
  hill: 'Đồi núi',
  hiking: 'Trekking',
  forest: 'Rừng cây',
  tree: 'Cây xanh',
  vegetation: 'Thảm thực vật',
  plant: 'Thực vật',
  herbal: 'Thảo mộc',
  herb: 'Thảo mộc',
  daisy: 'Hoa cúc',
  blossom: 'Hoa nở',
  petal: 'Cánh hoa',
  flora: 'Hệ thực vật',
  foliage: 'Tán lá',
  leaf: 'Lá cây',
  grass: 'Bãi cỏ',
  meadow: 'Đồng cỏ',
  field: 'Cánh đồng',
  garden: 'Khu vườn',
  path: 'Lối đi',
  trail: 'Đường mòn',
  road: 'Con đường',
  summer: 'Mùa hè',
  spring: 'Mùa xuân',
  autumn: 'Mùa thu',
  winter: 'Mùa đông',
  valley: 'Thung lũng',
  canyon: 'Hẻm núi',
  cliff: 'Vách đá',
  rock: 'Đá',
  stone: 'Đá',
  sand: 'Bãi cát',
  mist: 'Sương mù',
  fog: 'Sương mù',
  pine: 'Rừng thông',
  wood: 'Rừng gỗ',
  wilderness: 'Hoang dã',
  jungle: 'Rừng rậm',
  rainforest: 'Rừng nhiệt đới',
  countryside: 'Miền quê',
  rural: 'Nông thôn',
  farm: 'Nông trại',
  beach: 'Biển đảo',
  sea: 'Biển',
  ocean: 'Đại dương',
  coast: 'Bờ biển',
  shoreline: 'Bờ biển',
  island: 'Đảo',
  harbor: 'Bến cảng',
  port: 'Cảng biển',
  pier: 'Cầu cảng',
  bay: 'Vịnh',
  lagoon: 'Đầm phá',
  water: 'Sông nước',
  lake: 'Hồ nước',
  river: 'Sông nước',
  stream: 'Suối',
  pond: 'Ao hồ',
  waterfall: 'Thác nước',
  boat: 'Du thuyền',
  food: 'Ẩm thực',
  cuisine: 'Ẩm thực',
  culinary: 'Ẩm thực',
  meal: 'Món ăn',
  dish: 'Món ăn',
  restaurant: 'Nhà hàng',
  cafe: 'Cà phê',
  coffee: 'Cà phê',
  drink: 'Đồ uống',
  temple: 'Chùa chiền',
  pagoda: 'Chùa chiền',
  shrine: 'Đền thờ',
  palace: 'Cung điện',
  monument: 'Tượng đài',
  statue: 'Tượng',
  architecture: 'Kiến trúc',
  heritage: 'Di sản',
  culture: 'Văn hóa',
  museum: 'Bảo tàng',
  city: 'Thành phố',
  urban: 'Đô thị',
  building: 'Kiến trúc',
  tower: 'Tháp',
  street: 'Đường phố',
  bridge: 'Cầu',
  market: 'Chợ',
  hotel: 'Nghỉ dưỡng',
  resort: 'Nghỉ dưỡng',
  pool: 'Hồ bơi',
  sunset: 'Hoàng hôn',
  sunrise: 'Bình minh',
  sky: 'Bầu trời',
  cloud: 'Mây trời',
  night: 'Ban đêm',
  evening: 'Buổi tối',
  morning: 'Buổi sáng',
  flower: 'Hoa',
  park: 'Công viên',
  camping: 'Cắm trại',
  adventure: 'Khám phá',
  tourism: 'Du lịch',
  vacation: 'Kỳ nghỉ',
  person: 'Du khách',
  people: 'Du khách',
  human: 'Du khách',
  travel: 'Du lịch'
};

const CATEGORY_RULES = [
  { keywords: ['mountain', 'mountain range', 'peak', 'hill', 'hiking', 'forest', 'pine'], name: 'Núi rừng', icon: '⛰️', matchTerms: ['nui', 'rung', 'trekking', 'cao nguyen'] },
  { keywords: ['beach', 'sea', 'ocean', 'coast', 'shoreline', 'island', 'boat', 'bay', 'harbor', 'lagoon'], name: 'Biển đảo', icon: '🏖️', matchTerms: ['bien', 'dao', 'vinh'] },
  { keywords: ['food', 'cuisine', 'culinary', 'meal', 'dish', 'restaurant', 'cafe', 'coffee'], name: 'Ẩm thực', icon: '🍜', matchTerms: ['am thuc', 'mon an', 'ca phe', 'nha hang'] },
  { keywords: ['temple', 'pagoda', 'shrine', 'heritage', 'culture', 'museum', 'palace', 'monument'], name: 'Văn hóa & Di sản', icon: '🏛️', matchTerms: ['van hoa', 'di san', 'chua', 'lich su'] },
  { keywords: ['hotel', 'resort', 'pool', 'spa'], name: 'Nghỉ dưỡng', icon: '🏨', matchTerms: ['nghi duong', 'resort', 'khach san'] },
  { keywords: ['city', 'urban', 'building', 'street', 'bridge', 'architecture', 'tower', 'market'], name: 'Thành phố & Kiến trúc', icon: '🏙️', matchTerms: ['thanh pho', 'do thi', 'kien truc', 'check in'] },
  { keywords: ['countryside', 'rural', 'farm'], name: 'Làng quê', icon: '🌾', matchTerms: ['lang que', 'nong thon', 'mien que'] },
  { keywords: ['camping', 'adventure', 'climbing'], name: 'Mạo hiểm', icon: '🧗', matchTerms: ['mao hiem', 'cam trai'] },
  { keywords: ['waterfall', 'lake', 'river', 'stream', 'nature', 'scenery', 'landscape', 'park', 'flower', 'vegetation', 'plant', 'herbal', 'daisy', 'blossom', 'foliage', 'grass', 'meadow', 'field', 'garden', 'path', 'trail', 'valley', 'canyon', 'mist', 'fog', 'outdoors'], name: 'Thiên nhiên & Phong cảnh', icon: '🌿', matchTerms: ['thien nhien', 'phong canh', 'canh quan', 'sinh thai'] }
];

const HAS_VI_DIACRITICS_REGEX = /[\u00C0-\u024F\u1E00-\u1EFF]/;

function formatTranslatedTag(text = '') {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export async function translateRekognitionLabelsToVi(englishLabels = [], deps = {}) {
  if (!Array.isArray(englishLabels) || englishLabels.length === 0) return [];
  const translateBatchFn = deps.translateTexts || translateTexts;
  const unknownLabels = [];
  const mapped = englishLabels.map((lbl) => {
    const raw = String(lbl || '').trim();
    if (!raw) return '';
    const key = raw.toLowerCase();
    if (REKOGNITION_VI_MAP[key]) return REKOGNITION_VI_MAP[key];
    // Already contains Vietnamese diacritics — keep without calling Translate API
    if (HAS_VI_DIACRITICS_REGEX.test(raw)) return raw;
    unknownLabels.push(raw);
    return null;
  });

  let translatedUnknown = [];
  if (unknownLabels.length > 0) {
    try {
      const res = await translateBatchFn(unknownLabels.slice(0, 30), 'vi', 'en');
      const rawTranslations = res?.translations || res?.translatedTexts;
      if (!res?.isMock && Array.isArray(rawTranslations) && rawTranslations.length > 0) {
        translatedUnknown = unknownLabels.map((orig, idx) => {
          const candidate = String(rawTranslations[idx] || '').trim();
          if (!candidate || candidate.startsWith('[Mock Translation')) return orig;
          return formatTranslatedTag(candidate);
        });
      } else {
        translatedUnknown = unknownLabels;
      }
    } catch {
      translatedUnknown = unknownLabels;
    }
  }

  let uIdx = 0;
  const result = mapped.map((item) => (item !== null ? item : (translatedUnknown[uIdx++] || '')));
  return [...new Set(result.map((t) => String(t).trim()).filter(Boolean))];
}

function findMatchingCategory(existingCategories = [], targetSlug, candidate = null) {
  return existingCategories.find((cat) => {
    const slugs = [createSlug(cat.slug || ''), createSlug(cat.name || '')].filter(Boolean);
    if (slugs.includes(targetSlug)) return true;
    if (
      candidate?.matchTerms?.some((term) => {
        const normalizedTerm = term.replace(/\s+/g, '-');
        return slugs.some((s) => s.includes(normalizedTerm));
      })
    ) {
      return true;
    }
    return false;
  });
}

export async function resolveOrCreateCategoryFromLabels(englishLabels = [], viLabels = [], deps = {}) {
  if (!englishLabels.length && !viLabels.length) return null;
  const lowerEn = englishLabels.map((l) => String(l || '').toLowerCase());
  const CategoryModel = deps.CategoryModel || Category;
  const syncSequence = deps.syncSequenceMinValue || syncSequenceMinValue;

  let candidate = null;
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((kw) => lowerEn.includes(kw))) {
      candidate = rule;
      break;
    }
  }

  const targetName = candidate ? candidate.name : (viLabels[0] || 'Khám phá');
  const targetIcon = candidate ? candidate.icon : '📍';
  const targetSlug = createSlug(targetName) || 'kham-pha';

  try {
    const existingCategories = await CategoryModel.find().lean();
    // 1. Check exact slug/name match or semantic keyword match with existing DB categories
    const matched = findMatchingCategory(existingCategories, targetSlug, candidate);
    if (matched) {
      return matched;
    }

    // 2. Create new Vietnamese category if no match exists
    try {
      const created = await CategoryModel.create({
        name: targetName,
        slug: targetSlug,
        icon: targetIcon
      });
      return created;
    } catch (createErr) {
      if (createErr?.code === 11000) {
        const existingBySlug = await CategoryModel.findOne({ slug: targetSlug }).lean();
        if (existingBySlug) return existingBySlug;

        await syncSequence('categories', CategoryModel);
        return await CategoryModel.create({
          name: targetName,
          slug: targetSlug,
          icon: targetIcon
        });
      }
      throw createErr;
    }
  } catch (err) {
    console.warn('[Category Auto-Resolve] Failed:', err.message);
    return null;
  }
}

function extractS3KeyFromUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(/\/(uploads\/[^?#]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function normalizeUploadedImages(raw) {
  if (!raw) return [];
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [{ url: raw, key: extractS3KeyFromUrl(raw) }];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => {
      if (typeof item === 'string') return { url: item, key: extractS3KeyFromUrl(item) };
      if (item && (item.url || item.image_url)) {
        const url = item.url || item.image_url;
        return { url, key: item.key || item.s3_key || extractS3KeyFromUrl(url) };
      }
      return null;
    })
    .filter(Boolean);
}

async function analyzeUploadedImages(images) {
  const rawEnglishTags = new Set();
  const moderationLabels = new Set();
  let isFlagged = false;
  const analyzed = [];

  for (const img of images) {
    let analysis = { labels: [], isFlagged: false, moderationLabels: [] };
    if (img.key) {
      try {
        analysis = await detectImageLabels(awsConfig.s3MediaBucket, img.key);
      } catch (err) {
        console.warn('[Rekognition] Failed to analyze image:', img.key, err.message);
      }
    }

    if (analysis.isFlagged) {
      isFlagged = true;
      (analysis.moderationLabels || []).forEach((lbl) => moderationLabels.add(lbl));
    }
    const imgRawLabels = analysis.labels || [];
    imgRawLabels.forEach((lbl) => rawEnglishTags.add(lbl));
    const imgViLabels = await translateRekognitionLabelsToVi(imgRawLabels);

    analyzed.push({
      url: img.url,
      key: img.key,
      labels: imgViLabels,
      moderation_status: analysis.isFlagged ? 'REJECTED' : 'APPROVED'
    });
  }

  const englishList = [...rawEnglishTags];
  const viTags = await translateRekognitionLabelsToVi(englishList);
  const autoCategory = await resolveOrCreateCategoryFromLabels(englishList, viTags);

  return {
    analyzed,
    autoTags: viTags,
    autoCategoryId: autoCategory ? (autoCategory._id || autoCategory.id) : null,
    isFlagged,
    moderationLabels: [...moderationLabels]
  };
}

export class PostService {
  async getAllPosts(queryParams) {
    return await postRepository.getPostsWithFilter(queryParams);
  }

  async getPostById(postId, currentUserId = null) {
    const post = await postRepository.getPostByIdWithDetails(postId);
    if (!post) {
      throw ApiError.notFound('Không tìm thấy bài viết');
    }

    if (post.status !== 'published') {
      const isOwner = currentUserId && String(post.user_id) === String(currentUserId);
      if (!isOwner) {
        throw ApiError.forbidden('Bài viết này đang ở chế độ riêng tư hoặc chưa được duyệt');
      }
    }

    postRepository.incrementViews(postId, currentUserId).catch(err => {
      console.error('Error incrementing post views:', err);
    });

    if (Array.isArray(post.tags) && post.tags.length > 0) {
      const originalTags = [...post.tags];
      const translatedTags = await translateRekognitionLabelsToVi(originalTags);
      post.tags = translatedTags;
      if (JSON.stringify(translatedTags) !== JSON.stringify(originalTags)) {
        postRepository.updateById(postId, { tags: translatedTags }).catch(() => {});
      }
    }

    return post;
  }

  async getTrendingPosts() {
    return await postRepository.getTopViewedPosts(6);
  }

  async createPost(userId, payload, files = []) {
    const { title, content, rating, place_id, trip_id, uploaded_images, tags } = payload;

    if (place_id) {
      const placeExists = await placeRepository.exists({ _id: place_id });
      if (!placeExists) throw ApiError.badRequest('Địa điểm không tồn tại');
    }

    if (trip_id) {
      const trip = await tripRepository.findById(trip_id);
      if (!trip) throw ApiError.badRequest('Lịch trình không tồn tại');
      if (String(trip.user_id) !== String(userId)) {
        throw ApiError.forbidden('Bạn không có quyền đính kèm lịch trình này');
      }
    }

    const directImages = normalizeUploadedImages(uploaded_images);
    const rekognitionResult = directImages.length > 0
      ? await analyzeUploadedImages(directImages)
      : { analyzed: [], autoTags: [], isFlagged: false, moderationLabels: [] };

    const userTags = Array.isArray(tags) ? tags : [];
    const mergedTags = [...new Set([...userTags, ...rekognitionResult.autoTags])];

    const post = await postRepository.create({
      title: title.trim(),
      content: content.trim(),
      rating: rating ? parseInt(rating) : 5,
      place_id: place_id ? parseInt(place_id) : null,
      category_id: payload.category_id ? parseInt(payload.category_id) : (rekognitionResult.autoCategoryId || null),
      trip_id: trip_id ? parseInt(trip_id) : null,
      user_id: userId,
      status: rekognitionResult.isFlagged ? 'hidden' : 'published',
      is_moderated: !rekognitionResult.isFlagged,
      moderation_labels: rekognitionResult.moderationLabels,
      tags: mergedTags
    });

    const postId = post.id || post._id;
    const imagesToCreate = [];

    if (rekognitionResult.analyzed.length > 0) {
      rekognitionResult.analyzed.forEach((img, index) => {
        imagesToCreate.push({
          post_id: postId,
          image_url: img.url,
          s3_key: img.key,
          labels: img.labels,
          moderation_status: img.moderation_status,
          is_cover: index === 0
        });
      });
    } else if (files && files.length > 0) {
      files.forEach((file, index) => {
        imagesToCreate.push({
          post_id: postId,
          image_url: file.path,
          is_cover: index === 0
        });
      });
    }

    if (imagesToCreate.length > 0) {
      await postRepository.createPostImages(imagesToCreate);
    }

    return await postRepository.getPostByIdWithDetails(postId);
  }

  async updatePost(postId, userId, userRole, payload, files = []) {
    const { title, content, rating, place_id, trip_id, status, uploaded_images, images_to_remove } = payload;

    const post = await postRepository.findById(postId);
    if (!post) throw ApiError.notFound('Không tìm thấy bài viết');

    if (String(post.user_id) !== String(userId) && userRole !== 'admin') {
      throw ApiError.forbidden('Bạn không có quyền sửa bài viết này');
    }

    if (title) post.title = title.trim();
    if (content) post.content = content.trim();
    if (rating) post.rating = parseInt(rating);
    if (place_id !== undefined) post.place_id = place_id ? parseInt(place_id) : null;
    if (trip_id !== undefined) post.trip_id = trip_id ? parseInt(trip_id) : null;
    if (status && ['published', 'hidden', 'draft', 'archived'].includes(status)) {
      post.status = status;
    }

    // Handle selective image removal
    let imagesModified = false;
    if (images_to_remove) {
      const toRemoveList = Array.isArray(images_to_remove) ? images_to_remove : [images_to_remove];
      const urlsToRemove = toRemoveList
        .map((item) => (typeof item === 'string' ? item : item?.image_url || item?.url))
        .filter(Boolean);
      if (urlsToRemove.length > 0) {
        await postRepository.deletePostImagesByUrls(post.id || post._id, urlsToRemove);
        imagesModified = true;
      }
    }

    // Handle direct S3/mock uploaded images
    const directImages = normalizeUploadedImages(uploaded_images);
    if (directImages.length > 0) {
      imagesModified = true;
      const rekognitionResult = await analyzeUploadedImages(directImages);
      if (rekognitionResult.autoCategoryId && payload.category_id === undefined) {
        post.category_id = rekognitionResult.autoCategoryId;
      }
      if (rekognitionResult.isFlagged) {
        post.is_moderated = false;
        post.status = 'hidden';
        post.moderation_labels = [...new Set([...(post.moderation_labels || []), ...rekognitionResult.moderationLabels])];
      }

      const existingRemaining = await postRepository.getPostImages(post.id || post._id);
      const hasCover = existingRemaining.some((img) => img.is_cover);

      const newImagesData = rekognitionResult.analyzed.map((img, index) => ({
        post_id: post.id || post._id,
        image_url: img.url,
        s3_key: img.key,
        labels: img.labels,
        moderation_status: img.moderation_status,
        is_cover: !hasCover && index === 0
      }));
      await postRepository.createPostImages(newImagesData);
    } else if (files && files.length > 0) {
      imagesModified = true;
      await postRepository.deletePostImages(post.id || post._id);
      const imagesData = files.map((file, index) => ({
        post_id: post.id || post._id,
        image_url: file.path,
        is_cover: index === 0
      }));
      await postRepository.createPostImages(imagesData);
    }

    if (imagesModified) {
      const currentImages = await postRepository.getPostImages(post.id || post._id);
      const rawLabels = [...new Set(currentImages.flatMap((img) => img.labels || []).filter(Boolean))];
      const recomputedTags = await translateRekognitionLabelsToVi(rawLabels);
      const userTags = Array.isArray(payload.tags) ? await translateRekognitionLabelsToVi(payload.tags) : [];
      post.tags = [...new Set([...userTags, ...recomputedTags])];
    } else if (Array.isArray(payload.tags)) {
      post.tags = await translateRekognitionLabelsToVi(payload.tags);
    } else if (Array.isArray(post.tags) && post.tags.length > 0) {
      post.tags = await translateRekognitionLabelsToVi(post.tags);
    }

    await post.save();
    return await postRepository.getPostByIdWithDetails(post.id || post._id);
  }

  async deletePost(postId, userId, userRole) {
    const post = await postRepository.findById(postId);
    if (!post) throw ApiError.notFound('Không tìm thấy bài viết');

    if (String(post.user_id) !== String(userId) && userRole !== 'admin') {
      throw ApiError.forbidden('Bạn không có quyền xóa bài viết này');
    }

    await postRepository.deletePostImages(postId);
    await post.deleteOne();
    return { message: 'Xóa bài viết thành công' };
  }

  async toggleLike(postId, user) {
    const post = await postRepository.findById(postId);
    if (!post) throw ApiError.notFound('Không tìm thấy bài viết');

    const result = await postRepository.toggleLike(postId, user.id);

    if (result.liked) {
      appEventEmitter.emit(eventTypes.POST_LIKED, {
        post,
        fromUser: user
      });
    }

    return result;
  }

  /**
   * Aggregate post comments & nested replies and analyze sentiment via Amazon Bedrock (or local mock).
   */
  async analyzePostReviews(postId) {
    const post = await postRepository.findById(postId);
    if (!post) {
      throw ApiError.notFound('Không tìm thấy bài viết');
    }

    const comments = await commentRepository.getCommentsByPostId(postId);
    const reviewTexts = [];
    for (const c of comments || []) {
      if (c?.content && String(c.content).trim()) {
        reviewTexts.push(String(c.content).trim());
      }
      if (Array.isArray(c?.replies)) {
        for (const r of c.replies) {
          if (r?.content && String(r.content).trim()) {
            reviewTexts.push(String(r.content).trim());
          }
        }
      }
    }

    if (reviewTexts.length === 0) {
      throw ApiError.badRequest('Bài viết chưa có bình luận nào để phân tích');
    }

    const insights = await analyzeReviewsSentiment(reviewTexts, {
      postTitle: post.title
    });

    try {
      if (typeof postRepository.updateById === 'function') {
        await postRepository.updateById(postId, { review_insights: insights });
      }
    } catch (persistErr) {
      console.warn('[PostService] Could not cache review_insights:', persistErr.message);
    }

    return insights;
  }
}

export const postService = new PostService();
export default postService;
