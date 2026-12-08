import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { paymentAPI, authAPI } from '../services/api';
import { FiCheckCircle, FiXCircle, FiClock, FiZap, FiArrowRight, FiRefreshCw, FiHome } from 'react-icons/fi';

const POLL_INTERVAL_MS = 1500;
const POLL_MAX_TRIES = 12;

export default function PaymentReturnPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, updateUser } = useAuthStore();

  const txn_ref = searchParams.get('txn_ref') || searchParams.get('vnp_TxnRef');
  const vnp_ResponseCode = searchParams.get('vnp_ResponseCode');
  const error = searchParams.get('error');

  const [status, setStatus] = useState('polling'); // 'polling' | 'success' | 'failed' | 'expired' | 'error'
  const [payment, setPayment] = useState(null);
  const [tries, setTries] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    if (vnp_ResponseCode && vnp_ResponseCode !== '00') {
      setStatus('failed');
      return;
    }
    if (error || !txn_ref) {
      setStatus('error');
      return;
    }
    const verifyAndPoll = async () => {
      if (searchParams.get('vnp_SecureHash')) {
        try {
          await paymentAPI.verifyReturn(searchParams.toString());
        } catch {
          // Tiếp tục pollStatus để lấy trạng thái cuối cùng từ server
        }
      }
      pollStatus();
    };
    verifyAndPoll();
    return () => clearTimeout(timerRef.current);
  }, []);

  const pollStatus = async (attempt = 0) => {
    if (attempt >= POLL_MAX_TRIES) {
      setStatus('polling_timeout');
      return;
    }
    try {
      const res = await paymentAPI.getStatus(txn_ref);
      const data = res.data.data;
      setPayment(data);
      setTries(attempt + 1);

      if (data.status === 'pending') {
        // IPN chưa về — đợi thêm
        timerRef.current = setTimeout(() => pollStatus(attempt + 1), POLL_INTERVAL_MS);
      } else {
        setStatus(data.status); // success | failed | expired
        if (data.status === 'success') {
          authAPI.getMe().then(meRes => {
            if (meRes.data?.data) updateUser(meRes.data.data);
          }).catch(() => {});
        }
      }
    } catch (err) {
      if (attempt < POLL_MAX_TRIES - 1) {
        timerRef.current = setTimeout(() => pollStatus(attempt + 1), POLL_INTERVAL_MS);
      } else {
        setStatus('error');
      }
    }
  };

  const config = {
    success: {
      accentBar: 'from-emerald-400 via-teal-500 to-cyan-500',
      iconWrap: 'bg-emerald-100 text-emerald-600 ring-8 ring-emerald-50',
      icon: <FiCheckCircle size={36} />,
      badge: 'Hoàn tất • VNPay',
      badgeClass: 'bg-emerald-100 text-emerald-700',
      title: 'Thanh Toán Thành Công',
      subtitle: `Tài khoản của bạn đã được cộng thêm ${payment?.credits_purchased || 5} lượt AI Trip Generator VIP.`,
      boxBg: 'bg-gradient-to-b from-emerald-50/70 to-white border-emerald-100'
    },
    failed: {
      accentBar: 'from-rose-400 to-red-500',
      iconWrap: 'bg-red-100 text-red-600 ring-8 ring-red-50',
      icon: <FiXCircle size={36} />,
      badge: 'Không thành công',
      badgeClass: 'bg-red-100 text-red-700',
      title: 'Thanh Toán Thất Bại',
      subtitle: 'Giao dịch không thành công hoặc đã bị hủy. Tài khoản của bạn không bị trừ tiền.',
      boxBg: 'bg-gradient-to-b from-red-50/70 to-white border-red-100'
    },
    expired: {
      accentBar: 'from-amber-400 to-orange-500',
      iconWrap: 'bg-amber-100 text-amber-600 ring-8 ring-amber-50',
      icon: <FiClock size={36} />,
      badge: 'Hết hạn',
      badgeClass: 'bg-amber-100 text-amber-700',
      title: 'Giao Dịch Hết Hạn',
      subtitle: 'Phiên thanh toán đã quá 15 phút. Vui lòng thực hiện lại giao dịch mới.',
      boxBg: 'bg-gradient-to-b from-amber-50/70 to-white border-amber-100'
    },
    polling_timeout: {
      accentBar: 'from-blue-400 via-indigo-500 to-sky-500',
      iconWrap: 'bg-blue-100 text-blue-600 ring-8 ring-blue-50',
      icon: <FiRefreshCw size={32} className="animate-spin" />,
      badge: 'Đang đồng bộ VNPay',
      badgeClass: 'bg-blue-100 text-blue-700',
      title: 'Đang Xử Lý Giao Dịch',
      subtitle: 'Hệ thống đang xác nhận dữ liệu thanh toán từ VNPay. Vui lòng đợi vài giây rồi tải lại trang.',
      boxBg: 'bg-gradient-to-b from-blue-50/70 to-white border-blue-100'
    },
    error: {
      accentBar: 'from-rose-400 to-red-500',
      iconWrap: 'bg-red-100 text-red-600 ring-8 ring-red-50',
      icon: <FiXCircle size={36} />,
      badge: 'Lỗi xác thực',
      badgeClass: 'bg-red-100 text-red-700',
      title: 'Có Lỗi Xảy Ra',
      subtitle: error === 'invalid_signature' ? 'Chữ ký VNPay không hợp lệ.' : 'Không tìm thấy thông tin giao dịch.',
      boxBg: 'bg-gradient-to-b from-red-50/70 to-white border-red-100'
    },
  };

  const currentConfig = config[status];

  return (
    <div className="min-h-screen pt-24 pb-16 flex items-center justify-center p-4 sm:p-6 bg-gradient-to-br from-slate-50 via-sky-50/40 to-indigo-50/40 text-slate-800">
      <div className="w-full max-w-md">
        {status === 'polling' ? (
          <div className="bg-white rounded-3xl overflow-hidden border border-slate-200/80 shadow-xl shadow-slate-200/60">
            <div className="h-1.5 w-full bg-gradient-to-r from-blue-500 via-indigo-500 to-sky-400" />
            <div className="p-8 sm:p-10 text-center space-y-5">
              <div className="w-16 h-16 mx-auto rounded-full bg-blue-50 ring-8 ring-blue-50/60 flex items-center justify-center">
                <div className="w-9 h-9 border-[3px] border-blue-200 border-t-blue-600 rounded-full animate-spin" />
              </div>
              <div className="space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-600">
                  Đang xác thực thanh toán
                </span>
                <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Đang Xử Lý Giao Dịch</h2>
                <p className="text-slate-500 text-sm leading-relaxed">
                  Hệ thống đang đối chiếu kết quả từ VNPay và cập nhật lượt AI VIP cho bạn...
                </p>
              </div>
            </div>
          </div>
        ) : currentConfig ? (
          <div className="bg-white rounded-3xl overflow-hidden border border-slate-200/80 shadow-xl shadow-slate-200/60">
            <div className={`h-1.5 w-full bg-gradient-to-r ${currentConfig.accentBar}`} />
            <div className="p-7 sm:p-9 text-center space-y-6">
              {/* Status Header */}
              <div className={`p-6 rounded-2xl border ${currentConfig.boxBg} flex flex-col items-center gap-3`}>
                <div className={`w-16 h-16 rounded-full flex items-center justify-center ${currentConfig.iconWrap}`}>
                  {currentConfig.icon}
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-bold ${currentConfig.badgeClass}`}>
                  {currentConfig.badge}
                </span>
                <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">{currentConfig.title}</h1>
                <p className="text-slate-600 text-sm leading-relaxed max-w-sm">{currentConfig.subtitle}</p>
              </div>

              {/* Payment Details Receipt */}
              {payment && (
                <div className="bg-slate-50/90 rounded-2xl p-5 border border-slate-200/70 divide-y divide-slate-200/70 text-sm">
                  <div className="flex justify-between items-center pb-3">
                    <span className="text-slate-500 font-medium">Mã giao dịch</span>
                    <span className="font-mono font-bold text-slate-800 bg-white border border-slate-200 px-2.5 py-1 rounded-lg text-xs shadow-2xs">
                      {payment.txn_ref}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-3">
                    <span className="text-slate-500 font-medium">Số tiền thanh toán</span>
                    <span className="font-extrabold text-slate-900 text-base">
                      {payment.amount?.toLocaleString('vi-VN')} VNĐ
                    </span>
                  </div>
                  {status === 'success' && (
                    <div className="flex justify-between items-center pt-3">
                      <span className="text-slate-500 font-medium">Lượt AI nhận được</span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 font-extrabold text-sm">
                        <FiZap size={14} /> +{payment.credits_purchased} lượt VIP
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-3 justify-center pt-1">
                {status === 'success' ? (
                  <Link
                    to="/trips/ai"
                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-bold text-white transition-all no-underline shadow-lg shadow-blue-500/25 hover:brightness-105 active:scale-[0.98]"
                    style={{ background: 'linear-gradient(135deg, #2563eb, #4f46e5)' }}
                  >
                    <FiZap size={16} />
                    Tạo lịch trình AI ngay <FiArrowRight size={15} />
                  </Link>
                ) : status === 'polling_timeout' ? (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-bold text-white transition-all border-none cursor-pointer shadow-lg shadow-blue-500/25 hover:brightness-105 active:scale-[0.98]"
                    style={{ background: 'linear-gradient(135deg, #2563eb, #4f46e5)' }}
                  >
                    <FiRefreshCw size={15} />
                    Kiểm tra lại ngay
                  </button>
                ) : (
                  <Link
                    to="/trips/ai"
                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-bold text-white transition-all no-underline shadow-lg shadow-blue-500/25 hover:brightness-105 active:scale-[0.98]"
                    style={{ background: 'linear-gradient(135deg, #2563eb, #4f46e5)' }}
                  >
                    Thử lại giao dịch
                  </Link>
                )}

                <Link
                  to="/"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 transition-all border border-slate-200 no-underline"
                >
                  <FiHome size={15} /> Về trang chủ
                </Link>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
