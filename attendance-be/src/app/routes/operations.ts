import crypto from 'node:crypto';

import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { getAccessibleEmployeeIds, getDepartmentDescendantIds, isAdminOrHr } from '../access';
import { assert } from '../errors';
import {
  appendAudit,
  buildAttendanceStatus,
  buildMonthlyReport,
  buildMonthlyReportCsv,
  canDeleteOwnedRequest,
  canEditOwnedDraftRequest,
  getRequestById,
  isoDateFromTimestamp,
  nextId,
  requireEmployeeIdFromQuery,
  requireMonthQuery,
  sanitizeAttendanceInput,
  sanitizeCameraInput,
  sanitizeRequestInput,
  sanitizeScheduleInput,
  sortByIdDesc,
  summarizeEntityChange,
  timeFromTimestamp,
  timeToMinutes,
  validateAttendanceRelations,
  validateRequestRelations,
  validateScheduleRelations
} from '../logic';
import { AppStore, Attendance, Database, FaceEvent, LeaveRequest, QrAttendanceSession, Schedule } from '../types';
import { ensurePositiveInteger, optionalString, requiredDate, requiredEnum, requiredTime } from '../validation';

function processingTimeFromConfidence(confidence: number): number {
  return 220 + Math.round(confidence * 430);
}

function parseLimit(value: unknown, fallback = 200): number {
  const normalized = optionalString(value);
  if (!normalized) return fallback;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(500, parsed));
}

function syncQrSessionStatus(session: QrAttendanceSession, nowIso: string): QrAttendanceSession {
  if (session.status === 'ACTIVE' && session.expiresAt < nowIso) {
    session.status = 'EXPIRED';
  }
  return session;
}

function createQrAttendanceToken(): string {
  return crypto.randomBytes(8).toString('hex').toUpperCase();
}

function currentBangkokTimeParts() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return {
    now,
    workDate: `${parts.year}-${parts.month}-${parts.day}`,
    currentHour: Number(parts.hour),
    currentMinute: Number(parts.minute)
  };
}

function currentLocalWorkDate() {
  return currentBangkokTimeParts().workDate;
}

function getShiftById(db: Database, shiftId: number | null | undefined) {
  return shiftId ? db.shifts.find((shift) => shift.id === shiftId) ?? null : null;
}

function getScheduleForEmployee(db: Database, employeeId: number, workDate: string) {
  return db.schedules.find((item) => item.employeeId === employeeId && item.workDate === workDate) ?? null;
}

function buildQrSessionResponse(db: Database, session: QrAttendanceSession) {
  const shift = getShiftById(db, session.shiftId);
  const assignedEmployeeCount = session.shiftId
    ? db.schedules.filter((item) => item.workDate === session.workDate && item.shiftId === session.shiftId).length
    : 0;

  return {
    ...session,
    shiftCode: shift?.code ?? null,
    shiftName: shift?.name ?? null,
    shiftStartTime: shift?.startTime ?? null,
    shiftEndTime: shift?.endTime ?? null,
    assignedEmployeeCount
  };
}

function validateQrSessionCreation(db: Database, payload: { workDate: string; shiftId: number; mode: 'CHECK_IN' | 'CHECK_OUT'; expiresAt: string }) {
  const shift = getShiftById(db, payload.shiftId);
  assert(shift, 400, 'shiftId does not exist.');
  assert(payload.expiresAt > new Date().toISOString(), 400, 'expiresAt must be in the future.');
  const scheduleCount = db.schedules.filter((item) => item.workDate === payload.workDate && item.shiftId === payload.shiftId).length;
  assert(scheduleCount > 0, 409, 'Không thể tạo QR cho ca chưa có nhân viên nào được phân lịch trong ngày này.');
  const duplicateActive = db.qrAttendanceSessions.find((item) => item.workDate === payload.workDate && item.shiftId === payload.shiftId && item.mode === payload.mode && item.status === 'ACTIVE');
  assert(!duplicateActive, 409, 'Đã tồn tại QR đang hoạt động cho ca, ngày và mode này. Hãy đóng phiên cũ trước khi tạo mới.');
  return { shift, scheduleCount };
}

function ensureEmployeeCanUseQrSession(db: Database, employeeId: number, session: QrAttendanceSession) {
  const schedule = getScheduleForEmployee(db, employeeId, session.workDate);
  assert(schedule, 409, 'Bạn chưa được phân ca cho ngày áp dụng của mã QR này.');
  assert(schedule.shiftId === session.shiftId, 409, 'Mã QR này không thuộc ca làm việc được phân cho bạn.');
  return schedule;
}

function canExposeSession(session: QrAttendanceSession, currentHour: number) {
  if (session.mode === 'CHECK_OUT') {
    const checkOutVisibleHour = Number(process.env.QR_AUTO_CHECKOUT_HOUR || 17);
    return currentHour >= checkOutVisibleHour;
  }
  return true;
}

function buildDailyAttendanceOverview(db: Database, scopedEmployeeIds: number[], workDate: string) {
  const schedulesOnDate = db.schedules.filter((item) => item.workDate === workDate && scopedEmployeeIds.includes(item.employeeId));
  const scheduledEmployeeIds = Array.from(new Set(schedulesOnDate.map((item) => item.employeeId)));
  const targetEmployees = (scheduledEmployeeIds.length ? db.employees.filter((item) => scheduledEmployeeIds.includes(item.id)) : db.employees.filter((item) => scopedEmployeeIds.includes(item.id)))
    .filter((item) => item.status === 'ACTIVE');

  const items = targetEmployees.map((employee) => {
    const attendance = db.attendances.find((item) => item.employeeId === employee.id && item.workDate === workDate) ?? null;
    const department = db.departments.find((item) => item.id === employee.departmentId) ?? null;
    const schedule = schedulesOnDate.find((item) => item.employeeId === employee.id) ?? null;
    const shift = schedule ? db.shifts.find((item) => item.id === schedule.shiftId) ?? null : null;
    const checkedIn = Boolean(attendance?.checkIn);
    const checkedOut = Boolean(attendance?.checkOut);
    const attendanceState = checkedIn ? (checkedOut ? 'CHECKED_OUT' : 'CHECKED_IN') : 'NOT_CHECKED_IN';

    return {
      employeeId: employee.id,
      employeeCode: employee.code,
      employeeName: employee.fullName,
      departmentName: department?.name ?? null,
      shiftName: shift?.name ?? null,
      scheduledStart: shift?.startTime ?? null,
      scheduledEnd: shift?.endTime ?? null,
      checkIn: attendance?.checkIn ?? null,
      checkOut: attendance?.checkOut ?? null,
      attendanceStatus: attendance?.status ?? null,
      attendanceState,
      checkedIn,
      checkedOut,
      source: attendance?.source ?? null
    };
  });

  const checkedInCount = items.filter((item) => item.checkedIn).length;
  const checkedOutCount = items.filter((item) => item.checkedOut).length;

  return {
    workDate,
    summary: {
      totalEmployees: items.length,
      checkedIn: checkedInCount,
      notCheckedIn: items.length - checkedInCount,
      checkedOut: checkedOutCount,
      notCheckedOut: checkedInCount - checkedOutCount,
      late: items.filter((item) => item.attendanceStatus === 'LATE').length,
      incomplete: items.filter((item) => item.attendanceStatus === 'INCOMPLETE').length
    },
    items: items.sort((left, right) => left.employeeName.localeCompare(right.employeeName))
  };
}

function upsertAttendanceByMode(db: Database, employeeId: number, workDate: string, timeValue: string, mode: 'CHECK_IN' | 'CHECK_OUT', source: Attendance['source']): Attendance {
  let attendance = db.attendances.find((item) => item.employeeId === employeeId && item.workDate === workDate);

  if (mode === 'CHECK_IN') {
    if (!attendance) {
      attendance = { id: nextId(db.attendances), employeeId, workDate, checkIn: timeValue, checkOut: null, source, status: buildAttendanceStatus(db, employeeId, workDate, timeValue, null) };
      db.attendances.push(attendance);
      return attendance;
    }

    assert(!attendance.checkIn, 409, 'Attendance already has a check-in. Use manager/HR manual update if correction is required.');
    if (attendance.checkOut) {
      assert(timeToMinutes(timeValue) <= timeToMinutes(attendance.checkOut), 400, 'checkIn must not be after the recorded checkOut.');
    }
    attendance.checkIn = timeValue;
    attendance.source = source;
    attendance.status = buildAttendanceStatus(db, employeeId, workDate, attendance.checkIn, attendance.checkOut);
    return attendance;
  }

  assert(attendance, 404, 'No attendance found for this employee and workDate.');
  assert(attendance.checkIn, 409, 'You need to check in before checking out.');
  assert(!attendance.checkOut, 409, 'Attendance already has a check-out. Use manager/HR manual update if correction is required.');
  assert(timeToMinutes(attendance.checkIn) <= timeToMinutes(timeValue), 400, 'checkOut must not be before checkIn.');
  attendance.checkOut = timeValue;
  attendance.source = source;
  attendance.status = buildAttendanceStatus(db, employeeId, workDate, attendance.checkIn, attendance.checkOut);
  return attendance;
}

export function createOperationsRouter(store: AppStore, jwtSecret: string) {
  const router = Router();

  router.get('/schedules', authGuard(jwtSecret), (req, res) => {
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, requireUser(req));
    const employeeId = requireEmployeeIdFromQuery(req.query.employeeId);
    const scopedIds = employeeId === null ? employeeIds : employeeIds.filter((id) => id === employeeId);
    res.json(sortByIdDesc(db.schedules.filter((schedule) => scopedIds.includes(schedule.employeeId))));
  });

  router.post('/schedules', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeScheduleInput(req.body);
    validateScheduleRelations(db, payload);
    if (user.role === 'MANAGER') assert(getAccessibleEmployeeIds(db, user).includes(payload.employeeId), 403, 'Manager can only assign schedules inside own team.');
    const schedule: Schedule = { id: nextId(db.schedules), ...payload };
    db.schedules.push(schedule);
    appendAudit(db, user, 'SCHEDULE', schedule.id, 'CREATE', `Assigned schedule for employee ${schedule.employeeId}`, schedule);
    await store.save();
    res.status(201).json(schedule);
  });

  router.post('/schedules/bulk', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const items = req.body.items;
    assert(Array.isArray(items), 400, 'items must be an array.');
    assert(items.length > 0, 400, 'items array is empty.');
    assert(items.length <= 2000, 400, 'Cannot import more than 2000 items at once.');

    const tempSchedules: Schedule[] = [];
    const errors: string[] = [];

    const batchScheduleKeys = new Set<string>();

    for (let idx = 0; idx < items.length; idx++) {
      const item = { ...items[idx] };
      const rowNum = idx + 2;
      try {
        if (item.employeeCode && !item.employeeId) {
          const empCode = String(item.employeeCode).toUpperCase().trim();
          const emp = db.employees.find(e => e.code === empCode);
          assert(emp, 400, `Không tìm thấy nhân viên với mã "${empCode}".`);
          item.employeeId = emp.id;
        }

        if (item.shiftCode && !item.shiftId) {
          const sCode = String(item.shiftCode).toUpperCase().trim();
          const shift = db.shifts.find(s => s.code === sCode);
          assert(shift, 400, `Không tìm thấy ca làm việc với mã "${sCode}".`);
          item.shiftId = shift.id;
        }

        const payload = sanitizeScheduleInput(item);

        const key = `${payload.employeeId}_${payload.workDate}`;
        assert(!batchScheduleKeys.has(key), 409, `Nhân viên bị phân lịch trùng lặp ngày ${payload.workDate} trong file Excel.`);
        batchScheduleKeys.add(key);

        validateScheduleRelations(db, payload);

        if (user.role === 'MANAGER') {
          assert(getAccessibleEmployeeIds(db, user).includes(payload.employeeId), 403, `Quản lý không thể phân lịch cho nhân viên ngoài bộ phận của mình.`);
        }

        const nextSchedId = nextId(db.schedules) + tempSchedules.length;
        const schedule: Schedule = { id: nextSchedId, ...payload };
        tempSchedules.push(schedule);
      } catch (err: any) {
        errors.push(`Dòng ${rowNum}: ${err.message || 'Lỗi không xác định'}`);
      }
    }

    if (errors.length > 0) {
      assert(false, 400, `Lỗi nhập Excel:\n${errors.join('\n')}`);
    }

    for (const sched of tempSchedules) {
      db.schedules.push(sched);
    }

    appendAudit(db, user, 'SCHEDULE', null, 'BULK_CREATE', `Imported ${tempSchedules.length} schedules via Excel`, { count: tempSchedules.length });
    await store.save();
    res.status(201).json({ success: true, count: tempSchedules.length, items: tempSchedules });
  });

  router.post('/schedules/department', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const departmentId = ensurePositiveInteger(req.body.departmentId, 'departmentId');
    const shiftId = ensurePositiveInteger(req.body.shiftId, 'shiftId');
    const workDate = requiredDate(req.body.workDate, 'workDate');
    const note = optionalString(req.body.note) || '';
    const overwrite = !!req.body.overwrite;

    // Kiểm tra phòng ban tồn tại
    const dept = db.departments.find((d) => d.id === departmentId);
    assert(dept, 404, 'Department not found.');

    // Kiểm tra ca làm việc tồn tại
    const shift = db.shifts.find((s) => s.id === shiftId);
    assert(shift, 404, 'Shift not found.');

    // Lấy tất cả nhân viên thuộc phòng ban này và các phòng ban con của nó
    const targetDeptIds = getDepartmentDescendantIds(db, departmentId);
    const deptEmployees = db.employees.filter((e) => targetDeptIds.includes(e.departmentId));
    if (deptEmployees.length === 0) {
      res.status(200).json({ success: true, addedCount: 0, updatedCount: 0, message: 'Phòng ban và các phòng ban con không có nhân viên nào.' });
      return;
    }

    // Kiểm tra quyền hạn của MANAGER
    if (user.role === 'MANAGER') {
      const accessibleEmployeeIds = getAccessibleEmployeeIds(db, user);
      const hasUnauthorizedEmp = deptEmployees.some((emp) => !accessibleEmployeeIds.includes(emp.id));
      assert(!hasUnauthorizedEmp, 403, 'Manager can only assign schedules for employees inside their own department.');
    }

    const tempSchedules: Schedule[] = [];
    let overwriteCount = 0;

    for (const emp of deptEmployees) {
      const existingIdx = db.schedules.findIndex((s) => s.employeeId === emp.id && s.workDate === workDate);
      if (existingIdx !== -1) {
        if (overwrite) {
          const before = { ...db.schedules[existingIdx] };
          db.schedules[existingIdx].shiftId = shiftId;
          db.schedules[existingIdx].note = note;
          appendAudit(db, user, 'SCHEDULE', db.schedules[existingIdx].id, 'UPDATE', `Overwrote schedule for employee ${emp.id} via department assignment`, summarizeEntityChange(before, db.schedules[existingIdx]));
          overwriteCount++;
        }
      } else {
        const nextSchedId = nextId(db.schedules) + tempSchedules.length;
        const schedule: Schedule = {
          id: nextSchedId,
          employeeId: emp.id,
          shiftId,
          workDate,
          note
        };
        tempSchedules.push(schedule);
      }
    }

    for (const sched of tempSchedules) {
      db.schedules.push(sched);
      appendAudit(db, user, 'SCHEDULE', sched.id, 'CREATE', `Assigned schedule for employee ${sched.employeeId} via department assignment`, sched);
    }

    if (tempSchedules.length > 0 || overwriteCount > 0) {
      await store.save();
    }

    res.status(201).json({
      success: true,
      addedCount: tempSchedules.length,
      updatedCount: overwriteCount,
      message: `Đã phân lịch thành công cho phòng ban ${dept.name}. Thêm mới: ${tempSchedules.length}, Cập nhật: ${overwriteCount}.`
    });
  });

  router.put('/schedules/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const schedule = db.schedules.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(schedule, 404, 'Schedule not found.');
    const payload = sanitizeScheduleInput(req.body);
    validateScheduleRelations(db, payload, schedule.id);
    if (user.role === 'MANAGER') {
      const accessible = getAccessibleEmployeeIds(db, user);
      assert(accessible.includes(schedule.employeeId) && accessible.includes(payload.employeeId), 403, 'Manager can only manage own team schedules.');
    }
    const before = { ...schedule };
    Object.assign(schedule, payload);
    appendAudit(db, user, 'SCHEDULE', schedule.id, 'UPDATE', `Updated schedule ${schedule.id}`, summarizeEntityChange(before, schedule));
    await store.save();
    res.json(schedule);
  });

  router.delete('/schedules/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const schedule = db.schedules.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(schedule, 404, 'Schedule not found.');
    if (user.role === 'MANAGER') assert(getAccessibleEmployeeIds(db, user).includes(schedule.employeeId), 403, 'Manager can only manage own team schedules.');
    db.schedules = db.schedules.filter((item) => item.id !== schedule.id);
    appendAudit(db, user, 'SCHEDULE', schedule.id, 'DELETE', `Deleted schedule ${schedule.id}`, schedule);
    await store.save();
    res.json({ success: true });
  });

  router.get('/qr-attendance-sessions', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const { now, currentHour } = currentBangkokTimeParts();
    const nowIso = now.toISOString();
    db.qrAttendanceSessions.forEach((session) => syncQrSessionStatus(session, nowIso));
    const sessions = sortByIdDesc(
      db.qrAttendanceSessions.filter((session) => {
        if (user.role !== 'EMPLOYEE') return true;
        return session.status === 'ACTIVE' && canExposeSession(session, currentHour);
      })
    ).map((session) => buildQrSessionResponse(db, session));
    res.json(sessions);
  });

  router.post('/qr-attendance-sessions', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const workDate = requiredDate(req.body.workDate, 'workDate');
    const mode = requiredEnum(req.body.mode, 'mode', ['CHECK_IN', 'CHECK_OUT'] as const);
    const shiftId = ensurePositiveInteger(req.body.shiftId, 'shiftId');
    const expiresAt = req.body.expiresAt ? new Date(String(req.body.expiresAt)).toISOString() : new Date(`${workDate}T23:59:59.000Z`).toISOString();
    const { shift, scheduleCount } = validateQrSessionCreation(db, { workDate, shiftId, mode, expiresAt });
    const title = optionalString(req.body.title) || `${mode === 'CHECK_IN' ? 'QR vào ca' : 'QR ra ca'} - ${shift?.name} - ${workDate}`;
    const note = optionalString(req.body.note);

    const session: QrAttendanceSession = {
      id: nextId(db.qrAttendanceSessions),
      token: createQrAttendanceToken(),
      title,
      workDate,
      shiftId,
      mode,
      status: 'ACTIVE',
      expiresAt,
      createdAt: new Date().toISOString(),
      createdBy: user.username,
      note
    };

    db.qrAttendanceSessions.push(session);
    appendAudit(db, user, 'QR_ATTENDANCE_SESSION', session.id, 'CREATE', `Created QR attendance session ${session.id}`, { ...session, shiftName: shift?.name ?? null, assignedEmployeeCount: scheduleCount });
    await store.save();
    res.status(201).json({
      ...buildQrSessionResponse(db, session),
      qrPayload: JSON.stringify({ type: 'ATTENDANCE_QR', token: session.token, sessionId: session.id, shiftId: session.shiftId, workDate: session.workDate, mode: session.mode })
    });
  });

  router.patch('/qr-attendance-sessions/:id/close', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const session = db.qrAttendanceSessions.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(session, 404, 'QR attendance session not found.');
    session.status = 'CLOSED';
    appendAudit(db, user, 'QR_ATTENDANCE_SESSION', session.id, 'CLOSE', `Closed QR attendance session ${session.id}`, session);
    await store.save();
    res.json(buildQrSessionResponse(db, session));
  });

  router.post('/qr-attendance-sessions/scan', authGuard(jwtSecret, ['EMPLOYEE', 'ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const rawToken = optionalString(req.body.token) || optionalString(req.body.qrText);
    assert(rawToken, 400, 'token is required.');
    let token = rawToken.trim();
    if (token.startsWith('{')) {
      try {
        const parsed = JSON.parse(token) as { token?: string };
        token = optionalString(parsed.token) || token;
      } catch {
        // ignore parse failure, use raw token
      }
    }
    token = token.toUpperCase();
    const { now, currentHour } = currentBangkokTimeParts();
    const nowIso = now.toISOString();
    const session = db.qrAttendanceSessions.find((item) => item.token === token);
    assert(session, 404, 'QR attendance session not found.');
    syncQrSessionStatus(session, nowIso);
    assert(session.status === 'ACTIVE', 409, 'QR attendance session is no longer active.');
    assert(canExposeSession(session, currentHour), 409, session.mode === 'CHECK_OUT' ? 'Chưa tới thời gian mở QR check-out.' : 'QR attendance session is not available right now.');
    assert(user.employeeId, 400, 'Current account is not linked to an employee profile.');

    const schedule = ensureEmployeeCanUseQrSession(db, user.employeeId, session);
    const attendance = upsertAttendanceByMode(db, user.employeeId, session.workDate, timeFromTimestamp(nowIso), session.mode, 'QR_CODE');
    appendAudit(db, user, 'ATTENDANCE', attendance.id, session.mode === 'CHECK_IN' ? 'QR_CHECK_IN' : 'QR_CHECK_OUT', `QR ${session.mode === 'CHECK_IN' ? 'check-in' : 'check-out'} for employee ${user.employeeId}`, { sessionId: session.id, token: session.token, workDate: session.workDate, time: timeFromTimestamp(nowIso), scheduleId: schedule.id, shiftId: schedule.shiftId });
    await store.save();
    res.json({ attendance, session: buildQrSessionResponse(db, session) });
  });

  router.get('/attendances', authGuard(jwtSecret), (req, res) => {
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, requireUser(req));
    res.json(sortByIdDesc(db.attendances.filter((attendance) => employeeIds.includes(attendance.employeeId))));
  });

  router.get('/attendances/overview/daily', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const scopedEmployeeIds = getAccessibleEmployeeIds(db, user);
    const workDate = typeof req.query.workDate === 'string' && req.query.workDate.trim() ? requiredDate(req.query.workDate, 'workDate') : currentLocalWorkDate();
    res.json(buildDailyAttendanceOverview(db, scopedEmployeeIds, workDate));
  });

  router.put('/attendances/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const attendance = db.attendances.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(attendance, 404, 'Attendance not found.');
    assert(getAccessibleEmployeeIds(db, user).includes(attendance.employeeId), 403, 'You cannot manage attendance for this employee.');

    const payload = sanitizeAttendanceInput({ ...req.body, employeeId: attendance.employeeId });
    validateAttendanceRelations(db, payload, attendance.id);
    const before = { ...attendance };
    attendance.workDate = payload.workDate;
    attendance.checkIn = payload.checkIn;
    attendance.checkOut = payload.checkOut;
    attendance.source = payload.source;
    attendance.status = buildAttendanceStatus(db, attendance.employeeId, attendance.workDate, attendance.checkIn, attendance.checkOut);

    appendAudit(db, user, 'ATTENDANCE', attendance.id, 'UPDATE', `Updated attendance ${attendance.id}`, summarizeEntityChange(before, attendance));
    await store.save();
    res.json(attendance);
  });

  router.post('/attendances/check-in', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employeeId = ensurePositiveInteger(req.body.employeeId ?? user.employeeId, 'employeeId');
    const normalizedWorkDate = requiredDate(req.body.workDate, 'workDate');
    const checkIn = requiredTime(req.body.checkIn, 'checkIn');
    assert(getAccessibleEmployeeIds(db, user).includes(employeeId), 403, 'You cannot check in for this employee.');

    const attendance = upsertAttendanceByMode(db, employeeId, normalizedWorkDate, checkIn, 'CHECK_IN', 'SELF_SERVICE');
    appendAudit(db, user, 'ATTENDANCE', attendance.id, 'CHECK_IN', `Check-in for employee ${employeeId} on ${normalizedWorkDate}`, { employeeId, workDate: normalizedWorkDate, checkIn });
    await store.save();
    res.json(attendance);
  });

  router.post('/attendances/check-out', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employeeId = ensurePositiveInteger(req.body.employeeId ?? user.employeeId, 'employeeId');
    const normalizedWorkDate = requiredDate(req.body.workDate, 'workDate');
    const checkOut = requiredTime(req.body.checkOut, 'checkOut');
    assert(getAccessibleEmployeeIds(db, user).includes(employeeId), 403, 'You cannot check out for this employee.');

    const attendance = upsertAttendanceByMode(db, employeeId, normalizedWorkDate, checkOut, 'CHECK_OUT', 'SELF_SERVICE');
    appendAudit(db, user, 'ATTENDANCE', attendance.id, 'CHECK_OUT', `Check-out for employee ${employeeId} on ${normalizedWorkDate}`, { employeeId, workDate: normalizedWorkDate, checkOut });
    await store.save();
    res.json(attendance);
  });

  router.get('/requests', authGuard(jwtSecret), (req, res) => {
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, requireUser(req));
    res.json(sortByIdDesc(db.requests.filter((requestItem) => employeeIds.includes(requestItem.employeeId))));
  });

  router.post('/requests', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeRequestInput({ ...req.body, employeeId: user.role === 'EMPLOYEE' ? user.employeeId : req.body.employeeId ?? user.employeeId });
    assert(getAccessibleEmployeeIds(db, user).includes(payload.employeeId), 403, 'You cannot create request for this employee.');
    validateRequestRelations(db, payload);
    const requestItem: LeaveRequest = { id: nextId(db.requests), employeeId: payload.employeeId, type: payload.type, title: payload.title, reason: payload.reason, fromDate: payload.fromDate, toDate: payload.toDate, status: payload.status, createdBy: user.username, reviewer: null };
    db.requests.unshift(requestItem);
    appendAudit(db, user, 'REQUEST', requestItem.id, payload.status === 'DRAFT' ? 'CREATE_DRAFT' : 'SUBMIT', `Created request ${requestItem.id} as ${payload.status}`, requestItem);
    await store.save();
    res.status(201).json(requestItem);
  });

  router.put('/requests/:id', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const requestItem = getRequestById(db, ensurePositiveInteger(req.params.id, 'id'));
    assert(getAccessibleEmployeeIds(db, user).includes(requestItem.employeeId), 403, 'You cannot access this request.');
    const canEdit = isAdminOrHr(user) || canEditOwnedDraftRequest(user, requestItem);
    assert(canEdit, 403, 'Only HR/Admin or the employee owning a draft request can edit request details.');
    const payload = sanitizeRequestInput({ ...req.body, employeeId: requestItem.employeeId });
    validateRequestRelations(db, payload, requestItem.id);
    const before = { ...requestItem };
    requestItem.type = payload.type;
    requestItem.title = payload.title;
    requestItem.reason = payload.reason;
    requestItem.fromDate = payload.fromDate;
    requestItem.toDate = payload.toDate;
    requestItem.status = payload.status;
    if (requestItem.status !== 'APPROVED' && requestItem.status !== 'REJECTED') {
      requestItem.reviewer = null;
    }
    appendAudit(db, user, 'REQUEST', requestItem.id, 'UPDATE', `Updated request ${requestItem.id}`, summarizeEntityChange(before, requestItem));
    await store.save();
    res.json(requestItem);
  });

  router.post('/requests/:id/submit', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const requestItem = getRequestById(db, ensurePositiveInteger(req.params.id, 'id'));
    assert(canEditOwnedDraftRequest(user, requestItem), 403, 'Only draft requests owned by you can be submitted.');
    const before = { ...requestItem };
    requestItem.status = 'SUBMITTED';
    requestItem.reviewer = null;
    appendAudit(db, user, 'REQUEST', requestItem.id, 'SUBMIT', `Submitted request ${requestItem.id}`, summarizeEntityChange(before, requestItem));
    await store.save();
    res.json(requestItem);
  });

  router.delete('/requests/:id', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const requestItem = getRequestById(db, ensurePositiveInteger(req.params.id, 'id'));
    assert(getAccessibleEmployeeIds(db, user).includes(requestItem.employeeId), 403, 'You cannot access this request.');
    const canDelete = isAdminOrHr(user) || canDeleteOwnedRequest(user, requestItem);
    assert(canDelete, 403, 'Only HR/Admin or the employee owning a draft/submitted request can delete it.');
    db.requests = db.requests.filter((item) => item.id !== requestItem.id);
    appendAudit(db, user, 'REQUEST', requestItem.id, 'DELETE', `Deleted request ${requestItem.id}`, requestItem);
    await store.save();
    res.json({ success: true });
  });

  router.patch('/requests/:id/status', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const requestItem = getRequestById(db, ensurePositiveInteger(req.params.id, 'id'));
    assert(getAccessibleEmployeeIds(db, user).includes(requestItem.employeeId), 403, 'You cannot access this request.');
    assert(!(user.role === 'MANAGER' && requestItem.employeeId === user.employeeId), 403, 'Manager cannot approve their own request.');
    assert(requestItem.status === 'SUBMITTED', 409, 'Only submitted requests can be approved or rejected.');
    const status = requiredEnum(req.body.status, 'status', ['APPROVED', 'REJECTED'] as const);
    const before = { ...requestItem };
    requestItem.status = status;
    requestItem.reviewer = user.username;
    appendAudit(db, user, 'REQUEST', requestItem.id, 'STATUS', `Changed request ${requestItem.id} to ${status}`, summarizeEntityChange(before, requestItem));
    await store.save();
    res.json(requestItem);
  });

  router.get('/reports/monthly-attendance', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const month = requireMonthQuery(req.query.month);
    const employeeIds = getAccessibleEmployeeIds(db, user);
    const requestedEmployeeId = requireEmployeeIdFromQuery(req.query.employeeId);
    const format = optionalString(req.query.format).toLowerCase();
    if (requestedEmployeeId !== null) assert(employeeIds.includes(requestedEmployeeId), 403, 'You cannot access data for this employee.');
    const scopedEmployeeIds = requestedEmployeeId === null ? employeeIds : employeeIds.filter((id) => id === requestedEmployeeId);
    const report = buildMonthlyReport(db, scopedEmployeeIds, month);
    if (format === 'csv') {
      appendAudit(db, user, 'REPORT', null, 'EXPORT_MONTHLY_ATTENDANCE_CSV', `Exported monthly attendance CSV for ${month}`, { month, employeeId: requestedEmployeeId, rows: report.details.length });
      await store.save();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="monthly-attendance-${month}.csv"`);
      res.send(buildMonthlyReportCsv(report));
      return;
    }
    res.json(report);
  });

  router.get('/face-events', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, user);
    const requestedEmployeeId = requireEmployeeIdFromQuery(req.query.employeeId);
    const limit = parseLimit(req.query.limit, 100);
    if (requestedEmployeeId !== null) assert(employeeIds.includes(requestedEmployeeId), 403, 'You cannot access data for this employee.');
    const filteredEmployeeIds = requestedEmployeeId === null ? employeeIds : employeeIds.filter((id) => id === requestedEmployeeId);
    res.json(db.faceEvents.filter((event) => filteredEmployeeIds.includes(event.employeeId)).sort((left, right) => right.capturedAt.localeCompare(left.capturedAt)).slice(0, limit));
  });

  router.post('/attendance-events/mock-camera', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeCameraInput(req.body);
    assert(getAccessibleEmployeeIds(db, user).includes(payload.employeeId), 403, 'You cannot create camera events for this employee.');
    const employee = db.employees.find((item) => item.id === payload.employeeId);
    assert(employee, 404, 'Employee not found.');

    const device = db.attendanceDevices.find((item) => item.code === payload.deviceCode);
    if (!device) {
      db.attendanceDevices.push({ id: nextId(db.attendanceDevices), code: payload.deviceCode, name: payload.deviceCode, location: payload.deviceLocation, type: 'CAMERA', status: 'ACTIVE', lastSyncAt: payload.timestamp, note: 'Auto-created from mock camera event' });
    } else {
      device.location = payload.deviceLocation;
      device.lastSyncAt = payload.timestamp;
    }

    const workDate = isoDateFromTimestamp(payload.timestamp);
    const eventTime = timeFromTimestamp(payload.timestamp);
    let attendance = db.attendances.find((item) => item.employeeId === payload.employeeId && item.workDate === workDate) ?? null;
    let recognitionStatus = payload.recognitionStatus;
    let eventType: FaceEvent['eventType'] = 'REJECTED';
    let attendanceUpdated = false;
    const matchedLabel = payload.matchedLabel || employee.fullName;
    let note = payload.note;

    if (recognitionStatus === 'MATCHED' && payload.confidence < 0.75) recognitionStatus = 'LOW_CONFIDENCE';

    if (recognitionStatus === 'MATCHED') {
      const preferredAction = payload.preferredAction === 'AUTO' ? attendance === null || !attendance.checkIn ? 'CHECK_IN' : 'CHECK_OUT' : payload.preferredAction;
      if (preferredAction === 'CHECK_IN') {
        if (attendance?.checkIn) {
          recognitionStatus = 'DUPLICATE_SCAN';
          note ||= 'Duplicate check-in scan.';
        } else {
          if (!attendance) {
            attendance = { id: nextId(db.attendances), employeeId: payload.employeeId, workDate, checkIn: eventTime, checkOut: null, source: 'CAMERA_AI', status: buildAttendanceStatus(db, payload.employeeId, workDate, eventTime, null) };
            db.attendances.push(attendance);
          } else {
            attendance.checkIn = eventTime;
            attendance.source = 'CAMERA_AI';
            attendance.status = buildAttendanceStatus(db, payload.employeeId, workDate, attendance.checkIn, attendance.checkOut);
          }
          eventType = 'CHECK_IN';
          attendanceUpdated = true;
          note ||= `Mock camera check-in at ${payload.deviceLocation}.`;
        }
      } else if (preferredAction === 'CHECK_OUT') {
        if (!attendance) {
          attendance = { id: nextId(db.attendances), employeeId: payload.employeeId, workDate, checkIn: null, checkOut: eventTime, source: 'CAMERA_AI', status: buildAttendanceStatus(db, payload.employeeId, workDate, null, eventTime) };
          db.attendances.push(attendance);
          eventType = 'CHECK_OUT';
          attendanceUpdated = true;
          note ||= `Created checkout-only attendance from camera event at ${payload.deviceLocation}.`;
        } else if (attendance.checkOut) {
          recognitionStatus = 'DUPLICATE_SCAN';
          note ||= 'Duplicate check-out scan.';
        } else {
          attendance.checkOut = eventTime;
          attendance.source = 'CAMERA_AI';
          attendance.status = buildAttendanceStatus(db, payload.employeeId, workDate, attendance.checkIn, attendance.checkOut);
          eventType = 'CHECK_OUT';
          attendanceUpdated = true;
          note ||= `Mock camera check-out at ${payload.deviceLocation}.`;
        }
      }
    }

    if (!attendanceUpdated) {
      eventType = 'REJECTED';
      if (!note) note = `Mock recognition rejected because status is ${recognitionStatus.toLowerCase().replace(/_/g, ' ')}.`;
    }

    const faceEvent: FaceEvent = { id: nextId(db.faceEvents), employeeId: payload.employeeId, attendanceId: attendance?.id ?? null, deviceCode: payload.deviceCode, deviceLocation: payload.deviceLocation, capturedAt: payload.timestamp, eventType, recognitionStatus, confidence: payload.confidence, matchedLabel: eventType === 'REJECTED' ? payload.matchedLabel : matchedLabel, processingMs: processingTimeFromConfidence(payload.confidence), note };
    db.faceEvents.unshift(faceEvent);
    appendAudit(db, user, 'FACE_EVENT', faceEvent.id, 'MOCK_CAMERA_EVENT', `Mock camera ${eventType} for employee ${payload.employeeId}`, { employeeId: payload.employeeId, attendanceId: attendance?.id ?? null, workDate, eventType, recognitionStatus, confidence: payload.confidence, deviceCode: payload.deviceCode, deviceLocation: payload.deviceLocation, attendanceUpdated });
    await store.save();
    res.status(201).json({ attendance, faceEvent, attendanceUpdated });
  });

  return router;
}
