export type Role = 'ADMIN' | 'HR' | 'MANAGER' | 'EMPLOYEE';
export type RequestType = 'LEAVE' | 'OT' | 'EXPLANATION';
export type RequestStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type DepartmentStatus = 'ACTIVE' | 'INACTIVE';
export type EmployeeStatus = 'ACTIVE' | 'INACTIVE';
export type AccountStatus = 'ACTIVE' | 'INACTIVE';
export type AttendanceStatus = 'ON_TIME' | 'LATE' | 'INCOMPLETE';
export type AttendanceSource = 'MANUAL' | 'SELF_SERVICE' | 'CAMERA_AI' | 'QR_CODE';
export type FaceEventType = 'CHECK_IN' | 'CHECK_OUT' | 'REJECTED';
export type QrAttendanceSessionStatus = 'ACTIVE' | 'EXPIRED' | 'CLOSED';
export type QrAttendanceSessionMode = 'CHECK_IN' | 'CHECK_OUT';
export type FaceRecognitionStatus = 'MATCHED' | 'NO_MATCH' | 'LOW_CONFIDENCE' | 'DUPLICATE_SCAN';

export type CurrentUser = {
  userId: number;
  username: string;
  role: Role;
  fullName: string;
  employeeId?: number;
};

export type Department = {
  id: number;
  code: string;
  name: string;
  parentDepartmentId: number | null;
  status: DepartmentStatus;
};

export type EmployeeGender = 'MALE' | 'FEMALE' | 'OTHER';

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

export type UserAccount = {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  employeeId?: number;
};

export type MailDeliveryResult = {
  enabled: boolean;
  previewOnly: boolean;
  deliveryMode: 'smtp' | 'disabled';
  sent: boolean;
  failureReason?: 'disabled' | 'not_configured' | 'send_failed';
  errorMessage?: string;
};

export type AccountMutationResponse = UserAccount & {
  mailResult?: MailDeliveryResult;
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
  shiftCode?: string | null;
  shiftName?: string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  assignedEmployeeCount?: number;
};

export type DailyAttendanceOverviewItem = {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  shiftName: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  checkIn: string | null;
  checkOut: string | null;
  attendanceStatus: AttendanceStatus | null;
  attendanceState: 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'CHECKED_OUT';
  checkedIn: boolean;
  checkedOut: boolean;
  source: AttendanceSource | null;
};

export type DailyAttendanceOverviewResponse = {
  workDate: string;
  summary: {
    totalEmployees: number;
    checkedIn: number;
    notCheckedIn: number;
    checkedOut: number;
    notCheckedOut: number;
    late: number;
    incomplete: number;
  };
  items: DailyAttendanceOverviewItem[];
};

export type ProfileResponse = {
  user: CurrentUser;
  employee: Employee | null;
  department: Department | null;
  account: UserAccount | null;
  schedules: Schedule[];
  requests: LeaveRequest[];
};

export type DashboardResponse = {
  counts: Record<string, number>;
  myEmployee: Employee | null;
  recentRequests: LeaveRequest[];
  recentLogs: AuditLog[];
  recentFaceEvents: FaceEvent[];
  recentNotifications: Notification[];
  storeStatus?: {
    activeDriver: 'sqlserver' | 'file';
    fallbackReason: string | null;
    sqlServerConfigured: boolean;
    sqlServerAvailable: boolean;
    filePath: string | null;
  };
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

export type MonthlyAttendanceResponse = {
  month: string;
  generatedAt: string;
  employeeSummary: MonthlyTimesheetRow[];
  departmentSummary: MonthlyDepartmentSummaryRow[];
  details: MonthlyAttendanceDetailRow[];
};

export type DemoAccount = {
  username: string;
  role: Role;
  password: string;
  status?: AccountStatus;
};

export type AuthSessionInfo = {
  id: number;
  userId: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  user: CurrentUser;
  refreshSession: AuthSessionInfo;
  demoAccounts: DemoAccount[];
};

export type RefreshTokenResponse = {
  accessToken: string;
  refreshToken: string;
  user: CurrentUser;
  refreshSession: AuthSessionInfo;
};

export type LogoutResponse = {
  success: boolean;
  allDevices: boolean;
  revokedSessionCount: number;
};
