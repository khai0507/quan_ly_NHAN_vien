# attendance-be

Backend Node.js + TypeScript cho demo Attendance Management System Level 2.

## Chạy nhanh
```powershell
copy .env.example .env
npm.cmd install
npm.cmd run init:sqlserver
npm.cmd run build
npm.cmd run serve
```

## Biến môi trường chính
Xem `.env.example`:
- `DB_DRIVER=sqlserver`
- `DB_FALLBACK_TO_FILE=true`
- `DEMO_DB_FILE=./data/demo-fallback.json`
- `SQLSERVER_HOST`
- `SQLSERVER_PORT`
- `SQLSERVER_DATABASE`
- `SQLSERVER_USER`
- `SQLSERVER_PASSWORD`
- `SQLSERVER_USE_INTEGRATED_SECURITY`
- `SQLSERVER_AUTO_INIT`
- `SQLSERVER_ENCRYPT`
- `SQLSERVER_TRUST_SERVER_CERTIFICATE`
- `VNEID_CLIENT_ID`
- `VNEID_CLIENT_SECRET`
- `VNEID_REDIRECT_URI`
- `VNEID_AUTHORIZE_URL`
- `VNEID_TOKEN_URL`
- `VNEID_USERINFO_URL`
- `VNEID_LOGOUT_URL`
- `VNEID_CONFIG_JSON` (nếu cần nhiều cấu hình theo `serviceCode::environment`)
+
+## VNeID flow đã hỗ trợ
+- `POST /api/auth/vneid/url-redirect`
+- `GET /api/auth/:ma/duong-dan-dieu-huong`
+- `GET /api/auth/vneid/demo-callback`
+- `POST /api/auth/vneid/login`
+- `POST /api/auth/vneid/dang-nhap`
+- `GET /api/auth/vneid/url-dang-xuat`
+
+Nếu chưa cấu hình VNeID thật, backend tự trả về flow mock để frontend demo callback và tự đăng nhập nội bộ.

## Script
- `npm.cmd run build`
- `npm.cmd run serve`
- `npm.cmd run dev`
- `npm.cmd run init:sqlserver`

## SQL Server assets
- `db/sqlserver/schema.sql`
- `db/sqlserver/seed.sql`
- `scripts/init-sqlserver.ps1`
- `scripts/sqlserver-driver.ps1`
