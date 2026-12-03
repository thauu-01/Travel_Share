import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiRefreshCw, FiGlobe, FiCheckCircle, FiAlertTriangle, FiCpu } from 'react-icons/fi';
import awsAPI from '../../services/aws.api';

const SENTIMENT_META = {
  POSITIVE: {
    label: 'Tích cực',
    emoji: '😊',
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    barClass: 'bg-gradient-to-r from-emerald-500 to-teal-500'
  },
  MIXED: {
    label: 'Đa chiều',
    emoji: '🤔',
    badgeClass: 'bg-amber-100 text-amber-700 border-amber-200',
    barClass: 'bg-gradient-to-r from-amber-500 to-orange-500'
  },
  NEUTRAL: {
    label: 'Trung lập',
    emoji: '😐',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    barClass: 'bg-gradient-to-r from-slate-500 to-indigo-500'
  },
  NEGATIVE: {
    label: 'Cần lưu ý',
    emoji: '😕',
    badgeClass: 'bg-rose-100 text-rose-700 border-rose-200',
    barClass: 'bg-gradient-to-r from-rose-500 to-red-500'
  }
};

export default function ReviewInsights({
  postId,
  commentCount = 0,
  initialInsights = null,
  isAuthenticated = false
}) {
  const [insights, setInsights] = useState(
    initialInsights?.sentiment ? initialInsights : null
  );
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translatedInsights, setTranslatedInsights] = useState(null);
  const [showTranslated, setShowTranslated] = useState(false);

  useEffect(() => {
    setInsights(initialInsights?.sentiment ? initialInsights : null);
    setTranslatedInsights(null);
    setShowTranslated(false);
  }, [postId, initialInsights?.analyzedAt]);

  const handleAnalyze = async () => {
    if (!isAuthenticated) {
      toast.error('Vui lòng đăng nhập để phân tích đánh giá bằng AI');
      return;
    }
    if (commentCount === 0) {
      toast.error('Bài viết chưa có bình luận nào để phân tích');
      return;
    }

    setLoading(true);
    try {
      const res = await awsAPI.analyzePostReviews(postId);
      setInsights(res.data.data);
      setTranslatedInsights(null);
      setShowTranslated(false);
      toast.success('Đã phân tích cảm xúc đánh giá!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể phân tích đánh giá lúc này');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleTranslate = async () => {
    if (!insights) return;
    if (showTranslated) {
      setShowTranslated(false);
      return;
    }
    if (translatedInsights) {
      setShowTranslated(true);
      return;
    }
    if (!isAuthenticated) {
      toast.error('Vui lòng đăng nhập để sử dụng Amazon Translate');
      return;
    }

    setTranslating(true);
    try {
      const res = await awsAPI.translateText({
        insights: {
          summary: insights.summary,
          pros: insights.pros || [],
          cons: insights.cons || []
        },
        targetLanguage: 'en',
        sourceLanguage: 'vi'
      });
      setTranslatedInsights(res.data.data);
      setShowTranslated(true);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể dịch nội dung lúc này');
    } finally {
      setTranslating(false);
    }
  };

  const activeContent = showTranslated && translatedInsights ? translatedInsights : insights;
  const meta = SENTIMENT_META[insights?.sentiment] || SENTIMENT_META.NEUTRAL;
  const pct = Math.min(100, Math.max(0, Number(insights?.positivePercentage ?? 0)));

  return (
    <div className="mb-8">
      {!insights ? (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-indigo-50/90 via-blue-50/70 to-sky-50/80 border border-indigo-100">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <FiCpu className="text-indigo-600 shrink-0" />
              <span>Tổng hợp cảm xúc cộng đồng bằng AI</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 mb-0">
              {commentCount > 0
                ? `Tóm tắt ưu điểm, nhược điểm từ ${commentCount} bình luận và hỗ trợ dịch sang Tiếng Anh.`
                : 'Hãy là người đầu tiên bình luận để mở khóa phân tích AI.'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading || commentCount === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-gradient-to-r from-indigo-600 to-blue-600 text-white hover:from-indigo-700 hover:to-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all border-none cursor-pointer shadow-sm shrink-0"
          >
            {loading ? '⏳ Đang phân tích...' : '✨ Phân tích Đánh giá bằng AI'}
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-gradient-to-br from-indigo-50/60 via-white to-sky-50/60 border border-indigo-100 p-5 sm:p-6 shadow-sm">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <FiCpu className="text-indigo-600" /> Phân tích Đánh giá AI
              </span>
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${meta.badgeClass}`}>
                {meta.emoji} {meta.label}
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                {insights.isMock ? 'Bedrock Mock' : 'Amazon Bedrock'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleTranslate}
                disabled={translating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <FiGlobe size={13} />
                {translating
                  ? 'Đang dịch...'
                  : showTranslated
                    ? 'Xem Tiếng Việt'
                    : 'Dịch sang Tiếng Anh'}
              </button>
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <FiRefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                {loading ? 'Đang cập nhật...' : 'Phân tích lại'}
              </button>
            </div>
          </div>

          {/* Sentiment bar */}
          <div className="mb-4 bg-white/90 rounded-xl p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-xs font-bold mb-2">
              <span className="text-slate-700">
                {meta.emoji} {pct}% Hài lòng
              </span>
              <span className="text-slate-400 font-medium">
                Dựa trên {insights.commentCount || commentCount} đánh giá
              </span>
            </div>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${meta.barClass}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {/* Summary */}
          {activeContent?.summary && (
            <p className="text-sm text-slate-700 leading-relaxed bg-white/90 p-3.5 rounded-xl border border-slate-100 mb-4">
              {activeContent.summary}
            </p>
          )}

          {/* Pros & Cons */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-emerald-50/60 border border-emerald-100 rounded-xl p-4">
              <div className="text-xs font-extrabold text-emerald-800 uppercase tracking-wide flex items-center gap-1.5 mb-2.5">
                <FiCheckCircle className="text-emerald-600" />
                {showTranslated ? 'Highlights (Pros)' : 'Ưu điểm nổi bật'}
              </div>
              {activeContent?.pros?.length > 0 ? (
                <ul className="space-y-1.5 m-0 pl-0 list-none text-xs sm:text-sm text-slate-700">
                  {activeContent.pros.map((pro, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="shrink-0">✅</span>
                      <span>{pro}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 italic m-0">Chưa ghi nhận ưu điểm nổi bật.</p>
              )}
            </div>

            <div className="bg-amber-50/60 border border-amber-100 rounded-xl p-4">
              <div className="text-xs font-extrabold text-amber-800 uppercase tracking-wide flex items-center gap-1.5 mb-2.5">
                <FiAlertTriangle className="text-amber-600" />
                {showTranslated ? 'Things to Note (Cons)' : 'Điểm cần lưu ý'}
              </div>
              {activeContent?.cons?.length > 0 ? (
                <ul className="space-y-1.5 m-0 pl-0 list-none text-xs sm:text-sm text-slate-700">
                  {activeContent.cons.map((con, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="shrink-0">⚠️</span>
                      <span>{con}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 italic m-0">Không ghi nhận nhược điểm đáng kể.</p>
              )}
            </div>
          </div>

          {showTranslated && (
            <div className="mt-3 text-[11px] text-slate-400 text-right">
              {translatedInsights?.isMock ? 'Translated via Amazon Translate Mock' : 'Translated by Amazon Translate'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
