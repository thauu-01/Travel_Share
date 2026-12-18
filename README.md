# TravelShare – Nền Tảng Chia Sẻ Hành Trình Du Lịch

## Giới thiệu chung

**TravelShare** là một nền tảng mạng xã hội du lịch hiện đại, cho phép người dùng chia sẻ trải nghiệm khám phá địa điểm, kết nối cộng đồng yêu du lịch và lập kế hoạch hành trình thông minh. Dự án được thiết kế theo nguyên tắc **Local-First ("Code Once, Switch Anywhere")** — vừa chạy cục bộ linh hoạt bằng Docker Compose, vừa được nâng cấp triển khai thực tế trọn gói trên **AWS Cloud (`ap-southeast-1` Singapore)** với Hạ tầng dưới dạng mã (**AWS CloudFormation**), mạng phân phối toàn cầu (**Amazon CloudFront**), hệ sinh thái **AWS AI bản địa** (**Amazon Rekognition, Amazon Comprehend, Amazon Translate, Amazon Location Routes v2, S3 Direct RAG**) và luồng thanh toán bất đồng bộ **VNPay → API Gateway → SQS FIFO → AWS Lambda → Amazon SES**.

* 🌐 **Live Demo (AWS Production):** [https://www.travelshare-vn.cloud-ip.cc](https://www.travelshare-vn.cloud-ip.cc)
* 📘 **Báo cáo AWS FCAJ Workshop:** [https://thauu-01.github.io/FCAJ_Workshop_Report/](https://thauu-01.github.io/FCAJ_Workshop_Report/) ([GitHub Repo](https://github.com/thauu-01/FCAJ_Workshop_Report))

![alt text](image.png)

## Mục lục (Table of Contents)

1. [Tính năng nổi bật](#tinh-nang-noi-bat)
2. [Kiến trúc và Công nghệ](#kien-truc-va-cong-nghe)
3. [Cấu hình và Cài đặt (Local & Docker)](#cau-hinh-va-cai-dat)
4. [Kiến trúc & Triển khai trên AWS Cloud](#trien-khai-aws-cloud)
5. [Cách sử dụng & Kiểm thử](#cach-su-dung)
6. [Liên hệ](#lien-he)

---

<a id="tinh-nang-noi-bat"></a>
## ✨ Tính năng nổi bật

Các chức năng chính được triển khai và phân chia rõ ràng theo từng vai trò người dùng:

### 1. Tính năng chung

* **Xác thực & Bảo mật:** Đăng ký, đăng nhập an toàn sử dụng JWT (Access Token + Refresh Token). Xác thực OTP qua Email cho các thao tác nhạy cảm. Phân quyền rõ ràng: **Admin** và **User**.
* **Mạng xã hội du lịch:** Đăng bài chia sẻ kèm hình ảnh, bình luận, thích (like), lưu bài viết, theo dõi người dùng và khám phá địa điểm du lịch.
* **Giao tiếp Realtime:** Chat hỗ trợ khách hàng thời gian thực giữa người dùng và Admin (sử dụng **Socket.io**). Trợ lý AI tự động phản hồi khi Admin không online.
* **Thông báo Realtime:** Hệ thống thông báo tức thời về các tương tác mới (like, bình luận, đăng bài, giao dịch, v.v.).

### 2. Người dùng (User)

* **Khám phá, Tìm kiếm & Tối ưu Lộ trình Bản đồ:** Duyệt bài viết theo xu hướng (trending), tìm kiếm theo địa điểm/tên/danh mục, xem bản đồ tương tác (**Leaflet / OpenStreetMap**) và tính toán khoảng cách/tuyến đường thực tế bám theo đường phố bằng **Amazon Location Service Routes v2** (`CalculateRoutes` & `CalculateRouteMatrix`).
* **Quản lý bài viết & Pipeline Ảnh Thông minh:** Tạo, chỉnh sửa, xóa bài chia sẻ trải nghiệm du lịch. Trên AWS, ảnh được tải trực tiếp lên **Amazon S3 (Presigned PUT URL)**, tự động nén sinh 3 kích thước WebP (`150w`, `600w`, `1200w`) qua **AWS Lambda (Sharp)**, kiểm duyệt nội dung nhạy cảm bằng **Amazon Rekognition** và dịch nhãn sang tiếng Việt bằng **Amazon Translate** để tự động gắn **Tags** & **Danh mục**.
* **Lập lịch trình du lịch & Visual Trip Planner (AWS AI + S3 RAG):** Tự tạo lịch trình thủ công theo từng ngày, hoặc tải lên một bức ảnh địa danh để **Amazon Rekognition (`DetectLabels` + `DetectText`)** nhận diện điểm đến, kết hợp tra cứu 12 bộ cẩm nang du lịch thực tế trên **Amazon S3 Direct RAG** (giá vé, giờ mở cửa, đặc sản) và dữ liệu địa điểm TravelShare để lập lịch trình tối ưu (chế độ Local hỗ trợ thêm Groq AI).
* **Phân tích Đánh giá AI (Review Insights):** Dưới mỗi bài viết, người dùng có thể bấm phân tích bình luận cộng đồng theo yêu cầu bằng **Amazon Comprehend (`DetectSentiment` + `DetectKeyPhrases`)** kết hợp **Amazon Translate (`vi ↔ en`)** để tổng hợp tỷ lệ hài lòng, ưu điểm nổi bật và điểm cần lưu ý (hỗ trợ chuyển đổi xem song ngữ Việt/Anh).
* **Mua lượt AI & Hóa đơn điện tử:** Thanh toán trực tuyến qua cổng **VNPay** (HMAC-SHA512), xử lý bất đồng bộ chống trùng lặp qua **API Gateway → SQS FIFO → AWS Lambda** và tự động gửi hóa đơn điện tử + OTP 6 số qua **Amazon SES**.
* **Báo cáo vi phạm:** Báo cáo bài viết hoặc bình luận không phù hợp để quản trị viên xét duyệt.

### 3. Quản trị viên (Admin)

* **Quản lý Hệ thống:** Quản lý toàn bộ tài khoản người dùng, duyệt/xử lý báo cáo vi phạm nội dung, quản lý danh mục địa điểm.
* **Quản lý Giao dịch:** Theo dõi toàn bộ lịch sử giao dịch VNPay, trạng thái thanh toán (pending, success, failed, expired).
* **Hỗ trợ khách hàng:** Giao diện Dashboard Chat chuyên nghiệp để quản lý và phản hồi trực tiếp các cuộc hội thoại từ người dùng theo thời gian thực.
* **Thống kê & Báo cáo:** Xem tổng quan số liệu hệ thống: tổng người dùng, bài viết, địa điểm, doanh thu giao dịch và báo cáo vi phạm chờ xử lý.
* **Gửi Thông báo:** Tạo và gửi thông báo hệ thống đến toàn bộ hoặc từng người dùng cụ thể.

---

<a id="kien-truc-va-cong-nghe"></a>
## 💻 Kiến trúc và Công nghệ

Dự án được xây dựng theo mô hình **Client-Server** (tách biệt hoàn toàn Backend API và Frontend React SPA), hỗ trợ chuyển đổi linh hoạt giữa môi trường **Local / Docker Compose** và **AWS Cloud Production** thông qua biến môi trường (`STORAGE_PROVIDER`, `AI_PROVIDER`, `EMAIL_PROVIDER`, `PAYMENT_MODE`).

### Backend

| Công nghệ | Vai trò chính | Badge |
| :--- | :--- | :--- |
| **Node.js 20 & Express** | Nền tảng server và xây dựng RESTful API (Clean Architecture) | ![NodeJS](https://img.shields.io/badge/Node.js-6DA55F?style=flat-square&logo=node.js&logoColor=white) ![Express](https://img.shields.io/badge/Express-000000?style=flat-square&logo=express&logoColor=white) |
| **MongoDB & Mongoose** | Hệ quản trị CSDL NoSQL, ODM và MongoDB Atlas Transactions | ![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white) |
| **Socket.io** | Truyền thông thời gian thực (Realtime Chat & Notifications) | ![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=flat-square&logo=socket.io&logoColor=white) |
| **AWS SDK v3 (AI & Cloud)** | Tích hợp S3, Rekognition, Comprehend, Translate, Location, SQS, SES, Secrets Manager | ![AWS](https://img.shields.io/badge/AWS_SDK_v3-232F3E?style=flat-square&logo=amazonaws&logoColor=white) |
| **Groq AI / Cloudinary / Nodemailer** | Tùy chọn chạy chế độ Local-First (AI, ảnh & Gmail SMTP) | ![Groq](https://img.shields.io/badge/Groq_AI-F55036?style=flat-square) ![Cloudinary](https://img.shields.io/badge/Cloudinary-3448C5?style=flat-square&logo=cloudinary&logoColor=white) |
| **VNPAY** | Cổng thanh toán điện tử với HMAC-SHA512 & IPN Webhook | ![VNPAY](https://img.shields.io/badge/VNPAY-004A9C?style=flat-square) |
| **JSON Web Token** | Xác thực Access Token & Refresh Token | ![JWT](https://img.shields.io/badge/JWT-000000?style=flat-square&logo=jsonwebtokens&logoColor=white) |

### Frontend

| Công nghệ | Vai trò chính | Badge |
| :--- | :--- | :--- |
| **React 19** | Thư viện xây dựng giao diện người dùng | ![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB) |
| **Vite** | Công cụ build frontend nhanh chóng | ![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white) |
| **Redux Toolkit** | Quản lý global state (auth, user profile) | ![Redux](https://img.shields.io/badge/Redux_Toolkit-764ABC?style=flat-square&logo=redux&logoColor=white) |
| **React Router DOM v7** | Bộ định tuyến Client-side | ![React Router](https://img.shields.io/badge/React_Router-CA4245?style=flat-square&logo=react-router&logoColor=white) |
| **Tailwind CSS v4** | Framework CSS hiện đại giúp thiết kế UI nhanh chóng | ![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=flat-square&logo=tailwind-css&logoColor=white) |
| **Leaflet / React-Leaflet** | Hiển thị bản đồ tương tác, đánh dấu địa điểm (OpenStreetMap) | ![Leaflet](https://img.shields.io/badge/Leaflet-199900?style=flat-square&logo=leaflet&logoColor=white) |
| **Axios** | HTTP Client giao tiếp với Backend API | ![Axios](https://img.shields.io/badge/Axios-5A29E4?style=flat-square&logo=axios&logoColor=white) |
| **Socket.io Client** | Kết nối realtime với Backend | ![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=flat-square&logo=socket.io&logoColor=white) |

### Triển khai (DevOps & AWS Cloud)

| Nhóm | Dịch vụ / Công nghệ | Vai trò chính |
| :--- | :--- | :--- |
| **IaC & Container** | **AWS CloudFormation, Amazon ECR, ECS Fargate, Docker** | Dựng hạ tầng lõi bằng mã (`travelshare-phase1-base-infra.yml`), chạy container Backend serverless (`DesiredCount=1`, Rolling `100%–200%`, không dùng static AWS keys) |
| **Mạng & Edge** | **Amazon VPC (2 AZs), ALB, Single NAT Gateway, S3 Gateway Endpoint, CloudFront, ACM (`us-east-1`), ClouDNS** | Cô lập ECS trong Private Subnets (`10.0.11.0/24`, `10.0.12.0/24`), truy cập S3 miễn phí qua Gateway Endpoint, phân phối SPA/Media toàn cầu HTTPS TLS 1.2 qua CloudFront OAC |
| **Lưu trữ & CSDL** | **Amazon S3 (×3 Private Buckets), MongoDB Atlas M0** | `FrontendBucket` (React SPA), `MediaBucket` (Presigned PUT `uploads/` & `processed/`), `RAGKnowledgeBucket` (`travel-guides/*.md`) và MongoDB Atlas Replica Set |
| **AI & Bản đồ AWS** | **Amazon Rekognition, Amazon Comprehend, Amazon Translate, Amazon Location Service (Routes v2)** | Kiểm duyệt & nhận diện ảnh (`DetectModerationLabels`, `DetectLabels`, `DetectText`), phân tích cảm xúc bình luận (`DetectSentiment`, `DetectKeyPhrases`), dịch thuật `vi ↔ en`, tối ưu lộ trình bản đồ |
| **Serverless & Email** | **API Gateway (HTTP API), Amazon SQS FIFO (+ DLQ), AWS Lambda (×2), Amazon SES** | `imageProcessor` (Sharp WebP + Rekognition), `paymentWorker` (xử lý VNPay IPN lũy đẳng qua SQS FIFO `maxReceiveCount=3`), gửi OTP 6 số & hóa đơn điện tử qua SES |
| **Bảo mật & Giám sát** | **IAM Roles (STS), AWS Secrets Manager, Amazon CloudWatch (Logs/Metrics/3 Alarms), Amazon SNS** | Lưu bí mật tập trung (`travelshare/production/credentials`), giám sát độ trễ AI / kiểm duyệt ảnh / hàng đợi DLQ và gửi cảnh báo tức thời tới email quản trị viên |
| **Local DevOps** | **Docker Compose & Nginx** | Đóng gói và chạy thử nghiệm nhanh toàn hệ thống trên máy cục bộ |

---

<a id="cau-hinh-va-cai-dat"></a>
## 🔧 Cấu hình và Cài đặt

### Yêu cầu hệ thống

* **Node.js** >= 18.x
* **npm** >= 9.x
* **Docker & Docker Compose** (nếu chạy bằng container)
* Tài khoản **MongoDB Atlas** (Cluster có Replica Set để hỗ trợ Transactions)
* Tài khoản **Cloudinary** (lưu trữ ảnh)
* **GROQ API Key** – đăng ký tại [console.groq.com](https://console.groq.com)
* Tài khoản **VNPay Sandbox** – đăng ký tại [sandbox.vnpayment.vn](https://sandbox.vnpayment.vn)

---

### Cách 1: Chạy thủ công (Development)

#### Bước 1 – Clone Repository
```bash
git clone <repository-url>
cd travelshare
```

#### Bước 2 – Cài đặt và cấu hình Backend
```bash
cd backend
npm install
```

Tạo file `.env` dựa theo file `.env.example` và điền các giá trị tương ứng:
```properties
# ===================== DATABASE =====================
MONGODB_URI=mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/travelshare?retryWrites=true&w=majority

# ===================== JWT =====================
JWT_SECRET=your-super-secret-jwt-key
JWT_REFRESH_SECRET=your-super-secret-refresh-key
JWT_EXPIRE=15m
JWT_REFRESH_EXPIRE=7d

# ===================== SERVER =====================
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173

# ===================== AI SERVICES =====================
GROQ_API_KEY=gsk_your_groq_api_key_here
GEMINI_API_KEY=your_gemini_api_key_here

# ===================== CLOUDINARY =====================
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret

# ===================== EMAIL (Gmail SMTP) =====================
MAIL_HOST=smtp.gmail.com
MAIL_PORT=587
MAIL_USER=your_email@gmail.com
MAIL_PASSWORD=your_app_password
MAIL_FROM=noreply@travelshare.com

# ===================== VNPAY SANDBOX =====================
VNPAY_TMN_CODE=your-vnpay-tmn-code
VNPAY_HASH_SECRET=your-vnpay-hash-secret
VNPAY_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_RETURN_URL=http://localhost/api/payment/vnpay-return
VNPAY_IPN_URL=https://your-ngrok-domain.ngrok-free.dev/api/payment/vnpay-ipn

# ===================== DEV ONLY =====================
ALLOW_TEST_OTP=true
```

Khởi chạy backend:
```bash
npm run dev
```
> Backend chạy tại: `http://localhost:5000`

#### Bước 3 – Cài đặt và cấu hình Frontend
```bash
cd ../frontend
npm install
```

Tạo file `.env` trong thư mục frontend:
```properties
VITE_API_URL=http://localhost:5000/api
VITE_SOCKET_URL=http://localhost:5000
```

Khởi chạy frontend:
```bash
npm run dev
```
> Frontend chạy tại: `http://localhost:5173`

---

### Cách 2: Triển khai bằng Docker 🐳

Dự án hỗ trợ chạy toàn bộ ứng dụng qua Docker Compose (Backend + Frontend/Nginx trong cùng network).

#### Chuẩn bị
* Đã cài đặt **Docker Desktop** và **Docker Compose**.
* Đã tạo và cấu hình đầy đủ file `backend/.env` theo hướng dẫn ở Bước 2.

#### Khởi chạy tất cả dịch vụ
Tại thư mục gốc của dự án:
```bash
docker compose up --build -d
```

Lệnh trên sẽ tự động:
1. Build image **Backend** từ `backend/Dockerfile` (Node.js 20 Alpine).
2. Build image **Frontend** từ `frontend/Dockerfile` (Vite Build + Nginx Alpine).
3. Khởi chạy container `travelshare-backend` trên cổng **5000**.
4. Khởi chạy container `travelshare-frontend` (Nginx Reverse Proxy) trên cổng **80**.
5. Health check tự động – frontend chờ backend sẵn sàng trước khi start.

#### Kiểm tra trạng thái
```bash
docker ps
```

#### Xem log
```bash
docker logs travelshare-backend -f
docker logs travelshare-frontend -f
```

#### Dừng tất cả dịch vụ
```bash
docker compose down
```

---

<a id="trien-khai-aws-cloud"></a>
## ☁️ Kiến trúc & Triển khai trên AWS Cloud

Toàn bộ phiên bản Production của **TravelShare** được triển khai tại Region **`ap-southeast-1` (Singapore)** kết hợp tầng Edge toàn cầu (**Amazon CloudFront**, **AWS Certificate Manager `us-east-1`** và **ClouDNS**), sử dụng mô hình **Hybrid IaC** (`aws/cloudformation/travelshare-phase1-base-infra.yml` + AWS CLI/Console).

### 1. Kiến trúc & 9 Luồng dữ liệu chính (End-to-End)

* **Tầng mạng & Bảo mật (VPC `10.0.0.0/16` – 2 AZs):**
  * **Public Subnets:** `10.0.1.0/24` (AZ-a), `10.0.2.0/24` (AZ-b) chứa **Application Load Balancer (ALB)** bắc ngang 2 AZ và **Single NAT Gateway** tại AZ-a (tối ưu chi phí).
  * **Private Subnets:** `10.0.11.0/24` (AZ-a), `10.0.12.0/24` (AZ-b) chứa **ECS Fargate Tasks** (`BackendSecurityGroup` chỉ mở cổng `5000` từ `ALBSecurityGroup`).
  * **S3 Gateway Endpoint** gắn trực tiếp vào Route Table trên biên VPC giúp toàn bộ lưu lượng ECS ↔ S3 (`MediaBucket` & `RAGKnowledgeBucket`) đi nội bộ AWS hoàn toàn miễn phí (`$0` NAT data).
* **Luồng 1, 2, 3 – Truy cập Web SPA & API:** Người dùng truy cập `https://www.travelshare-vn.cloud-ip.cc` → **CloudFront** (chấm dứt HTTPS TLS 1.2) định tuyến `/*` tới **S3 Frontend Bucket** (qua OAC), `/uploads/*` & `/processed/*` tới **S3 Media Bucket** (qua OAC), và `/api/*` tới **ALB → ECS Fargate**.
* **Luồng 4, 5, 6 – Pipeline Xử lý Ảnh & Kiểm duyệt Hướng sự kiện:** Trình duyệt xin **S3 Presigned PUT URL** (`POST /api/upload/presign`, hết hạn 5 phút) tải thẳng lên `s3://<MediaBucket>/uploads/` → S3 Event kích hoạt **Lambda `travelshare-image-processor-production`** (dùng Sharp tạo 3 ảnh WebP `150w/600w/1200w`, gọi **Amazon Rekognition** kiểm duyệt nội dung & nhận diện nhãn). Đồng thời ECS Backend gọi **Rekognition + Amazon Translate** để tự động gắn Tag tiếng Việt & Danh mục cho bài viết.
* **Luồng 7 – AI bản địa AWS, S3 Direct RAG, Location & Secrets:**
  * Khởi động container kéo image từ **ECR**, nạp `MONGODB_URI`, `JWT_SECRET`, `VNPAY_HASH_SECRET` từ **AWS Secrets Manager** và kết nối **MongoDB Atlas M0** qua NAT Gateway (TLS `:27017`).
  * **Direct S3 RAG:** ECS đọc trực tiếp 12 bộ cẩm nang du lịch Việt Nam (`s3://<RAGKnowledgeBucket>/travel-guides/*.md`) qua S3 Gateway Endpoint và cache 10 phút trong RAM.
  * **Visual Trip Planner:** Kết hợp **Amazon Rekognition** (`DetectLabels` + `DetectText`, chấm điểm có trọng số cho 12 điểm đến Việt Nam) + S3 RAG + MongoDB Places + **Amazon Location Service Routes v2** (`CalculateRoutes` / `CalculateRouteMatrix`). *(Thay thế hoàn toàn Amazon Bedrock để loại bỏ lỗi giới hạn quota 429 và tối ưu chi phí).*
  * **Review Insights:** Dịch bình luận `vi → en` bằng **Amazon Translate**, phân tích cảm xúc & từ khóa bằng **Amazon Comprehend** (`DetectSentiment` + `DetectKeyPhrases`), hiệu chỉnh ngữ cảnh du lịch tiếng Việt rồi dịch ngược sang tiếng Việt.
* **Luồng 8 – Thanh toán VNPay Bất đồng bộ & Email SES:** VNPay IPN gọi **API Gateway HTTP API** (`POST /payment/vnpay-ipn`) hoặc ECS xác thực `/payment/vnpay-return` → đẩy tin nhắn vào **Amazon SQS FIFO** (`MessageDeduplicationId = txnRef`) → **Lambda `travelshare-payment-worker-production`** xác thực HMAC-SHA512 (chủ động loại bỏ IPN giả/sai chữ ký mà không làm nhiễm DLQ), cộng `+5` lượt AI vào MongoDB Atlas và gửi hóa đơn điện tử qua **Amazon SES** (song song với luồng ECS gửi OTP 6 số qua SES).
* **Luồng 9 – Giám sát & Cảnh báo (Observability):** Lỗi xử lý quá 3 lần (`maxReceiveCount = 3`) rơi vào **SQS Dead-Letter Queue (DLQ)**. Toàn bộ logs/metrics đổ về **Amazon CloudWatch** cùng 3 Alarm (`vnpay-dlq-not-empty`, `moderation-flagged-high`, `bedrock-high-latency`) kích hoạt **Amazon SNS** gửi email cảnh báo tới quản trị viên.

### 2. Quy trình triển khai nhanh lên AWS

> Xem hướng dẫn chi tiết từng bước kèm ảnh chụp thực tế tại [AWS FCAJ Workshop Report](https://thauu-01.github.io/FCAJ_Workshop_Report/vi/5-workshop/).

1. **Tên miền & SSL (ACM `us-east-1`):** Tạo vùng DNS (ClouDNS Free Zone hoặc Route 53) và cấp chứng chỉ SSL tại **`us-east-1`** cho tên miền `www.travelshare-vn.cloud-ip.cc`.
2. **Dựng hạ tầng lõi (CloudFormation – `ap-southeast-1`):** Triển khai template [`aws/cloudformation/travelshare-phase1-base-infra.yml`](aws/cloudformation/travelshare-phase1-base-infra.yml) để khởi tạo VPC 2 AZs, NAT Gateway, S3 Gateway Endpoint, ALB, ECS Cluster, ECR, 3 S3 Buckets, CloudFront, API Gateway, SQS FIFO + DLQ, 2 Lambda, Secrets Manager, CloudWatch Alarms và SNS Topic.
3. **Cấu hình Secrets, SNS & SES:**
   * Cập nhật giá trị thực cho secret `travelshare/production/credentials` trong **AWS Secrets Manager**.
   * Xác nhận email đăng ký nhận cảnh báo từ **Amazon SNS**.
   * Xác minh Domain Identity trên **Amazon SES** (3 bản ghi CNAME Easy DKIM + SPF + DMARC) và yêu cầu Production Access.
4. **Nạp dữ liệu RAG & Đóng gói 2 Lambda:**
   * Upload 12 file cẩm nang từ thư mục `aws/rag-data/` lên `s3://<RAGKnowledgeBucket>/travel-guides/`.
   * Đóng gói `aws/lambdas/image-processor` (build `sharp` trong Docker Linux x86_64) và `aws/lambdas/payment-worker`, sau đó cập nhật mã nguồn lên 2 hàm AWS Lambda.
5. **Deploy Backend (ECR + ECS Fargate) & Frontend (S3 + CloudFront):**
   * Build Docker image từ `backend/Dockerfile`, push lên **Amazon ECR** và cập nhật ECS Service (`DesiredCount = 1`).
   * Build `frontend` (`npm run build`), `aws s3 sync dist/ s3://<FrontendBucket> --delete` và chạy **CloudFront Invalidation** (`/*`).

### 3. Ước tính chi phí & Tạm dừng tiết kiệm chi phí

* **Ước tính chi phí chạy 24/24 (AWS Pricing Calculator – Singapore, chưa trừ Free Tier):** khoảng **`~$86.58 / tháng`** (`~$1,039 / năm`), trong đó **>85%** là chi phí hạ tầng mạng/compute cố định theo giờ (`Single NAT Gateway $43.66` + `ALB $18.98` + `ECS Fargate $11.25` = `$73.89`), còn toàn bộ 10+ dịch vụ Serverless & AI cộng lại chỉ khoảng **`~$12.69 / tháng`** (gần như `$0` trong hạn mức Free Tier).
* **Tạm dừng nhanh ECS ngoài giờ Demo:**
  ```powershell
  aws ecs update-service `
    --cluster travelshare-cluster-production `
    --service travelshare-backend-service-production `
    --desired-count 0 `
    --region ap-southeast-1
  ```
  *(Lưu ý: Đặt `DesiredCount = 0` dừng ngay chi phí ECS Fargate, tuy nhiên NAT Gateway và ALB vẫn tính phí theo giờ cho đến khi xóa CloudFormation Stack sau khi nghiệm thu).*

### 4. Hạn chế hiện tại (Known Limitations) & Hướng phát triển

* **CloudFront → ALB hiện dùng `HTTP :80`:** TLS hiện chấm dứt tại CloudFront Edge vì ACM không cấp chứng chỉ cho tên miền mặc định `*.elb.amazonaws.com`. *Hướng nâng cấp Production:* gắn bản ghi phụ `api-origin.<domain>` + ACM tại `ap-southeast-1` cho ALB Listener `:443` (End-to-End TLS), giới hạn Inbound bằng CloudFront Managed Prefix List, header bí mật `X-Origin-Verify` và bật **AWS WAF**.
* **Kết nối MongoDB Atlas M0 qua NAT Gateway:** Do gói M0 miễn phí chưa hỗ trợ AWS PrivateLink, ECS và Lambda kết nối Atlas qua Internet với mã hóa **TLS `:27017`**. Khi nâng cấp lên Atlas M10+, có thể chuyển sang AWS PrivateLink để cô lập hoàn toàn lưu lượng CSDL.

---

<a id="cach-su-dung"></a>
## 🚀 Cách sử dụng & Kiểm thử

### 1. Truy cập ứng dụng

| Môi trường | URL |
| :--- | :--- |
| **AWS Cloud Production (Live)** | [https://www.travelshare-vn.cloud-ip.cc](https://www.travelshare-vn.cloud-ip.cc) |
| **AWS FCAJ Workshop Report** | [https://thauu-01.github.io/FCAJ_Workshop_Report/](https://thauu-01.github.io/FCAJ_Workshop_Report/) |
| **Development – Frontend** | `http://localhost:5173` |
| **Development – Backend API** | `http://localhost:5000` |
| **Docker Production** | `http://localhost` (port 80) |

### 2. Tài khoản kiểm thử mẫu (Demo Accounts)

| Vai trò | Email | Mật khẩu | Ghi chú |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@travelshare.com` | *(liên hệ tác giả)* | Quản trị toàn hệ thống |
| **User** | Đăng ký trực tiếp trên giao diện | | Xác thực OTP 6 số qua Amazon SES / Gmail SMTP |

### 3. Kiểm thử thanh toán VNPay Sandbox

Sử dụng thông tin thẻ test chính thức của **VNPay Sandbox** khi mua gói lượt AI:

| Thông tin | Giá trị |
| :--- | :--- |
| **Ngân hàng** | `NCB` |
| **Số thẻ** | `9704198526191432198` |
| **Tên chủ thẻ** | `NGUYEN VAN A` |
| **Ngày phát hành** | `07/15` |
| **Mật khẩu OTP** | `123456` |

### 4. Kiểm thử nhanh các Module AWS

* **Media Pipeline & Auto-Tag (S3 + Lambda Sharp + Rekognition + Translate):** Đăng bài viết kèm ảnh `.jpg`/`.png` (hoặc `.webp`) → kiểm tra ảnh được chuyển sang WebP nhiều kích thước trên CloudFront và tự động gắn tag tiếng Việt + danh mục.
* **Visual Trip Planner & S3 Direct RAG (Rekognition + S3 + Location):** Vào trang **Lịch trình AI**, tải ảnh địa danh Việt Nam (ví dụ: Cầu Rồng Đà Nẵng, Đà Lạt, Phú Quốc, Sa Pa...) để hệ thống nhận diện địa điểm, tra cứu cẩm nang từ S3 RAG và sinh lịch trình thực tế.
* **Review Insights (Comprehend + Translate):** Mở chi tiết một bài viết có bình luận → bấm **Phân tích Đánh giá bằng AI** để xem điểm hài lòng, ưu điểm, điểm cần lưu ý và chuyển đổi song ngữ Việt/Anh.
* **Route Optimization (Location Routes v2):** Vào trang **Khám phá (Bản đồ)** → chọn nhiều điểm đến → bấm **Tối ưu lộ trình** để xem tuyến đường bám đường phố thật.
* **Unit Tests (Backend):** Chạy `cd backend && npm test` (100/100 test cases trên 20 test suites bao gồm mock/contract tests cho các dịch vụ AWS).

---

<a id="lien-he"></a>
## 📧 Liên hệ


* **Tác giả:** Nguyễn Trung Hậu
* **Email:** popola957th@gmail.com

