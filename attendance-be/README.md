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
