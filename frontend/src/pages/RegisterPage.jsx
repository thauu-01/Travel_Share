import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { authAPI } from '../services/api';
import toast from 'react-hot-toast';
import { FiEye, FiEyeOff, FiMail, FiArrowLeft, FiRefreshCw } from 'react-icons/fi';

export default function RegisterPage() {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm: '' });
  const [step, setStep] = useState(1); // 1: Form info | 2: Verify OTP
  const [otp, setOtp] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const { loginSuccess } = useAuthStore();
  const navigate = useNavigate();

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) return toast.error('Mật khẩu không khớp');
    if (form.password.length < 6) return toast.error('Mật khẩu tối thiểu 6 ký tự');
    setLoading(true);
    try {
      const res = await authAPI.sendRegisterOtp({
        email: form.email.trim(),
        full_name: form.full_name.trim()
      });
      setOtpToken(res.data?.data?.otpToken || '');
      setOtp('');
      setStep(2);
      toast.success('Mã OTP đã được gửi đến email của bạn!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể gửi mã OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setResending(true);
    try {
      const res = await authAPI.sendRegisterOtp({
        email: form.email.trim(),
        full_name: form.full_name.trim()
      });
      setOtpToken(res.data?.data?.otpToken || '');
      toast.success('Đã gửi lại mã OTP mới!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể gửi lại mã OTP');
    } finally {
      setResending(false);
    }
  };

  const handleVerifyAndRegister = async (e) => {
    e.preventDefault();
    if (otp.trim().length < 6) return toast.error('Vui lòng nhập đủ 6 chữ số OTP');
    setLoading(true);
    try {
      const res = await authAPI.register({
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
        otp: otp.trim(),
        otpToken
      });
      loginSuccess(res.data.data);
      toast.success('Xác thực OTP & đăng ký thành công!');
      navigate('/');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Đăng ký thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#f0f7ff] via-[#e0e7ff] to-[#f0f7ff] px-4">
      <div className="w-full max-w-md p-10 bg-white border border-indigo-100 rounded-3xl animate-in">
        <div className="text-center mb-2 text-[2.5rem]">{step === 1 ? '✈️' : '🔐'}</div>
        <h1 className="text-3xl font-extrabold text-center mb-1 gradient-text">
          {step === 1 ? 'Đăng ký' : 'Xác thực Email'}
        </h1>
        <p className="text-slate-500 text-center mt-1 mb-6 text-sm">
          {step === 1
            ? 'Tạo tài khoản TravelShare miễn phí'
            : <>Nhập mã OTP 6 chữ số đã gửi tới <strong className="text-slate-700">{form.email}</strong></>}
        </p>

        {step === 1 ? (
          <form onSubmit={handleRequestOtp}>
            <div className="mb-5">
              <label className="block mb-2 font-semibold text-sm text-slate-500">Họ và tên</label>
              <input
                type="text"
                className="w-full px-4 py-3 bg-white border border-indigo-100 rounded-xl text-slate-900 text-sm transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                placeholder="Nguyễn Văn A"
                value={form.full_name}
                onChange={e => setForm({ ...form, full_name: e.target.value })}
                required
              />
            </div>
            <div className="mb-5">
              <label className="block mb-2 font-semibold text-sm text-slate-500">Email</label>
              <input
                type="email"
                className="w-full px-4 py-3 bg-white border border-indigo-100 rounded-xl text-slate-900 text-sm transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                placeholder="you@example.com"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                required
              />
            </div>
            <div className="mb-5">
              <label className="block mb-2 font-semibold text-sm text-slate-500">Mật khẩu</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="w-full pl-4 pr-11 py-3 bg-white border border-indigo-100 rounded-xl text-slate-900 text-sm transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                  placeholder="Tối thiểu 6 ký tự"
                  value={form.password}
                  onChange={e => setForm({ ...form, password: e.target.value })}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 transition-colors border-none bg-transparent cursor-pointer p-1"
                  title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showPassword ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                </button>
              </div>
            </div>
            <div className="mb-5">
              <label className="block mb-2 font-semibold text-sm text-slate-500">Xác nhận mật khẩu</label>
              <div className="relative">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  className="w-full pl-4 pr-11 py-3 bg-white border border-indigo-100 rounded-xl text-slate-900 text-sm transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                  placeholder="Nhập lại mật khẩu"
                  value={form.confirm}
                  onChange={e => setForm({ ...form, confirm: e.target.value })}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(!showConfirm)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 transition-colors border-none bg-transparent cursor-pointer p-1"
                  title={showConfirm ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showConfirm ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl font-bold text-sm cursor-pointer transition-all border border-transparent bg-gradient-to-br from-blue-500 to-blue-700 text-white hover:-translate-y-px hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed shadow-md shadow-blue-500/20"
              disabled={loading}
            >
              <FiMail size={16} />
              {loading ? 'Đang gửi mã OTP...' : 'Tiếp tục & Gửi mã OTP'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyAndRegister}>
            <div className="mb-5">
              <label className="block mb-2 font-semibold text-sm text-slate-500 text-center">Mã OTP (6 chữ số)</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="w-full px-4 py-3.5 bg-slate-50 border border-indigo-200 rounded-xl text-slate-900 text-center text-2xl font-extrabold tracking-[0.5em] transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                placeholder="000000"
                value={otp}
                onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                autoFocus
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl font-bold text-sm cursor-pointer transition-all border border-transparent bg-gradient-to-br from-blue-500 to-blue-700 text-white hover:-translate-y-px hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed shadow-md shadow-blue-500/20"
              disabled={loading}
            >
              {loading ? 'Đang xác thực...' : 'Xác nhận & Tạo tài khoản'}
            </button>

            <div className="flex items-center justify-between mt-4 text-sm">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-700 bg-transparent border-none cursor-pointer font-medium"
              >
                <FiArrowLeft size={14} /> Sửa thông tin
              </button>
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resending}
                className="inline-flex items-center gap-1 text-blue-600 hover:underline bg-transparent border-none cursor-pointer font-semibold disabled:opacity-50"
              >
                <FiRefreshCw size={14} className={resending ? 'animate-spin' : ''} />
                {resending ? 'Đang gửi...' : 'Gửi lại mã OTP'}
              </button>
            </div>
          </form>
        )}

        <p className="text-center mt-6 text-slate-400 text-sm">
          Đã có tài khoản? <Link to="/login" className="text-blue-600 font-semibold hover:underline">Đăng nhập</Link>
        </p>
      </div>
    </div>
  );
}
