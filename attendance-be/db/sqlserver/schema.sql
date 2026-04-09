IF OBJECT_ID(N'dbo.departments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.departments (
    id INT NOT NULL PRIMARY KEY,
    code NVARCHAR(50) NOT NULL UNIQUE,
    name NVARCHAR(200) NOT NULL,
    status NVARCHAR(20) NOT NULL CONSTRAINT DF_departments_status DEFAULT N'ACTIVE',
    parent_department_id INT NULL,
    CONSTRAINT FK_departments_parent FOREIGN KEY (parent_department_id) REFERENCES dbo.departments(id)
  );
END
GO

IF COL_LENGTH('dbo.departments', 'status') IS NULL
BEGIN
  ALTER TABLE dbo.departments ADD status NVARCHAR(20) NOT NULL CONSTRAINT DF_departments_status_migrated DEFAULT N'ACTIVE';
END
GO

IF OBJECT_ID(N'dbo.shifts', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.shifts (
    id INT NOT NULL PRIMARY KEY,
    code NVARCHAR(50) NOT NULL UNIQUE,
    name NVARCHAR(200) NOT NULL,
    start_time NVARCHAR(5) NOT NULL,
    end_time NVARCHAR(5) NOT NULL,
    late_grace_minutes INT NOT NULL
  );
END
GO

IF OBJECT_ID(N'dbo.employees', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.employees (
    id INT NOT NULL PRIMARY KEY,
    code NVARCHAR(50) NOT NULL UNIQUE,
    full_name NVARCHAR(200) NOT NULL,
    email NVARCHAR(320) NOT NULL UNIQUE,
    phone NVARCHAR(50) NOT NULL,
    department_id INT NOT NULL,
    position NVARCHAR(200) NOT NULL,
    manager_id INT NULL,
    status NVARCHAR(20) NOT NULL,
    CONSTRAINT FK_employees_departments FOREIGN KEY (department_id) REFERENCES dbo.departments(id),
    CONSTRAINT FK_employees_manager FOREIGN KEY (manager_id) REFERENCES dbo.employees(id)
  );
END
GO

IF OBJECT_ID(N'dbo.users', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.users (
    id INT NOT NULL PRIMARY KEY,
    username NVARCHAR(100) NOT NULL UNIQUE,
    password NVARCHAR(255) NOT NULL,
    full_name NVARCHAR(200) NOT NULL,
    role NVARCHAR(20) NOT NULL,
    status NVARCHAR(20) NOT NULL CONSTRAINT DF_users_status DEFAULT N'ACTIVE',
    employee_id INT NULL,
    failed_login_attempts INT NOT NULL CONSTRAINT DF_users_failed_login_attempts DEFAULT 0,
    lockout_until NVARCHAR(40) NULL,
    login_window_started_at NVARCHAR(40) NULL,
    login_attempt_count INT NOT NULL CONSTRAINT DF_users_login_attempt_count DEFAULT 0,
    CONSTRAINT FK_users_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id)
  );
END
GO

IF COL_LENGTH('dbo.users', 'status') IS NULL
BEGIN
  ALTER TABLE dbo.users ADD status NVARCHAR(20) NOT NULL CONSTRAINT DF_users_status_migrated DEFAULT N'ACTIVE';
END
GO

IF COL_LENGTH('dbo.users', 'failed_login_attempts') IS NULL
BEGIN
  ALTER TABLE dbo.users ADD failed_login_attempts INT NOT NULL CONSTRAINT DF_users_failed_login_attempts_migrated DEFAULT 0;
END
GO

IF COL_LENGTH('dbo.users', 'lockout_until') IS NULL
BEGIN
  ALTER TABLE dbo.users ADD lockout_until NVARCHAR(40) NULL;
END
GO

IF COL_LENGTH('dbo.users', 'login_window_started_at') IS NULL
BEGIN
  ALTER TABLE dbo.users ADD login_window_started_at NVARCHAR(40) NULL;
END
GO

IF COL_LENGTH('dbo.users', 'login_attempt_count') IS NULL
BEGIN
  ALTER TABLE dbo.users ADD login_attempt_count INT NOT NULL CONSTRAINT DF_users_login_attempt_count_migrated DEFAULT 0;
END
GO

IF OBJECT_ID(N'dbo.schedules', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.schedules (
    id INT NOT NULL PRIMARY KEY,
    employee_id INT NOT NULL,
    shift_id INT NOT NULL,
    work_date NVARCHAR(10) NOT NULL,
    note NVARCHAR(400) NOT NULL,
    CONSTRAINT UQ_schedules_employee_date UNIQUE (employee_id, work_date),
    CONSTRAINT FK_schedules_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
    CONSTRAINT FK_schedules_shift FOREIGN KEY (shift_id) REFERENCES dbo.shifts(id)
  );
END
GO

IF OBJECT_ID(N'dbo.attendances', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.attendances (
    id INT NOT NULL PRIMARY KEY,
    employee_id INT NOT NULL,
    work_date NVARCHAR(10) NOT NULL,
    check_in NVARCHAR(5) NULL,
    check_out NVARCHAR(5) NULL,
    status NVARCHAR(20) NOT NULL,
    source NVARCHAR(20) NOT NULL,
    CONSTRAINT UQ_attendances_employee_date UNIQUE (employee_id, work_date),
    CONSTRAINT FK_attendances_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id)
  );
END
GO

IF OBJECT_ID(N'dbo.requests', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.requests (
    id INT NOT NULL PRIMARY KEY,
    employee_id INT NOT NULL,
    type NVARCHAR(50) NOT NULL,
    title NVARCHAR(200) NOT NULL,
    reason NVARCHAR(1000) NOT NULL,
    from_date NVARCHAR(10) NOT NULL,
    to_date NVARCHAR(10) NOT NULL,
    status NVARCHAR(20) NOT NULL,
    created_by NVARCHAR(100) NOT NULL,
    reviewer NVARCHAR(100) NULL,
    CONSTRAINT FK_requests_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id)
  );
END
GO

IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.audit_logs (
    id INT NOT NULL PRIMARY KEY,
    action NVARCHAR(100) NOT NULL,
    entity NVARCHAR(100) NOT NULL,
    entity_id INT NULL,
    actor NVARCHAR(100) NOT NULL,
    actor_role NVARCHAR(20) NOT NULL,
    created_at NVARCHAR(40) NOT NULL,
    summary NVARCHAR(400) NOT NULL,
    metadata NVARCHAR(MAX) NOT NULL
  );
END
GO

IF OBJECT_ID(N'dbo.face_events', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.face_events (
    id INT NOT NULL PRIMARY KEY,
    employee_id INT NOT NULL,
    attendance_id INT NULL,
    device_code NVARCHAR(100) NOT NULL,
    device_location NVARCHAR(200) NOT NULL,
    captured_at NVARCHAR(40) NOT NULL,
    event_type NVARCHAR(20) NOT NULL,
    recognition_status NVARCHAR(30) NOT NULL,
    confidence DECIMAL(6, 4) NOT NULL,
    matched_label NVARCHAR(200) NOT NULL,
    processing_ms INT NOT NULL,
    note NVARCHAR(400) NOT NULL,
    CONSTRAINT FK_face_events_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
    CONSTRAINT FK_face_events_attendance FOREIGN KEY (attendance_id) REFERENCES dbo.attendances(id)
  );
END
GO

IF OBJECT_ID(N'dbo.password_reset_sessions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.password_reset_sessions (
    id INT NOT NULL PRIMARY KEY,
    user_id INT NOT NULL,
    username NVARCHAR(100) NOT NULL,
    delivery_target NVARCHAR(320) NOT NULL,
    otp_code NVARCHAR(20) NOT NULL,
    reset_token NVARCHAR(255) NULL,
    created_at NVARCHAR(40) NOT NULL,
    expires_at NVARCHAR(40) NOT NULL,
    verified_at NVARCHAR(40) NULL,
    completed_at NVARCHAR(40) NULL,
    attempts INT NOT NULL,
    status NVARCHAR(20) NOT NULL,
    CONSTRAINT FK_password_reset_sessions_user FOREIGN KEY (user_id) REFERENCES dbo.users(id)
  );
END
GO

IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.notifications (
    id INT NOT NULL PRIMARY KEY,
    title NVARCHAR(200) NOT NULL,
    message NVARCHAR(2000) NOT NULL,
    scope NVARCHAR(20) NOT NULL,
    department_id INT NULL,
    employee_id INT NULL,
    created_by NVARCHAR(100) NOT NULL,
    created_at NVARCHAR(40) NOT NULL,
    is_read_by_employee_ids NVARCHAR(MAX) NOT NULL,
    CONSTRAINT FK_notifications_department FOREIGN KEY (department_id) REFERENCES dbo.departments(id),
    CONSTRAINT FK_notifications_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id)
  );
END
GO

IF OBJECT_ID(N'dbo.attendance_devices', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.attendance_devices (
    id INT NOT NULL PRIMARY KEY,
    code NVARCHAR(100) NOT NULL UNIQUE,
    name NVARCHAR(200) NOT NULL,
    location NVARCHAR(200) NOT NULL,
    type NVARCHAR(20) NOT NULL,
    status NVARCHAR(20) NOT NULL,
    last_sync_at NVARCHAR(40) NULL,
    note NVARCHAR(400) NOT NULL
  );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_attendances_employee_date' AND object_id = OBJECT_ID(N'dbo.attendances'))
BEGIN
  CREATE INDEX IX_attendances_employee_date ON dbo.attendances(employee_id, work_date);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_requests_employee_status' AND object_id = OBJECT_ID(N'dbo.requests'))
BEGIN
  CREATE INDEX IX_requests_employee_status ON dbo.requests(employee_id, status);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_face_events_employee_captured' AND object_id = OBJECT_ID(N'dbo.face_events'))
BEGIN
  CREATE INDEX IX_face_events_employee_captured ON dbo.face_events(employee_id, captured_at DESC);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_audit_logs_created_at' AND object_id = OBJECT_ID(N'dbo.audit_logs'))
BEGIN
  CREATE INDEX IX_audit_logs_created_at ON dbo.audit_logs(created_at DESC);
END
GO
