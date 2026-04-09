import { canAccessEmployee, canManagerAssignDepartment, filterDepartments, getAccessibleEmployeeIds, getDepartmentById, getDepartmentDescendantIds, getEmployeeById } from './access';
import { assert } from './errors';
import {
  accountStatuses,
  attendanceSources,
  departmentStatuses,
  employeeStatuses,
  employeeGenders,
  requestStatuses,
  requestTypes,
  AppStore,
  Attendance,
  AuthUser,
  Database,
  Employee,
  LeaveRequest,
  MonthlyAttendanceDetailRow,
  MonthlyAttendanceReport,
  MonthlyDepartmentSummaryRow,
  MonthlyTimesheetRow,
  User
} from './types';
import {
  ensureDateRange,
  ensureEmail,
  ensurePositiveInteger,
  nullableNumber,
  optionalString,
  requiredDate,
  requiredEnum,
  requiredMonth,
  requiredString,
  requiredTime,
  requiredTimestamp
} from './validation';

type AuditActor = Pick<AuthUser, 'userId' | 'username' | 'role'> & { employeeId?: number };

type CameraInput = {
  employeeId: number;
  deviceCode: string;
  deviceLocation: string;
  timestamp: string;
  recognitionStatus: 'MATCHED' | 'NO_MATCH' | 'LOW_CONFIDENCE' | 'DUPLICATE_SCAN';
  confidence: number;
  matchedLabel: string;
  note: string;
  preferredAction: 'AUTO' | 'CHECK_IN' | 'CHECK_OUT';
};

function toPlainObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function findWorkedMinutes(checkIn: string | null, checkOut: string | null): number {
  if (!checkIn || !checkOut) {
    return 0;
  }
  const worked = timeToMinutes(checkOut) - timeToMinutes(checkIn);
  return worked > 0 ? worked : 0;
}

export function nextId(items: Array<{ id: number }>): number {
  return items.length > 0 ? Math.max(...items.map((item) => item.id)) + 1 : 1;
}

export function sortByIdDesc<T extends { id: number }>(items: T[]): T[] {
  return [...items].sort((left, right) => right.id - left.id);
}

export function monthFromDate(date: string): string {
  return date.slice(0, 7);
}

export function requireMonthQuery(value: unknown): string {
  return requiredMonth(value, 'month');
}

export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map((part) => Number(part));
  return hours * 60 + minutes;
}

export function isoDateFromTimestamp(timestamp: string): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function timeFromTimestamp(timestamp: string): string {
  return new Date(timestamp).toISOString().slice(11, 16);
}

export function summarizeEntityChange(beforeValue: unknown, afterValue: unknown): Record<string, unknown> {
  return { before: beforeValue, after: afterValue };
}

export function buildAttendanceStatus(db: Database, employeeId: number, workDate: string, checkIn: string | null, checkOut: string | null): Attendance['status'] {
  if (!checkIn || !checkOut) {
    return 'INCOMPLETE';
  }

  const schedule = db.schedules.find((item) => item.employeeId === employeeId && item.workDate === workDate);
  const shift = schedule ? db.shifts.find((item) => item.id === schedule.shiftId) : undefined;
  if (!shift) {
    return 'ON_TIME';
  }

  const lateThreshold = timeToMinutes(shift.startTime) + shift.lateGraceMinutes;
  return timeToMinutes(checkIn) > lateThreshold ? 'LATE' : 'ON_TIME';
}

export function sanitizeDepartmentInput(body: Record<string, unknown>) {
  return {
    code: requiredString(body.code, 'code').toUpperCase(),
    name: requiredString(body.name, 'name'),
    parentDepartmentId: nullableNumber(body.parentDepartmentId, 'parentDepartmentId'),
    status: body.status ? requiredEnum(body.status, 'status', departmentStatuses) : 'ACTIVE'
  };
}

export function sanitizeEmployeeInput(body: Record<string, unknown>) {
  return {
    code: requiredString(body.code, 'code').toUpperCase(),
    fullName: requiredString(body.fullName, 'fullName'),
    dob: requiredDate(body.dob, 'dob'),
    hometown: requiredString(body.hometown, 'hometown'),
    gender: requiredEnum(body.gender, 'gender', employeeGenders),
    email: ensureEmail(body.email, 'email'),
    phone: optionalString(body.phone),
    departmentId: ensurePositiveInteger(body.departmentId, 'departmentId'),
    position: requiredString(body.position, 'position'),
    managerId: nullableNumber(body.managerId, 'managerId'),
    status: body.status ? requiredEnum(body.status, 'status', employeeStatuses) : 'ACTIVE'
  };
}

export function sanitizeUserInput(body: Record<string, unknown>, options?: { requirePassword?: boolean }) {
  const requirePassword = options?.requirePassword ?? true;
  const rawPassword = body.password;
  const password = rawPassword === undefined || rawPassword === null || rawPassword === ''
    ? undefined
    : requiredString(rawPassword, 'password');

  if (requirePassword) {
    assert(password !== undefined, 400, 'password is required.');
  }

  return {
    username: requiredString(body.username, 'username').toLowerCase(),
    password,
    fullName: requiredString(body.fullName, 'fullName'),
    role: requiredEnum(body.role, 'role', ['ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'] as const),
    status: body.status ? requiredEnum(body.status, 'status', accountStatuses) : 'ACTIVE',
    employeeId: nullableNumber(body.employeeId, 'employeeId')
  };
}

export function sanitizeShiftInput(body: Record<string, unknown>) {
  return {
    code: requiredString(body.code, 'code').toUpperCase(),
    name: requiredString(body.name, 'name'),
    startTime: requiredTime(body.startTime, 'startTime'),
    endTime: requiredTime(body.endTime, 'endTime'),
    lateGraceMinutes: ensurePositiveInteger(body.lateGraceMinutes ?? 0, 'lateGraceMinutes')
  };
}

export function sanitizeScheduleInput(body: Record<string, unknown>) {
  return {
    employeeId: ensurePositiveInteger(body.employeeId, 'employeeId'),
    shiftId: ensurePositiveInteger(body.shiftId, 'shiftId'),
    workDate: requiredDate(body.workDate, 'workDate'),
    note: optionalString(body.note)
  };
}

export function sanitizeAttendanceInput(body: Record<string, unknown>) {
  const workDate = requiredDate(body.workDate, 'workDate');
  const checkIn = body.checkIn === null || body.checkIn === undefined || body.checkIn === '' ? null : requiredTime(body.checkIn, 'checkIn');
  const checkOut = body.checkOut === null || body.checkOut === undefined || body.checkOut === '' ? null : requiredTime(body.checkOut, 'checkOut');

  return {
    employeeId: ensurePositiveInteger(body.employeeId, 'employeeId'),
    workDate,
    checkIn,
    checkOut,
    source: body.source ? requiredEnum(body.source, 'source', attendanceSources) : 'MANUAL'
  };
}

export function sanitizeRequestInput(body: Record<string, unknown>) {
  const fromDate = requiredDate(body.fromDate, 'fromDate');
  const toDate = requiredDate(body.toDate, 'toDate');
  ensureDateRange(fromDate, toDate);

  return {
    employeeId: ensurePositiveInteger(body.employeeId, 'employeeId'),
    type: requiredEnum(body.type, 'type', requestTypes),
    title: requiredString(body.title, 'title'),
    reason: requiredString(body.reason, 'reason'),
    fromDate,
    toDate,
    status: body.status ? requiredEnum(body.status, 'status', requestStatuses) : 'DRAFT'
  };
}

export function sanitizeNotificationInput(body: Record<string, unknown>) {
  const scope = requiredEnum(body.scope, 'scope', ['GLOBAL', 'DEPARTMENT', 'EMPLOYEE'] as const);
  return {
    title: requiredString(body.title, 'title'),
    message: requiredString(body.message, 'message'),
    scope,
    departmentId: scope === 'DEPARTMENT' ? ensurePositiveInteger(body.departmentId, 'departmentId') : null,
    employeeId: scope === 'EMPLOYEE' ? ensurePositiveInteger(body.employeeId, 'employeeId') : null
  };
}

export function sanitizeAttendanceDeviceInput(body: Record<string, unknown>) {
  return {
    code: requiredString(body.code, 'code').toUpperCase(),
    name: requiredString(body.name, 'name'),
    location: requiredString(body.location, 'location'),
    type: requiredEnum(body.type, 'type', ['KIOSK', 'CAMERA'] as const),
    status: body.status ? requiredEnum(body.status, 'status', ['ACTIVE', 'INACTIVE'] as const) : 'ACTIVE',
    lastSyncAt: optionalString(body.lastSyncAt),
    note: optionalString(body.note)
  };
}

export function sanitizeCameraInput(body: Record<string, unknown>): CameraInput {
  const confidenceRaw = body.confidence === undefined || body.confidence === null || body.confidence === '' ? 0.97 : Number(body.confidence);
  assert(Number.isFinite(confidenceRaw) && confidenceRaw >= 0 && confidenceRaw <= 1, 400, 'confidence must be between 0 and 1.');

  return {
    employeeId: ensurePositiveInteger(body.employeeId, 'employeeId'),
    deviceCode: requiredString(body.deviceCode, 'deviceCode').toUpperCase(),
    deviceLocation: body.deviceLocation ? requiredString(body.deviceLocation, 'deviceLocation') : 'Main Entrance',
    timestamp: requiredTimestamp(body.timestamp, 'timestamp'),
    recognitionStatus: body.recognitionStatus ? requiredEnum(body.recognitionStatus, 'recognitionStatus', ['MATCHED', 'NO_MATCH', 'LOW_CONFIDENCE', 'DUPLICATE_SCAN'] as const) : 'MATCHED',
    confidence: confidenceRaw,
    matchedLabel: body.matchedLabel ? requiredString(body.matchedLabel, 'matchedLabel') : '',
    note: optionalString(body.note),
    preferredAction: body.preferredAction ? requiredEnum(body.preferredAction, 'preferredAction', ['AUTO', 'CHECK_IN', 'CHECK_OUT'] as const) : 'AUTO'
  };
}

export function appendAudit(db: Database, reqUser: AuditActor | null | undefined, entity: string, entityId: number | null, action: string, summary: string, metadata: Record<string, unknown> = {}): void {
  db.auditLogs.unshift({
    id: nextId(db.auditLogs),
    action,
    entity,
    entityId,
    actor: reqUser?.username ?? 'system',
    actorRole: reqUser?.role ?? 'SYSTEM',
    createdAt: new Date().toISOString(),
    summary,
    metadata: {
      ...metadata,
      actor: reqUser
        ? { userId: reqUser.userId, username: reqUser.username, role: reqUser.role, employeeId: reqUser.employeeId ?? null }
        : { username: 'system', role: 'SYSTEM' }
    }
  });
}

export async function appendAuditAndSave(store: AppStore, reqUser: AuditActor | null | undefined, entity: string, entityId: number | null, action: string, summary: string, metadata: Record<string, unknown> = {}): Promise<void> {
  appendAudit(store.get(), reqUser, entity, entityId, action, summary, metadata);
  await store.save();
}

export function extractAuditEmployeeIds(metadata: Record<string, unknown>): number[] {
  const ids = new Set<number>();
  const directEmployeeId = asNumber(metadata.employeeId);
  if (directEmployeeId !== null) ids.add(directEmployeeId);

  const after = toPlainObject(metadata.after);
  const before = toPlainObject(metadata.before);
  const nestedActor = toPlainObject(metadata.actor);
  const targetEmployee = toPlainObject(metadata.targetEmployee);

  for (const candidate of [asNumber(after.employeeId), asNumber(before.employeeId), asNumber(nestedActor.employeeId), asNumber(targetEmployee.id)]) {
    if (candidate !== null) ids.add(candidate);
  }

  return [...ids];
}

export function filterAuditLogsForUser(db: Database, user: AuthUser) {
  if (user.role === 'ADMIN' || user.role === 'HR') {
    return db.auditLogs;
  }

  const employeeIds = new Set(getAccessibleEmployeeIds(db, user));
  return db.auditLogs.filter((log) => log.actor === user.username || extractAuditEmployeeIds(log.metadata).some((employeeId) => employeeIds.has(employeeId)));
}

export function ensureEmployeeAccess(db: Database, user: AuthUser, employeeId: number): void {
  assert(canAccessEmployee(db, user, employeeId), 403, 'You cannot access data for this employee.');
}

export function ensureManagerCanHandleEmployee(db: Database, user: AuthUser, employee: Employee): void {
  if (user.role !== 'MANAGER') {
    return;
  }
  assert(canAccessEmployee(db, user, employee.id), 403, 'Manager can only manage own team.');
  assert(canManagerAssignDepartment(db, user, employee.departmentId), 403, 'Manager can only manage employees in their own department.');
}

export function validateDepartmentRelations(db: Database, departmentId: number, parentDepartmentId: number | null): void {
  if (parentDepartmentId === null) {
    return;
  }
  assert(db.departments.some((department) => department.id === parentDepartmentId && department.status === 'ACTIVE'), 400, 'parentDepartmentId does not exist or is inactive.');
  assert(parentDepartmentId !== departmentId, 400, 'Department cannot be its own parent.');
}

export function validateDepartmentUniqueness(db: Database, department: { code: string }, departmentId?: number): void {
  const duplicateCode = db.departments.find((item) => item.code === department.code && item.id !== departmentId);
  assert(!duplicateCode, 409, 'Department code already exists.');
}

export function ensureDepartmentCanChangeStatus(db: Database, departmentId: number, nextStatus: 'ACTIVE' | 'INACTIVE'): void {
  if (nextStatus === 'ACTIVE') {
    return;
  }

  assert(!db.employees.some((employee) => employee.departmentId === departmentId && employee.status === 'ACTIVE'), 409, 'Không thể vô hiệu hóa phòng ban khi còn nhân viên đang hoạt động.');
  assert(!db.departments.some((item) => item.parentDepartmentId === departmentId && item.status === 'ACTIVE'), 409, 'Không thể vô hiệu hóa phòng ban khi còn phòng ban con đang hoạt động.');
}

export function validateEmployeeRelations(db: Database, employee: { code: string; email: string; departmentId: number; managerId: number | null }, employeeId?: number): void {
  assert(db.departments.some((department) => department.id === employee.departmentId && department.status === 'ACTIVE'), 400, 'departmentId does not exist or is inactive.');
  if (employee.managerId !== null) {
    assert(db.employees.some((item) => item.id === employee.managerId && item.id !== employeeId), 400, 'managerId does not exist.');
  }
  const duplicateCode = db.employees.find((item) => item.code === employee.code && item.id !== employeeId);
  assert(!duplicateCode, 409, 'Employee code already exists.');
  const duplicateEmail = db.employees.find((item) => item.email === employee.email && item.id !== employeeId);
  assert(!duplicateEmail, 409, 'Employee email already exists.');
}

export function validateUserRelations(db: Database, payload: ReturnType<typeof sanitizeUserInput>, userId?: number): void {
  const duplicateUsername = db.users.find((item) => item.username === payload.username && item.id !== userId);
  assert(!duplicateUsername, 409, 'Username already exists.');
  if (payload.employeeId !== null) {
    assert(db.employees.some((employee) => employee.id === payload.employeeId), 400, 'employeeId does not exist.');
    const duplicateEmployeeLink = db.users.find((item) => item.employeeId === payload.employeeId && item.id !== userId);
    assert(!duplicateEmployeeLink, 409, 'This employee already has an account.');
  }
}

export function validateShiftUniqueness(db: Database, shift: { code: string; startTime: string; endTime: string }, shiftId?: number): void {
  const duplicateCode = db.shifts.find((item) => item.code === shift.code && item.id !== shiftId);
  assert(!duplicateCode, 409, 'Shift code already exists.');
  assert(timeToMinutes(shift.startTime) < timeToMinutes(shift.endTime), 400, 'startTime must be before endTime.');
}

export function validateScheduleRelations(db: Database, schedule: { employeeId: number; shiftId: number; workDate: string }, scheduleId?: number): void {
  assert(db.employees.some((employee) => employee.id === schedule.employeeId), 400, 'employeeId does not exist.');
  assert(db.shifts.some((shift) => shift.id === schedule.shiftId), 400, 'shiftId does not exist.');
  const duplicateSchedule = db.schedules.find((item) => item.employeeId === schedule.employeeId && item.workDate === schedule.workDate && item.id !== scheduleId);
  assert(!duplicateSchedule, 409, 'Schedule already exists for this employee and workDate.');
}

export function validateAttendanceRelations(db: Database, attendance: { employeeId: number; workDate?: string; checkIn: string | null; checkOut: string | null }, attendanceId?: number): void {
  assert(db.employees.some((employee) => employee.id === attendance.employeeId), 400, 'employeeId does not exist.');
  if (attendance.workDate) {
    const duplicateAttendance = db.attendances.find((item) => item.employeeId === attendance.employeeId && item.workDate === attendance.workDate && item.id !== attendanceId);
    assert(!duplicateAttendance, 409, 'Attendance already exists for this employee and workDate.');
  }
  if (attendance.checkIn && attendance.checkOut) {
    assert(timeToMinutes(attendance.checkIn) <= timeToMinutes(attendance.checkOut), 400, 'checkOut must not be before checkIn.');
  }
}

export function validateRequestRelations(db: Database, requestItem: { employeeId: number; type: string; fromDate: string; toDate: string; status: string }, requestId?: number): void {
  assert(db.employees.some((employee) => employee.id === requestItem.employeeId), 400, 'employeeId does not exist.');
  const duplicatePending = db.requests.find((item) => item.employeeId === requestItem.employeeId && item.type === requestItem.type && item.fromDate === requestItem.fromDate && item.toDate === requestItem.toDate && ['DRAFT', 'SUBMITTED'].includes(item.status) && item.id !== requestId);
  assert(!duplicatePending, 409, 'A similar draft/submitted request already exists.');
}

export function validateNotificationRelations(db: Database, payload: ReturnType<typeof sanitizeNotificationInput>): void {
  if (payload.departmentId !== null) {
    assert(db.departments.some((item) => item.id === payload.departmentId && item.status === 'ACTIVE'), 400, 'departmentId does not exist or is inactive.');
  }
  if (payload.employeeId !== null) {
    assert(db.employees.some((item) => item.id === payload.employeeId), 400, 'employeeId does not exist.');
  }
}

export function validateAttendanceDeviceUniqueness(db: Database, payload: { code: string }, deviceId?: number): void {
  const duplicate = db.attendanceDevices.find((item) => item.code === payload.code && item.id !== deviceId);
  assert(!duplicate, 409, 'Device code already exists.');
}

export function getRequestById(db: Database, requestId: number): LeaveRequest {
  const requestItem = db.requests.find((item) => item.id === requestId);
  assert(requestItem, 404, 'Request not found.');
  return requestItem;
}

export function buildMonthlySummary(db: Database, employeeIds: number[], month: string): MonthlyTimesheetRow[] {
  return employeeIds.map((employeeId) => {
    const employee = db.employees.find((item) => item.id === employeeId);
    if (!employee) return null;
    const department = getDepartmentById(db, employee.departmentId);
    const monthlyAttendances = db.attendances.filter((attendance) => attendance.employeeId === employeeId && monthFromDate(attendance.workDate) === month);
    const monthlyRequests = db.requests.filter((item) => item.employeeId === employeeId && monthFromDate(item.fromDate) === month && item.status === 'APPROVED');
    return {
      employeeId,
      employeeCode: employee.code,
      employeeName: employee.fullName,
      departmentName: department?.name ?? null,
      month,
      totalWorkDays: monthlyAttendances.length,
      lateCount: monthlyAttendances.filter((attendance) => attendance.status === 'LATE').length,
      missingCheckInCount: monthlyAttendances.filter((attendance) => !attendance.checkIn).length,
      missingCheckOutCount: monthlyAttendances.filter((attendance) => !attendance.checkOut).length,
      incompleteCount: monthlyAttendances.filter((attendance) => attendance.status === 'INCOMPLETE').length,
      totalWorkedMinutes: monthlyAttendances.reduce((sum, attendance) => sum + findWorkedMinutes(attendance.checkIn, attendance.checkOut), 0),
      approvedOtRequests: monthlyRequests.filter((item) => item.type === 'OT').length,
      approvedLeaveRequests: monthlyRequests.filter((item) => item.type === 'LEAVE').length
    } satisfies MonthlyTimesheetRow;
  }).filter((item): item is MonthlyTimesheetRow => item !== null).sort((left, right) => left.employeeName.localeCompare(right.employeeName));
}

export function buildMonthlyReport(db: Database, employeeIds: number[], month: string): MonthlyAttendanceReport {
  const scopedEmployeeIds = new Set(employeeIds);
  const employeeSummary = buildMonthlySummary(db, employeeIds, month);
  const details = db.attendances.filter((attendance) => scopedEmployeeIds.has(attendance.employeeId) && monthFromDate(attendance.workDate) === month).map((attendance) => {
    const employee = db.employees.find((item) => item.id === attendance.employeeId);
    assert(employee, 500, `Employee ${attendance.employeeId} is missing from database state.`);
    const department = getDepartmentById(db, employee.departmentId);
    const schedule = db.schedules.find((item) => item.employeeId === attendance.employeeId && item.workDate === attendance.workDate);
    const shift = schedule ? db.shifts.find((item) => item.id === schedule.shiftId) : undefined;
    const faceEvents = db.faceEvents.filter((event) => event.attendanceId === attendance.id);
    return {
      attendanceId: attendance.id,
      employeeId: employee.id,
      employeeCode: employee.code,
      employeeName: employee.fullName,
      departmentId: employee.departmentId,
      departmentName: department?.name ?? null,
      workDate: attendance.workDate,
      shiftCode: shift?.code ?? null,
      shiftName: shift?.name ?? null,
      scheduledStart: shift?.startTime ?? null,
      scheduledEnd: shift?.endTime ?? null,
      checkIn: attendance.checkIn,
      checkOut: attendance.checkOut,
      status: attendance.status,
      source: attendance.source,
      workedMinutes: findWorkedMinutes(attendance.checkIn, attendance.checkOut),
      faceEventCount: faceEvents.length,
      latestFaceEventAt: faceEvents.sort((left, right) => right.capturedAt.localeCompare(left.capturedAt))[0]?.capturedAt ?? null
    } satisfies MonthlyAttendanceDetailRow;
  }).sort((left, right) => {
    const employeeCompare = left.employeeName.localeCompare(right.employeeName);
    return employeeCompare !== 0 ? employeeCompare : left.workDate.localeCompare(right.workDate);
  });

  const departmentGroups = new Map<number, MonthlyDepartmentSummaryRow>();
  for (const summary of employeeSummary) {
    const employee = db.employees.find((item) => item.id === summary.employeeId);
    if (!employee) continue;
    const department = getDepartmentById(db, employee.departmentId);
    if (!department) continue;
    const existing = departmentGroups.get(department.id) ?? { departmentId: department.id, departmentCode: department.code, departmentName: department.name, employeeCount: 0, totalWorkDays: 0, lateCount: 0, incompleteCount: 0, totalWorkedMinutes: 0 };
    existing.employeeCount += 1;
    existing.totalWorkDays += summary.totalWorkDays;
    existing.lateCount += summary.lateCount;
    existing.incompleteCount += summary.incompleteCount;
    existing.totalWorkedMinutes += summary.totalWorkedMinutes;
    departmentGroups.set(department.id, existing);
  }

  return { month, generatedAt: new Date().toISOString(), employeeSummary, departmentSummary: [...departmentGroups.values()].sort((left, right) => left.departmentName.localeCompare(right.departmentName)), details };
}

export function buildMonthlyReportCsv(report: MonthlyAttendanceReport): string {
  const lines: string[] = [];
  lines.push(`Monthly attendance report,${csvEscape(report.month)}`);
  lines.push(`Generated at,${csvEscape(report.generatedAt)}`);
  lines.push('');
  lines.push('Employee Summary');
  lines.push(['Employee ID', 'Employee Code', 'Employee Name', 'Department', 'Month', 'Total Work Days', 'Late Count', 'Missing Check-In', 'Missing Check-Out', 'Incomplete Count', 'Worked Minutes', 'Approved OT Requests', 'Approved Leave Requests'].join(','));
  for (const row of report.employeeSummary) {
    lines.push([row.employeeId, row.employeeCode, row.employeeName, row.departmentName ?? '', row.month, row.totalWorkDays, row.lateCount, row.missingCheckInCount, row.missingCheckOutCount, row.incompleteCount, row.totalWorkedMinutes, row.approvedOtRequests, row.approvedLeaveRequests].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push('Department Summary');
  lines.push(['Department ID', 'Department Code', 'Department Name', 'Employee Count', 'Total Work Days', 'Late Count', 'Incomplete Count', 'Worked Minutes'].join(','));
  for (const row of report.departmentSummary) {
    lines.push([row.departmentId, row.departmentCode, row.departmentName, row.employeeCount, row.totalWorkDays, row.lateCount, row.incompleteCount, row.totalWorkedMinutes].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push('Attendance Details');
  lines.push(['Attendance ID', 'Employee ID', 'Employee Code', 'Employee Name', 'Department ID', 'Department Name', 'Work Date', 'Shift Code', 'Shift Name', 'Scheduled Start', 'Scheduled End', 'Check In', 'Check Out', 'Status', 'Source', 'Worked Minutes', 'Face Event Count', 'Latest Face Event At'].join(','));
  for (const row of report.details) {
    lines.push([row.attendanceId, row.employeeId, row.employeeCode, row.employeeName, row.departmentId, row.departmentName ?? '', row.workDate, row.shiftCode ?? '', row.shiftName ?? '', row.scheduledStart ?? '', row.scheduledEnd ?? '', row.checkIn ?? '', row.checkOut ?? '', row.status, row.source, row.workedMinutes, row.faceEventCount, row.latestFaceEventAt ?? ''].map(csvEscape).join(','));
  }
  return lines.join('\n');
}

export function buildDashboard(db: Database, user: AuthUser) {
  const accessibleEmployeeIds = getAccessibleEmployeeIds(db, user);
  const accessibleEmployees = db.employees.filter((employee) => accessibleEmployeeIds.includes(employee.id));
  const today = new Date().toISOString().slice(0, 10);
  const myNotifications = db.notifications.filter((notification) => isNotificationVisibleToUser(db, notification, user));

  return {
    counts: {
      departments: filterDepartments(db, user).length,
      employees: accessibleEmployees.length,
      accounts: user.role === 'ADMIN' ? db.users.length : accessibleEmployees.length,
      shifts: db.shifts.length,
      schedules: db.schedules.filter((schedule) => accessibleEmployeeIds.includes(schedule.employeeId)).length,
      submittedRequests: db.requests.filter((requestItem) => accessibleEmployeeIds.includes(requestItem.employeeId) && requestItem.status === 'SUBMITTED').length,
      draftRequests: db.requests.filter((requestItem) => accessibleEmployeeIds.includes(requestItem.employeeId) && requestItem.status === 'DRAFT').length,
      todayAttendances: db.attendances.filter((attendance) => accessibleEmployeeIds.includes(attendance.employeeId) && attendance.workDate === today).length,
      faceEvents: db.faceEvents.filter((event) => accessibleEmployeeIds.includes(event.employeeId)).length,
      notifications: myNotifications.length,
      attendanceDevices: db.attendanceDevices.length
    },
    myEmployee: user.employeeId ? db.employees.find((employee) => employee.id === user.employeeId) ?? null : null,
    recentRequests: db.requests.filter((requestItem) => accessibleEmployeeIds.includes(requestItem.employeeId)).slice(0, 5),
    recentLogs: filterAuditLogsForUser(db, user).slice(0, 10),
    recentFaceEvents: db.faceEvents.filter((event) => accessibleEmployeeIds.includes(event.employeeId)).sort((left, right) => right.capturedAt.localeCompare(left.capturedAt)).slice(0, 5),
    recentNotifications: myNotifications.slice(0, 5)
  };
}

export function requireEmployeeIdFromQuery(value: unknown): number | null {
  return value === undefined || value === '' ? null : ensurePositiveInteger(value, 'employeeId');
}

export function canEditOwnedDraftRequest(user: AuthUser, requestItem: LeaveRequest): boolean {
  return user.employeeId === requestItem.employeeId && requestItem.status === 'DRAFT';
}

export function canDeleteOwnedRequest(user: AuthUser, requestItem: LeaveRequest): boolean {
  return user.employeeId === requestItem.employeeId && ['DRAFT', 'SUBMITTED'].includes(requestItem.status);
}

export function canApproveRequest(user: AuthUser): boolean {
  return user.role === 'ADMIN' || user.role === 'HR' || user.role === 'MANAGER';
}

export function isNotificationVisibleToUser(db: Database, notification: Database['notifications'][number], user: AuthUser): boolean {
  if (notification.scope === 'GLOBAL') return true;
  if (notification.scope === 'EMPLOYEE') return user.employeeId === notification.employeeId;
  if (notification.scope === 'DEPARTMENT') {
    const employee = getEmployeeById(db, user.employeeId);
    if (!employee) {
      return false;
    }

    if (user.role === 'MANAGER') {
      const managerDepartmentIds = getDepartmentDescendantIds(db, employee.departmentId);
      return notification.departmentId !== null && managerDepartmentIds.includes(notification.departmentId);
    }

    return employee.departmentId === notification.departmentId;
  }
  return false;
}

export function maskDeliveryTarget(value: string): string {
  const normalized = value.trim();
  if (!normalized.includes('@')) {
    return normalized.length <= 2 ? `${normalized[0] ?? '*'}*` : `${normalized.slice(0, 2)}***`;
  }
  const [localPart, domain] = normalized.split('@');
  if (localPart.length <= 2) {
    return `${localPart[0] ?? '*'}***@${domain}`;
  }
  return `${localPart.slice(0, 2)}***@${domain}`;
}
