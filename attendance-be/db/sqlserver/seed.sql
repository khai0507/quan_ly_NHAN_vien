DELETE FROM dbo.password_reset_sessions;
DELETE FROM dbo.face_events;
DELETE FROM dbo.audit_logs;
DELETE FROM dbo.requests;
DELETE FROM dbo.attendances;
DELETE FROM dbo.schedules;
DELETE FROM dbo.notifications;
DELETE FROM dbo.attendance_devices;
DELETE FROM dbo.users;
DELETE FROM dbo.employees;
DELETE FROM dbo.shifts;
DELETE FROM dbo.departments;
GO

INSERT INTO dbo.departments (id, code, name, status, parent_department_id) VALUES
  (1, N'HR', N'Human Resources', N'ACTIVE', NULL),
  (2, N'IT', N'Information Technology', N'ACTIVE', NULL),
  (3, N'OPS', N'Operations', N'ACTIVE', NULL),
  (4, N'IT-FE', N'Frontend Team', N'ACTIVE', 2),
  (5, N'IT-BE', N'Backend Team', N'ACTIVE', 2);
GO

INSERT INTO dbo.employees (id, code, full_name, email, phone, department_id, position, manager_id, status) VALUES
  (1, N'EMP001', N'Human Resources', N'hr@company.local', N'0900000001', 1, N'HR Specialist', NULL, N'ACTIVE'),
  (2, N'EMP002', N'IT Manager', N'manager@company.local', N'0900000002', 2, N'Engineering Manager', NULL, N'ACTIVE'),
  (3, N'EMP003', N'Nguyen Van A', N'employee@company.local', N'0900000003', 4, N'Frontend Developer', 2, N'ACTIVE'),
  (4, N'EMP004', N'Tran Thi B', N'employee2@company.local', N'0900000004', 5, N'Backend Developer', 2, N'ACTIVE'),
  (5, N'EMP005', N'Le Van C', N'ops@company.local', N'0900000005', 3, N'Operations Executive', NULL, N'ACTIVE');
GO

INSERT INTO dbo.users (id, username, password, full_name, role, status, employee_id) VALUES
  (1, N'admin', N'123456', N'System Admin', N'ADMIN', N'ACTIVE', NULL),
  (2, N'hr', N'123456', N'Human Resources', N'HR', N'ACTIVE', 1),
  (3, N'manager', N'123456', N'IT Manager', N'MANAGER', N'ACTIVE', 2),
  (4, N'employee', N'123456', N'Nguyen Van A', N'EMPLOYEE', N'ACTIVE', 3),
  (5, N'employee2', N'123456', N'Tran Thi B', N'EMPLOYEE', N'ACTIVE', 4);
GO

INSERT INTO dbo.shifts (id, code, name, start_time, end_time, late_grace_minutes) VALUES
  (1, N'HC', N'Office Shift', N'08:00', N'17:00', 5),
  (2, N'MID', N'Mid Shift', N'09:00', N'18:00', 10),
  (3, N'OPS', N'Ops Shift', N'07:30', N'16:30', 5);
GO

INSERT INTO dbo.schedules (id, employee_id, shift_id, work_date, note) VALUES
  (1, 3, 1, N'2026-04-01', N'Sprint feature work'),
  (2, 3, 1, N'2026-04-02', N'Sprint feature work'),
  (3, 3, 1, N'2026-04-03', N'Client demo prep'),
  (4, 4, 2, N'2026-04-01', N'API hardening'),
  (5, 4, 2, N'2026-04-02', N'API hardening'),
  (6, 4, 2, N'2026-04-03', N'Release support'),
  (7, 5, 3, N'2026-04-01', N'Morning ops coverage'),
  (8, 5, 3, N'2026-04-02', N'Morning ops coverage');
GO

INSERT INTO dbo.attendances (id, employee_id, work_date, check_in, check_out, status, source) VALUES
  (1, 3, N'2026-04-01', N'08:01', N'17:10', N'ON_TIME', N'SELF_SERVICE'),
  (2, 3, N'2026-04-02', N'08:12', N'17:02', N'LATE', N'SELF_SERVICE'),
  (3, 3, N'2026-04-03', N'08:00', NULL, N'INCOMPLETE', N'CAMERA_AI'),
  (4, 4, N'2026-04-01', N'09:03', N'18:06', N'ON_TIME', N'MANUAL'),
  (5, 4, N'2026-04-02', N'09:15', N'18:04', N'LATE', N'CAMERA_AI'),
  (6, 4, N'2026-04-03', NULL, N'18:11', N'INCOMPLETE', N'CAMERA_AI'),
  (7, 5, N'2026-04-01', N'07:28', N'16:35', N'ON_TIME', N'SELF_SERVICE'),
  (8, 5, N'2026-04-02', N'07:41', N'16:40', N'LATE', N'MANUAL');
GO

INSERT INTO dbo.requests (id, employee_id, type, title, reason, from_date, to_date, status, created_by, reviewer) VALUES
  (1, 3, N'LEAVE', N'One day leave', N'Personal work', N'2026-04-08', N'2026-04-08', N'SUBMITTED', N'employee', NULL),
  (2, 4, N'OT', N'Release support', N'Need support for release night', N'2026-04-05', N'2026-04-05', N'APPROVED', N'employee2', N'manager'),
  (3, 3, N'EXPLANATION', N'Giải trình quên checkout', N'Quên thao tác checkout sau demo', N'2026-04-03', N'2026-04-03', N'DRAFT', N'employee', NULL);
GO

INSERT INTO dbo.audit_logs (id, action, entity, entity_id, actor, actor_role, created_at, summary, metadata) VALUES
  (1, N'SEED_DATA', N'SYSTEM', NULL, N'system', N'SYSTEM', N'2026-04-03T03:00:00.000Z', N'Seed data created for Level 2 demo', N'{"source":"seed","driver":"sqlserver"}');
GO

INSERT INTO dbo.face_events (id, employee_id, attendance_id, device_code, device_location, captured_at, event_type, recognition_status, confidence, matched_label, processing_ms, note) VALUES
  (1, 3, 3, N'CAM-IT-01', N'IT Floor', N'2026-04-03T01:00:00.000Z', N'CHECK_IN', N'MATCHED', 0.9800, N'Nguyen Van A', 340, N'Auto matched for morning check-in'),
  (2, 4, 5, N'CAM-IT-02', N'Backend Corner', N'2026-04-02T02:15:00.000Z', N'CHECK_IN', N'MATCHED', 0.9200, N'Tran Thi B', 410, N'Matched after second frame'),
  (3, 4, 6, N'CAM-IT-02', N'Backend Corner', N'2026-04-03T11:11:00.000Z', N'CHECK_OUT', N'MATCHED', 0.9500, N'Tran Thi B', 380, N'Late exit captured by camera');
GO

INSERT INTO dbo.notifications (id, title, message, scope, department_id, employee_id, created_by, created_at, is_read_by_employee_ids) VALUES
  (1, N'Chốt công tháng 4', N'HR sẽ chốt công vào ngày 30/04, vui lòng hoàn tất đơn và giải trình trước 17:00.', N'GLOBAL', NULL, NULL, N'hr', N'2026-04-03T08:00:00.000Z', N'[3]'),
  (2, N'Demo khách hàng', N'Team Frontend chuẩn bị demo vào 15:00 tại phòng họp tầng 6.', N'DEPARTMENT', 4, NULL, N'manager', N'2026-04-03T05:00:00.000Z', N'[]');
GO

INSERT INTO dbo.attendance_devices (id, code, name, location, type, status, last_sync_at, note) VALUES
  (1, N'CAM-IT-01', N'Camera IT Entrance', N'IT Floor', N'CAMERA', N'ACTIVE', N'2026-04-03T01:00:00.000Z', N'Mock face device for FE team'),
  (2, N'CAM-IT-02', N'Camera Backend Corner', N'Backend Corner', N'CAMERA', N'ACTIVE', N'2026-04-03T11:11:00.000Z', N'Mock face device for BE team'),
  (3, N'KIOSK-OPS-01', N'Ops Kiosk', N'Operations Gate', N'KIOSK', N'INACTIVE', NULL, N'Offline for maintenance');
GO
