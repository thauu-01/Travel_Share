import axios from 'axios';
import API from './api';

export const awsAPI = {
  getPresignedUrl: ({ filename, contentType, folder = 'uploads' }) =>
    API.post('/upload/presign', { filename, contentType, folder }),

  analyzeImage: (fileKey) =>
    API.post('/upload/analyze', { fileKey }),

  visualTripPlanner: (payload) =>
    API.post('/ai/visual-trip-planner', payload),

  ragSearch: (query) =>
    API.post('/ai/rag-search', { query }),

  getRagGuides: () =>
    API.get('/ai/rag-guides'),

  calculateRouteMatrix: (waypoints, travelMode = 'Car') =>
    API.post('/ai/route-matrix', { waypoints, travelMode }),

  calculateRoutes: ({ origin, destination, waypoints = [], travelMode = 'Car' }) =>
    API.post('/ai/routes', { origin, destination, waypoints, travelMode }),

  analyzePostReviews: (postId) =>
    API.post(`/posts/${postId}/analyze-reviews`),

  translateText: ({ text, texts, insights, targetLanguage = 'en', sourceLanguage = 'vi' }) =>
    API.post('/ai/translate', { text, texts, insights, targetLanguage, sourceLanguage }),

  /**
   * Upload directly from browser to S3 Presigned URL (or local mock PUT endpoint).
   * Uses a bare axios call without Authorization header so real S3 Presigned URL signatures stay valid.
   */
  uploadDirect: async (file, folder = 'uploads', onProgress) => {
    const presignRes = await API.post('/upload/presign', {
      filename: file.name,
      contentType: file.type,
      folder
    });

    const { uploadUrl, fileKey, publicUrl, isMock } = presignRes.data.data;

    await axios.put(uploadUrl, file, {
      headers: { 'Content-Type': file.type },
      onUploadProgress: (event) => {
        if (onProgress && event.total) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      }
    });

    return { fileKey, publicUrl, isMock };
  }
};

export default awsAPI;
