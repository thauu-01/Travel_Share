import postRepository from '../repositories/post.repository.js';
import commentRepository from '../repositories/comment.repository.js';
import placeRepository from '../repositories/place.repository.js';
import tripRepository from '../repositories/trip.repository.js';
import appEventEmitter from '../events/eventEmitter.js';
import eventTypes from '../events/eventTypes.js';
import { detectImageLabels } from '../aws/rekognition.service.js';
import { analyzeReviewsSentiment } from '../aws/bedrock.service.js';
import { awsConfig } from '../aws/aws.config.js';
import ApiError from '../utils/apiError.js';

function normalizeUploadedImages(raw) {
  if (!raw) return [];
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [{ url: raw, key: null }];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => {
      if (typeof item === 'string') return { url: item, key: null };
      if (item && (item.url || item.image_url)) {
        return { url: item.url || item.image_url, key: item.key || item.s3_key || null };
      }
      return null;
    })
    .filter(Boolean);
}

async function analyzeUploadedImages(images) {
  const autoTags = new Set();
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
    (analysis.labels || []).forEach((lbl) => autoTags.add(lbl));

    analyzed.push({
      url: img.url,
      key: img.key,
      labels: analysis.labels || [],
      moderation_status: analysis.isFlagged ? 'REJECTED' : 'APPROVED'
    });
  }

  return {
    analyzed,
    autoTags: [...autoTags],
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
    if (images_to_remove) {
      const toRemoveList = Array.isArray(images_to_remove) ? images_to_remove : [images_to_remove];
      const urlsToRemove = toRemoveList
        .map((item) => (typeof item === 'string' ? item : item?.image_url || item?.url))
        .filter(Boolean);
      if (urlsToRemove.length > 0) {
        await postRepository.deletePostImagesByUrls(post.id || post._id, urlsToRemove);
      }
    }

    // Handle direct S3/mock uploaded images
    const directImages = normalizeUploadedImages(uploaded_images);
    if (directImages.length > 0) {
      const rekognitionResult = await analyzeUploadedImages(directImages);
      post.tags = [...new Set([...(post.tags || []), ...rekognitionResult.autoTags])];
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
      await postRepository.deletePostImages(post.id || post._id);
      const imagesData = files.map((file, index) => ({
        post_id: post.id || post._id,
        image_url: file.path,
        is_cover: index === 0
      }));
      await postRepository.createPostImages(imagesData);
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
