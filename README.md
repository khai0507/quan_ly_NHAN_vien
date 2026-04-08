# Attendance Management System - Level 2

Demo chấm công Level 2 với:
- `attendance-be`: Node.js + TypeScript + Express
- `attendance-fe`: Angular standalone app
- Persistence ưu tiên **SQL Server thật**, có fallback file demo nếu bật

## Tính năng chính
- Đăng nhập theo role: `ADMIN`, `HR`, `MANAGER`, `EMPLOYEE`
- Quản lý tài khoản tốt hơn: tạo/sửa account, gán role, liên kết employee, kích hoạt/vô hiệu hóa account
- Danh mục: phòng ban cha-con, nhân viên, ca làm việc, lịch làm việc
- Trang hồ sơ cá nhân + xem lịch làm việc cá nhân rõ hơn
- Chấm công check-in / check-out
- Đơn từ đúng flow hơn: `DRAFT -> SUBMITTED -> APPROVED/REJECTED`, có sửa/xóa/gửi đơn
- Thông báo nội bộ mock theo phạm vi global / department / employee
- Thiết bị chấm công / face device mock cơ bản + camera event tự sync last seen
- Báo cáo tháng tốt hơn: tổng hợp theo nhân viên, theo phòng ban, giờ công, OT/phép đã duyệt, chi tiết từng ngày, export CSV
- Quên mật khẩu / OTP qua email: request OTP -> gửi email -> verify OTP -> reset password
- Audit log có metadata chi tiết + UI xem metadata
- Mock camera/AI chấm công: check-in/check-out/reject flow rõ ràng, xem face events
- Reset seed và script init SQL Server

## Tài khoản demo mặc định
Mật khẩu mặc định ban đầu: `123456`
- `admin` — ADMIN
- `hr` — HR
- `manager` — MANAGER
- `employee` — EMPLOYEE
- `employee2` — EMPLOYEE

> Lưu ý: nếu dùng flow quên mật khẩu và đổi password, tài khoản tương ứng sẽ dùng mật khẩu mới cho tới khi reset seed.

---

## 1) Cấu hình SQL Server
Copy file mẫu:

```powershell
cd attendance-be
copy .env.example .env
```

Điền các biến quan trọng trong `.env`:

```env
DB_DRIVER=sqlserver
DB_FALLBACK_TO_FILE=false
DEMO_DB_FILE=./data/demo-fallback.json

SQLSERVER_HOST=.
SQLSERVER_PORT=0
SQLSERVER_DATABASE=attendance_management
SQLSERVER_USER=sa
SQLSERVER_PASSWORD=YourStrong!Passw0rd
SQLSERVER_USE_INTEGRATED_SECURITY=true
SQLSERVER_AUTO_INIT=true
SQLSERVER_ENCRYPT=false
SQLSERVER_TRUST_SERVER_CERTIFICATE=true
SQLSERVER_CONNECT_TIMEOUT_MS=15000
```

### Cấu hình thực tế trên máy này
- SQL Server đang chạy dưới **default instance**: `MSSQLSERVER`
- Với app này, cấu hình ổn định là:
  - `SQLSERVER_HOST=.`
  - `SQLSERVER_PORT=0`
  - `SQLSERVER_USE_INTEGRATED_SECURITY=true`
- Trên máy này, dùng `.` ổn định hơn `localhost` cho PowerShell SQL driver của dự án.

### Cấu hình email gửi OTP thật
Thêm vào `.env` backend:

```env
MAIL_ENABLED=true
MAIL_APP_NAME=Attendance Management System
MAIL_FROM=your-email@gmail.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
```

Gợi ý:
- Với Gmail, nên dùng **App Password** thay vì mật khẩu tài khoản chính.
- Nếu chưa cấu hình SMTP, hệ thống vẫn fallback sang hiển thị OTP trên UI để test.

### Script SQL Server có sẵn
- Schema: `attendance-be/db/sqlserver/schema.sql`
- Seed: `attendance-be/db/sqlserver/seed.sql`
- Init DB: `attendance-be/scripts/init-sqlserver.ps1`

Nếu muốn init thủ công:

```powershell
cd attendance-be
npm.cmd run init:sqlserver
```

---

## 2) Chạy backend

```powershell
cd attendance-be
npm.cmd install
npm.cmd run build
npm.cmd run serve
```

Backend mặc định: `http://localhost:3000`

### API chính
- `POST /api/auth/login`
- `POST /api/auth/forgot-password`
- `POST /api/auth/verify-reset-otp`
- `POST /api/auth/reset-password`
- `GET /api/dashboard`
- `GET /api/profile`
- CRUD: `/api/departments`, `/api/employees`, `/api/shifts`, `/api/schedules`, `/api/requests`
- Account admin: `GET/POST /api/accounts`, `PUT /api/accounts/:id`, `PATCH /api/accounts/:id/status`
- Request flow: `POST /api/requests`, `PUT /api/requests/:id`, `POST /api/requests/:id/submit`, `DELETE /api/requests/:id`, `PATCH /api/requests/:id/status`
- Notifications mock: `GET/POST /api/notifications`, `PATCH /api/notifications/:id/read`
- Attendance devices mock: `GET/POST /api/attendance-devices`, `PUT /api/attendance-devices/:id`
- `GET /api/reports/monthly-attendance?month=YYYY-MM`
- `GET /api/reports/monthly-attendance?month=YYYY-MM&format=csv`
- `GET /api/audit-logs`
- `GET /api/face-events`
- `POST /api/attendance-events/mock-camera`
- `POST /api/reset-seed`

---

## 3) Chạy frontend

```powershell
cd attendance-fe
npm.cmd install
npm.cmd run build
npm.cmd start
```

Frontend mặc định: `http://localhost:4200`

---

## 4) Nếu SQL Server chưa sẵn sàng
Backend có thể fallback sang file JSON demo nếu:
- `DB_FALLBACK_TO_FILE=true`
- SQL Server không kết nối được

File fallback mặc định:
- `attendance-be/data/demo-fallback.json`

Điều này hữu ích để demo UI nhanh, nhưng mục tiêu chính vẫn là SQL Server thật.

---

## 5) Smoke test
Đã ưu tiên kiểm tra:

```powershell
cd attendance-be
npm.cmd run build

cd ..\attendance-fe
npm.cmd run build
```

Nếu cần chạy demo hoàn chỉnh:
1. Khởi động SQL Server
2. `npm.cmd run init:sqlserver` trong `attendance-be`
3. Chạy backend
4. Chạy frontend
5. Đăng nhập `admin / 123456`

---

## 6) Ghi chú triển khai
- Persistence backend đọc/ghi qua lớp store, ưu tiên SQL Server
- Script PowerShell `sqlserver-driver.ps1` hỗ trợ:
  - tạo DB
  - chạy schema/seed
  - load state từ SQL Server
  - sync full state từ app xuống SQL Server
- Audit log lưu metadata JSON để UI xem rõ hơn
- Mock camera tạo `face_events` và cập nhật attendance tương ứng
