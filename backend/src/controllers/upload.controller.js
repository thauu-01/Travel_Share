import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { generatePresignedUrl } from '../aws/s3.service.js';
import { detectImageLabels } from '../aws/rekognition.service.js';
import { isAWSEnabled, awsConfig } from '../aws/aws.config.js';
import ApiResponse from '../utils/apiResponse.js';
import ApiError from '../utils/apiError.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

/**
 * POST /api/upload/presign
 * Returns a one-time presigned PUT URL (real S3 or local mock endpoint).
 */
export const getPresignedUrl = async (req, res, next) => {
  try {
    const { filename, contentType, folder = 'uploads' } = req.body || {};
    if (!filename || !contentType) {
      throw ApiError.badRequest('filename và contentType là bắt buộc');
    }

    const result = await generatePresignedUrl(folder, filename, contentType);
    return ApiResponse.success(res, result, 'Presigned URL đã được tạo');
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/upload/mock-s3?key=...
 * Simulates direct browser-to-S3 PUT upload in local/test environments.
 */
export const handleMockS3Upload = async (req, res, next) => {
  try {
    if (isAWSEnabled()) {
      throw ApiError.forbidden('Endpoint mock không khả dụng khi AWS đang bật');
    }

    const rawKey = req.query?.key;
    if (!rawKey || typeof rawKey !== 'string') {
      throw ApiError.badRequest('Thiếu tham số key');
    }

    const safeFilename = path.basename(rawKey);
    if (!safeFilename || safeFilename === '.' || safeFilename === '..') {
      throw ApiError.badRequest('Key không hợp lệ');
    }

    const fileBuffer = Buffer.isBuffer(req.body) ? req.body : null;
    if (!fileBuffer || fileBuffer.length === 0) {
      throw ApiError.badRequest('Nội dung file trống');
    }

    await fs.mkdir(LOCAL_UPLOADS_DIR, { recursive: true });
    const targetPath = path.join(LOCAL_UPLOADS_DIR, safeFilename);
    await fs.writeFile(targetPath, fileBuffer);

    return ApiResponse.success(res, {
      fileKey: rawKey,
      size: fileBuffer.length,
      publicUrl: `/api/upload/mock-files/${encodeURIComponent(safeFilename)}`
    }, 'Upload mock thành công');
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/upload/mock-files/:filename
 * Serves locally mock-uploaded files cleanly with the appropriate image Content-Type.
 */
export const serveMockUploadedFile = async (req, res, next) => {
  try {
    const safeFilename = path.basename(req.params.filename || '');
    if (!safeFilename || safeFilename === '.' || safeFilename === '..') {
      throw ApiError.badRequest('Tên file không hợp lệ');
    }

    const filePath = path.join(LOCAL_UPLOADS_DIR, safeFilename);
    try {
      await fs.access(filePath);
    } catch {
      throw ApiError.notFound('Không tìm thấy file ảnh');
    }

    const ext = path.extname(safeFilename).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    return res.sendFile(filePath);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/upload/analyze
 * Simulates / triggers Rekognition label & moderation detection for an uploaded S3/mock key.
 */
export const analyzeUploadedImage = async (req, res, next) => {
  try {
    const { fileKey } = req.body || {};
    if (!fileKey || typeof fileKey !== 'string') {
      throw ApiError.badRequest('fileKey là bắt buộc');
    }

    const analysis = await detectImageLabels(awsConfig.s3MediaBucket, fileKey);
    return ApiResponse.success(res, analysis, 'Phân tích ảnh hoàn tất');
  } catch (err) {
    next(err);
  }
};

export default {
  getPresignedUrl,
  handleMockS3Upload,
  serveMockUploadedFile,
  analyzeUploadedImage
};
