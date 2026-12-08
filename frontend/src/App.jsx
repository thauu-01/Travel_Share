import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';

import Navbar from './components/Navbar';
import Footer from './components/Footer';
import { SupportChatWidget } from './components/chat/SupportChatWidget';

// User Pages
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import PostDetailPage from './pages/PostDetailPage';
import CreatePostPage from './pages/CreatePostPage';
import EditPostPage from './pages/EditPostPage';
import ExplorePage from './pages/ExplorePage';
import TripPlannerPage from './pages/TripPlannerPage';
import AITripPlannerPage from './pages/AITripPlannerPage';
import ProfilePage from './pages/ProfilePage';
import SearchPage from './pages/SearchPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import PaymentReturnPage from './pages/PaymentReturnPage';

// Admin Pages & Layout
import AdminLayout from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/tabs/AdminDashboard';
import AdminUsers from './pages/admin/tabs/AdminUsers';
import AdminPosts from './pages/admin/tabs/AdminPosts';
import AdminPlaces from './pages/admin/tabs/AdminPlaces';
import AdminCategories from './pages/admin/tabs/AdminCategories';
import AdminComments from './pages/admin/tabs/AdminComments';
import AdminReports from './pages/admin/tabs/AdminReports';
import AdminNotifications from './pages/admin/tabs/AdminNotifications';
import AdminSupport from './pages/admin/tabs/AdminSupport';
import AdminTransactions from './pages/admin/tabs/AdminTransactions';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

// Lắng nghe sự kiện auth:logout từ axios interceptor → redirect về /login
function AuthGuard() {
  useEffect(() => {
    const handleForceLogout = () => {
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    };
    window.addEventListener('auth:logout', handleForceLogout);
    return () => window.removeEventListener('auth:logout', handleForceLogout);
  }, []);
  return null;
}

function PageTitleUpdater() {
  const { pathname } = useLocation();

  useEffect(() => {
    let title = 'TravelShare - Chia sẻ & Khám phá Du lịch Việt Nam';

    if (pathname === '/') {
      title = 'Trang chủ | TravelShare';
    } else if (pathname === '/explore') {
      title = 'Khám phá Bản đồ | TravelShare';
    } else if (pathname === '/search') {
      title = 'Tìm kiếm & Lọc bài viết | TravelShare';
    } else if (pathname === '/trips') {
      title = 'Lịch trình chuyến đi | TravelShare';
    } else if (pathname === '/trips/ai') {
      title = '✨ AI Tạo Lịch Trình VIP | TravelShare';
    } else if (pathname === '/create-post') {
      title = 'Đăng bài viết mới | TravelShare';
    } else if (pathname.startsWith('/posts/') && pathname.endsWith('/edit')) {
      title = 'Chỉnh sửa bài viết | TravelShare';
    } else if (pathname.startsWith('/posts/')) {
      title = 'Chi tiết bài viết | TravelShare';
    } else if (pathname === '/login') {
      title = 'Đăng nhập | TravelShare';
    } else if (pathname === '/register') {
      title = 'Đăng ký tài khoản | TravelShare';
    } else if (pathname === '/forgot-password') {
      title = 'Quên mật khẩu | TravelShare';
    } else if (pathname.startsWith('/profile')) {
      title = 'Hồ sơ cá nhân | TravelShare';
    } else if (pathname === '/admin') {
      title = 'Tổng quan Hệ thống | Admin TravelShare';
    } else if (pathname === '/admin/users') {
      title = 'Quản lý Người dùng | Admin TravelShare';
    } else if (pathname === '/admin/posts') {
      title = 'Quản lý Bài viết | Admin TravelShare';
    } else if (pathname === '/admin/places') {
      title = 'Quản lý Địa điểm | Admin TravelShare';
    } else if (pathname === '/admin/categories') {
      title = 'Quản lý Danh mục | Admin TravelShare';
    } else if (pathname === '/admin/comments') {
      title = 'Quản lý Bình luận | Admin TravelShare';
    } else if (pathname === '/admin/reports') {
      title = 'Xử lý Báo cáo | Admin TravelShare';
    } else if (pathname === '/admin/notifications') {
      title = 'Phát sóng Thông báo | Admin TravelShare';
    } else if (pathname === '/admin/support') {
      title = 'Hỗ trợ CSKH | Admin TravelShare';
    } else if (pathname === '/admin/transactions') {
      title = 'Lịch sử Giao dịch | Admin TravelShare';
    } else if (pathname === '/payment/return') {
      title = 'Kết quả Thanh toán | TravelShare';
    }

    document.title = title;
  }, [pathname]);

  return null;
}

function AppContent() {
  const location = useLocation();
  const hideNavbar = location.pathname.startsWith('/admin');

  return (
    <>
      <ScrollToTop />
      <AuthGuard />
      <PageTitleUpdater />
      {!hideNavbar && <Navbar />}

      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/posts/:id" element={<PostDetailPage />} />
        <Route path="/posts/:id/edit" element={<EditPostPage />} />
        <Route path="/create-post" element={<CreatePostPage />} />
        <Route path="/explore" element={<ExplorePage />} />
        <Route path="/trips" element={<TripPlannerPage />} />
        <Route path="/trips/ai" element={<AITripPlannerPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/:id" element={<ProfilePage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/payment/return" element={<PaymentReturnPage />} />
        <Route path="/payment/vnpay-return" element={<PaymentReturnPage />} />

        {/* Admin routes */}
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminDashboard />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="posts" element={<AdminPosts />} />
          <Route path="places" element={<AdminPlaces />} />
          <Route path="categories" element={<AdminCategories />} />
          <Route path="comments" element={<AdminComments />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="notifications" element={<AdminNotifications />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="transactions" element={<AdminTransactions />} />
        </Route>
      </Routes>

      {/* Floating Support Chat Widget */}
      <SupportChatWidget />

      {!hideNavbar && <Footer />}

      <Toaster
        position="top-right"
        gutter={10}
        containerStyle={{
          top: hideNavbar ? 20 : 76,
          right: 20,
          zIndex: 99999
        }}
        toastOptions={{
          duration: 3200,
          style: {
            background: 'rgba(255, 255, 255, 0.96)',
            backdropFilter: 'blur(12px)',
            color: '#0f172a',
            borderRadius: '16px',
            padding: '12px 16px',
            fontSize: '14px',
            fontWeight: 600,
            border: '1px solid #e2e8f0',
            boxShadow: '0 12px 32px -4px rgba(15, 23, 42, 0.12), 0 4px 12px rgba(59, 130, 246, 0.08)',
            maxWidth: '380px'
          },
          success: {
            iconTheme: {
              primary: '#10b981',
              secondary: '#ecfdf5'
            },
            style: {
              background: 'linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%)',
              border: '1px solid #bbf7d0',
              color: '#065f46'
            }
          },
          error: {
            duration: 4200,
            iconTheme: {
              primary: '#ef4444',
              secondary: '#fef2f2'
            },
            style: {
              background: 'linear-gradient(135deg, #ffffff 0%, #fef2f2 100%)',
              border: '1px solid #fecaca',
              color: '#991b1b'
            }
          },
          loading: {
            style: {
              background: 'linear-gradient(135deg, #ffffff 0%, #eff6ff 100%)',
              border: '1px solid #bfdbfe',
              color: '#1e3a8a'
            }
          }
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  );
}
