export const roles = ['ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'] as const;
export type Role = (typeof roles)[number];

export const accountStatuses = ['ACTIVE', 'INACTIVE'] as const;
export type AccountStatus = (typeof accountStatuses)[number];

export const requestTypes = ['LEAVE', 'OT', 'EXPLANATION'] as const;
export type RequestType = (typeof requestTypes)[number];

export const requestStatuses = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export type RequestStatus = (typeof requestStatuses)[number];

export const departmentStatuses = ['ACTIVE', 'INACTIVE'] as const;
export type DepartmentStatus = (typeof departmentStatuses)[number];

export const employeeStatuses = ['ACTIVE', 'INACTIVE'] as const;
export type EmployeeStatus = (typeof employeeStatuses)[number];

export const attendanceStatuses = ['ON_TIME', 'LATE', 'INCOMPLETE'] as const;
export type AttendanceStatus = (typeof attendanceStatuses)[number];

export const attendanceSources = ['MANUAL', 'SELF_SERVICE', 'CAMERA_AI', 'QR_CODE'] as const;
export type AttendanceSource = (typeof attendanceSources)[number];

export const qrAttendanceSessionStatuses = ['ACTIVE', 'EXPIRED', 'CLOSED'] as const;
export type QrAttendanceSessionStatus = (typeof qrAttendanceSessionStatuses)[number];

export const qrAttendanceSessionModes = ['CHECK_IN', 'CHECK_OUT'] as const;
export type QrAttendanceSessionMode = (typeof qrAttendanceSessionModes)[number];

export const faceEventTypes = ['CHECK_IN', 'CHECK_OUT', 'REJECTED'] as const;
export type FaceEventType = (typeof faceEventTypes)[number];

export const faceRecognitionStatuses = ['MATCHED', 'NO_MATCH', 'LOW_CONFIDENCE', 'DUPLICATE_SCAN'] as const;
export type FaceRecognitionStatus = (typeof faceRecognitionStatuses)[number];

export const passwordResetStatuses = ['OTP_SENT', 'VERIFIED', 'COMPLETED', 'EXPIRED'] as const;
export type PasswordResetStatus = (typeof passwordResetStatuses)[number];

export type User = {
  id: number;
  username: string;
  password: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  employeeId?: number;
  failedLoginAttempts?: number;
  lockoutUntil?: string | null;
  loginWindowStartedAt?: string | null;
  loginAttemptCount?: number;
};

export type Department = {
  id: number;
  code: string;
  name: string;
  parentDepartmentId: number | null;
  status: DepartmentStatus;
};

export const employeeGenders = ['MALE', 'FEMALE', 'OTHER'] as const;
export type EmployeeGender = (typeof employeeGenders)[number];

export type Employee = {
  id: number;
  code: string;
  fullName: string;
  dob: string;
  hometown: string;
  gender: EmployeeGender;
  email: string;
  phone: string;
  departmentId: number;
  position: string;
  managerId: number | null;
  status: EmployeeStatus;
};

export type Shift = {
  id: number;
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  lateGraceMinutes: number;
};

export type Schedule = {
  id: number;
  employeeId: number;
  shiftId: number;
  workDate: string;
  note: string;
};

export type Attendance = {
  id: number;
  employeeId: number;
  workDate: string;
  checkIn: string | null;
  checkOut: string | null;
  status: AttendanceStatus;
  source: AttendanceSource;
};

export type LeaveRequest = {
  id: number;
  employeeId: number;
  type: RequestType;
  title: string;
  reason: string;
  fromDate: string;
  toDate: string;
  status: RequestStatus;
  createdBy: string;
  reviewer: string | null;
};

export type AuditLog = {
  id: number;
  action: string;
  entity: string;
  entityId: number | null;
  actor: string;
  actorRole: Role | 'SYSTEM';
  createdAt: string;
  summary: string;
  metadata: Record<string, unknown>;
};

export type FaceEvent = {
  id: number;
  employeeId: number;
  attendanceId: number | null;
  deviceCode: string;
  deviceLocation: string;
  capturedAt: string;
  eventType: FaceEventType;
  recognitionStatus: FaceRecognitionStatus;
  confidence: number;
  matchedLabel: string;
  processingMs: number;
  note: string;
};

export type PasswordResetSession = {
  id: number;
  userId: number;
  username: string;
  deliveryTarget: string;
  otpCode: string;
  resetToken: string | null;
  createdAt: string;
  expiresAt: string;
  verifiedAt: string | null;
  completedAt: string | null;
  attempts: number;
  status: PasswordResetStatus;
};

export type RefreshSession = {
  id: number;
  userId: number;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

export type Notification = {
  id: number;
  title: string;
  message: string;
  scope: 'GLOBAL' | 'DEPARTMENT' | 'EMPLOYEE';
  departmentId: number | null;
  employeeId: number | null;
  createdBy: string;
  createdAt: string;
  isReadByEmployeeIds: number[];
};

export type AttendanceDevice = {
  id: number;
  code: string;
  name: string;
  location: string;
  type: 'KIOSK' | 'CAMERA';
  status: 'ACTIVE' | 'INACTIVE';
  lastSyncAt: string | null;
  note: string;
};

export type QrAttendanceSession = {
  id: number;
  token: string;
  title: string;
  workDate: string;
  shiftId: number | null;
  mode: QrAttendanceSessionMode;
  status: QrAttendanceSessionStatus;
  expiresAt: string;
  createdAt: string;
  createdBy: string;
  note: string;
};

export type Database = {
  users: User[];
  departments: Department[];
  employees: Employee[];
  shifts: Shift[];
  schedules: Schedule[];
  attendances: Attendance[];
  requests: LeaveRequest[];
  auditLogs: AuditLog[];
  faceEvents: FaceEvent[];
  passwordResetSessions: PasswordResetSession[];
  refreshSessions: RefreshSession[];
  notifications: Notification[];
  attendanceDevices: AttendanceDevice[];
  qrAttendanceSessions: QrAttendanceSession[];
};

export type AuthUser = {
  userId: number;
  username: string;
  role: Role;
  fullName: string;
  employeeId?: number;
};

export type MonthlyTimesheetRow = {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  month: string;
  totalWorkDays: number;
  lateCount: number;
  missingCheckInCount: number;
  missingCheckOutCount: number;
  incompleteCount: number;
  totalWorkedMinutes: number;
  approvedOtRequests: number;
  approvedLeaveRequests: number;
};

export type MonthlyAttendanceDetailRow = {
  attendanceId: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentId: number;
  departmentName: string | null;
  workDate: string;
  shiftCode: string | null;
  shiftName: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  checkIn: string | null;
  checkOut: string | null;
  status: AttendanceStatus;
  source: AttendanceSource;
  workedMinutes: number;
  faceEventCount: number;
  latestFaceEventAt: string | null;
};

export type MonthlyDepartmentSummaryRow = {
  departmentId: number;
  departmentCode: string;
  departmentName: string;
  employeeCount: number;
  totalWorkDays: number;
  lateCount: number;
  incompleteCount: number;
  totalWorkedMinutes: number;
};

export type MonthlyAttendanceReport = {
  month: string;
  generatedAt: string;
  employeeSummary: MonthlyTimesheetRow[];
  departmentSummary: MonthlyDepartmentSummaryRow[];
  details: MonthlyAttendanceDetailRow[];
};

export type StoreDriver = 'sqlserver' | 'file';

export type StoreStatus = {
  activeDriver: StoreDriver;
  fallbackReason: string | null;
  sqlServerConfigured: boolean;
  sqlServerAvailable: boolean;
  filePath: string | null;
};

export interface AppStore {
  get(): Database;
  save(): Promise<void>;
  replace(nextState: Database): Promise<void>;
  reset(): Promise<Database>;
  getStatus(): StoreStatus;
}
