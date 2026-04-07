import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { getAccessibleEmployeeIds, isAdminOrHr } from '../access';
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
import { AppStore, Attendance, FaceEvent, LeaveRequest, Schedule } from '../types';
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

  router.get('/attendances', authGuard(jwtSecret), (req, res) => {
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, requireUser(req));
    res.json(sortByIdDesc(db.attendances.filter((attendance) => employeeIds.includes(attendance.employeeId))));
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

    let attendance = db.attendances.find((item) => item.employeeId === employeeId && item.workDate === normalizedWorkDate);
    if (!attendance) {
      attendance = { id: nextId(db.attendances), employeeId, workDate: normalizedWorkDate, checkIn, checkOut: null, source: 'SELF_SERVICE', status: buildAttendanceStatus(db, employeeId, normalizedWorkDate, checkIn, null) };
      db.attendances.push(attendance);
    } else {
      assert(!attendance.checkIn, 409, 'Attendance already has a check-in. Use manager/HR manual update if correction is required.');
      if (attendance.checkOut) {
        assert(timeToMinutes(checkIn) <= timeToMinutes(attendance.checkOut), 400, 'checkIn must not be after the recorded checkOut.');
      }
      attendance.checkIn = checkIn;
      attendance.source = 'SELF_SERVICE';
      attendance.status = buildAttendanceStatus(db, employeeId, normalizedWorkDate, attendance.checkIn, attendance.checkOut);
    }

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
    const attendance = db.attendances.find((item) => item.employeeId === employeeId && item.workDate === normalizedWorkDate);
    assert(attendance, 404, 'No attendance found for this employee and workDate.');
    assert(attendance.checkIn, 409, 'You need to check in before checking out.');
    assert(!attendance.checkOut, 409, 'Attendance already has a check-out. Use manager/HR manual update if correction is required.');
    assert(timeToMinutes(attendance.checkIn) <= timeToMinutes(checkOut), 400, 'checkOut must not be before checkIn.');
    attendance.checkOut = checkOut;
    attendance.source = 'SELF_SERVICE';
    attendance.status = buildAttendanceStatus(db, employeeId, normalizedWorkDate, attendance.checkIn, attendance.checkOut);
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
