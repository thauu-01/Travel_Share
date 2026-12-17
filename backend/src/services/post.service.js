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
  beach: 'Biển đảo',
  sea: 'Biển',
  ocean: 'Đại dương',
  coast: 'Bờ biển',
  shoreline: 'Bờ biển',
  island: 'Đảo',
  water: 'Sông nước',
  lake: 'Hồ nước',
  river: 'Sông nước',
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
  architecture: 'Kiến trúc',
  heritage: 'Di sản',
  culture: 'Văn hóa',
  museum: 'Bảo tàng',
  city: 'Thành phố',
  urban: 'Đô thị',
  building: 'Kiến trúc',
  street: 'Đường phố',
  bridge: 'Cầu',
  hotel: 'Nghỉ dưỡng',
  resort: 'Nghỉ dưỡng',
  pool: 'Hồ bơi',
  sunset: 'Hoàng hôn',
  sunrise: 'Bình minh',
  sky: 'Bầu trời',
  cloud: 'Mây trời',
  flower: 'Hoa',
  park: 'Công viên',
  camping: 'Cắm trại',
  travel: 'Du lịch'
};

const CATEGORY_RULES = [
  { keywords: ['mountain', 'mountain range', 'peak', 'hill', 'hiking', 'forest'], name: 'Núi rừng', icon: '⛰️', matchTerms: ['nui', 'rung', 'trekking', 'cao nguyen'] },
  { keywords: ['beach', 'sea', 'ocean', 'coast', 'shoreline', 'island', 'boat'], name: 'Biển đảo', icon: '🏖️', matchTerms: ['bien', 'dao', 'vinh'] },
  { keywords: ['food', 'cuisine', 'culinary', 'meal', 'dish', 'restaurant', 'cafe', 'coffee'], name: 'Ẩm thực', icon: '🍜', matchTerms: ['am thuc', 'mon an', 'ca phe', 'nha hang'] },
  { keywords: ['temple', 'pagoda', 'shrine', 'heritage', 'culture', 'museum'], name: 'Văn hóa & Di sản', icon: '🏛️', matchTerms: ['van hoa', 'di san', 'chua', 'lich su'] },
  { keywords: ['hotel', 'resort', 'pool', 'spa'], name: 'Nghỉ dưỡng', icon: '🏨', matchTerms: ['nghi duong', 'resort', 'khach san'] },
  { keywords: ['city', 'urban', 'building', 'street', 'bridge', 'architecture'], name: 'Thành phố & Kiến trúc', icon: '🏙️', matchTerms: ['thanh pho', 'do thi', 'kien truc', 'check in'] },
  { keywords: ['waterfall', 'lake', 'river', 'nature', 'scenery', 'landscape', 'park', 'flower', 'outdoors'], name: 'Thiên nhiên & Phong cảnh', icon: '🌿', matchTerms: ['thien nhien', 'phong canh', 'canh quan', 'sinh thai'] }
];

async function translateRekognitionLabelsToVi(englishLabels = []) {
  if (!englishLabels.length) return [];
  const unknownLabels = [];
  const mapped = englishLabels.map((lbl) => {
    const key = String(lbl || '').trim().toLowerCase();
    if (REKOGNITION_VI_MAP[key]) return REKOGNITION_VI_MAP[key];
    unknownLabels.push(lbl);
    return null;
  });

  let translatedUnknown = [];
  if (unknownLabels.length > 0) {
    try {
      const res = await translateTexts(unknownLabels, 'vi', 'en');
      translatedUnknown = res?.translatedTexts || unknownLabels;
    } catch {
      translatedUnknown = unknownLabels;
    }
  }

  let uIdx = 0;
  const result = mapped.map((item) => item || translatedUnknown[uIdx++] || '');
  return [...new Set(result.map((t) => String(t).trim()).filter(Boolean))];
}

async function resolveOrCreateCategoryFromLabels(englishLabels = [], viLabels = []) {
  if (!englishLabels.length && !viLabels.length) return null;
  const lowerEn = englishLabels.map((l) => String(l || '').toLowerCase());

  let candidate = null;
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((kw) => lowerEn.includes(kw))) {
      candidate = rule;
      break;
    }
  }

  const targetName = candidate ? candidate.name : (viLabels[0] || 'Khám phá');
  const targetIcon = candidate ? candidate.icon : '📍';
  const targetSlug = createSlug(targetName);

  try {
    const existingCategories = await Category.find().lean();
    // 1. Check exact slug/name match or semantic keyword match with existing DB categories
    const matched = existingCategories.find((cat) => {
      const catSlug = createSlug(cat.name || cat.slug || '');
      if (catSlug === targetSlug) return true;
      if (candidate?.matchTerms?.some((term) => catSlug.includes(term.replace(/\s+/g, '-')))) {
        return true;
      }
      return false;
    });

    if (matched) {
      return matched;
    }

    // 2. Create new Vietnamese category if no match exists
    const created = await Category.create({
      name: targetName,
      slug: targetSlug,
      icon: targetIcon
    });
    return created;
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
      post.tags = [...new Set(post.tags.map((t) => REKOGNITION_VI_MAP[String(t || '').trim().toLowerCase()] || t))];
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
      const recomputedTags = [...new Set(currentImages.flatMap((img) => img.labels || []).filter(Boolean))];
      const userTags = Array.isArray(payload.tags) ? payload.tags : [];
      post.tags = [...new Set([...userTags, ...recomputedTags])];
    } else if (Array.isArray(payload.tags)) {
      post.tags = [...new Set(payload.tags)];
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
