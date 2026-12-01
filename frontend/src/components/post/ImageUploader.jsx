import React, { useRef, useState } from 'react';
import { FiImage, FiPlus, FiX, FiCheckCircle, FiAlertCircle, FiUploadCloud } from 'react-icons/fi';
import toast from 'react-hot-toast';
import awsAPI from '../../services/aws.api';

export function ImageUploader({
  existingImages = [],
  uploadedImages = [],
  onUploadedChange,
  onRemoveExisting,
  maxImages = 10,
  folder = 'uploads'
}) {
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const getExistingUrl = (img) => (typeof img === 'string' ? img : img?.image_url || '');

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const currentTotal = existingImages.length + uploadedImages.length;
    if (currentTotal + files.length > maxImages) {
      toast.error(`Tối đa ${maxImages} hình ảnh cho một bài viết`);
      return;
    }

    const validFiles = files.filter((file) => {
      if (!file.type.startsWith('image/')) {
        toast.error(`${file.name} không phải định dạng ảnh hợp lệ`);
        return false;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name} vượt quá 5MB`);
        return false;
      }
      return true;
    });

    if (!validFiles.length) return;

    const initialEntries = validFiles.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      preview: URL.createObjectURL(file),
      progress: 0,
      status: 'uploading',
      url: null,
      key: null,
      isMock: false,
      error: null
    }));

    onUploadedChange((prev) => [...prev, ...initialEntries]);

    await Promise.all(
      validFiles.map(async (file, idx) => {
        const entryId = initialEntries[idx].localId;
        try {
          const result = await awsAPI.uploadDirect(file, folder, (pct) => {
            onUploadedChange((prev) =>
              prev.map((item) => (item.localId === entryId ? { ...item, progress: pct } : item))
            );
          });

          onUploadedChange((prev) =>
            prev.map((item) =>
              item.localId === entryId
                ? {
                    ...item,
                    progress: 100,
                    status: 'done',
                    url: result.publicUrl,
                    key: result.fileKey,
                    isMock: result.isMock
                  }
                : item
            )
          );
        } catch (err) {
          const msg = err.response?.data?.message || 'Upload ảnh thất bại';
          toast.error(`${file.name}: ${msg}`);
          onUploadedChange((prev) =>
            prev.map((item) =>
              item.localId === entryId ? { ...item, status: 'error', error: msg } : item
            )
          );
        }
      })
    );
  };

  const handleInputChange = (e) => {
    handleFiles(e.target.files);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const handleRemoveUploaded = (localId) => {
    onUploadedChange((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((i) => i.localId !== localId);
    });
  };

  return (
    <div
      className={`bg-white rounded-2xl p-6 shadow-sm border transition-colors space-y-4 ${
        isDragging ? 'border-purple-400 bg-purple-50/20' : 'border-slate-100'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
            <FiImage className="text-purple-500" /> Hình ảnh đính kèm (Tối đa {maxImages} ảnh)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Tải trực tiếp lên Cloud Storage (Presigned URL). Tối đa 5MB/ảnh (JPG, PNG, WEBP).
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="px-3.5 py-1.5 rounded-xl border border-purple-200 bg-purple-50 text-purple-700 text-xs font-semibold hover:bg-purple-100 flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <FiPlus size={14} /> Thêm ảnh
        </button>
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleInputChange}
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
        />
      </div>

      {/* Existing Images (Edit mode) */}
      {existingImages.length > 0 && (
        <div>
          <div className="text-xs font-medium text-slate-500 mb-2">Ảnh hiện có:</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {existingImages.map((img, idx) => {
              const url = getExistingUrl(img);
              return (
                <div key={img?.id || url || idx} className="relative group rounded-xl overflow-hidden aspect-video border border-slate-200">
                  <img src={url} alt={`Existing ${idx}`} className="w-full h-full object-cover" />
                  {onRemoveExisting && (
                    <button
                      type="button"
                      onClick={() => onRemoveExisting(img)}
                      className="absolute top-2 right-2 w-7 h-7 bg-red-600/80 hover:bg-red-600 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="Xóa ảnh này"
                    >
                      <FiX size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Newly Direct-Uploaded Images with Progress Bar */}
      {uploadedImages.length > 0 && (
        <div>
          <div className="text-xs font-medium text-slate-500 mb-2">Ảnh mới tải lên:</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {uploadedImages.map((item) => (
              <div key={item.localId} className="relative group rounded-xl overflow-hidden aspect-video border border-blue-200 bg-slate-100">
                <img src={item.preview} alt={item.name} className="w-full h-full object-cover" />

                {/* Progress overlay while uploading */}
                {item.status === 'uploading' && (
                  <div className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center p-3 text-white">
                    <div className="text-xs font-bold mb-1.5">{item.progress}%</div>
                    <div className="w-full h-1.5 bg-white/30 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-400 transition-all duration-200"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Status badge */}
                {item.status === 'done' && (
                  <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600/90 text-white flex items-center gap-1 shadow">
                    <FiCheckCircle size={11} /> {item.isMock ? 'Local S3' : 'CloudFront'}
                  </span>
                )}

                {item.status === 'error' && (
                  <div className="absolute inset-0 bg-red-900/70 flex flex-col items-center justify-center p-2 text-white text-center">
                    <FiAlertCircle size={18} className="mb-1" />
                    <span className="text-[10px] leading-tight">Lỗi tải ảnh</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleRemoveUploaded(item.localId)}
                  className="absolute top-2 right-2 w-7 h-7 bg-red-600/85 hover:bg-red-600 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="Xóa ảnh này"
                >
                  <FiX size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {existingImages.length === 0 && uploadedImages.length === 0 && (
        <div
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-slate-200 rounded-xl p-8 text-center cursor-pointer hover:border-purple-300 hover:bg-purple-50/20 transition-all"
        >
          <FiUploadCloud className="mx-auto text-3xl text-slate-300 mb-2" />
          <div className="text-xs font-semibold text-slate-600">Kéo thả hoặc bấm vào đây để chọn ảnh</div>
          <div className="text-[11px] text-slate-400 mt-1">Hỗ trợ tải nhiều ảnh song song qua Presigned URL</div>
        </div>
      )}
    </div>
  );
}

export default ImageUploader;
