import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { canManagerAssignDepartment } from '../access';
import { assert } from '../errors';
import { appendAudit, filterAuditLogsForUser, nextId, sanitizeAttendanceDeviceInput, sanitizeNotificationInput, validateAttendanceDeviceUniqueness, validateNotificationRelations } from '../logic';
import { AppStore } from '../types';
import { optionalString } from '../validation';

export function createAdminRouter(store: AppStore, jwtSecret: string) {
  const router = Router();

  router.get('/audit-logs', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), (req, res) => {
    const user = requireUser(req);
    const action = optionalString(req.query.action);
    const entity = optionalString(req.query.entity);
    const actor = optionalString(req.query.actor);
    const search = optionalString(req.query.search).toLowerCase();
    const limitRaw = optionalString(req.query.limit);
    const limit = limitRaw ? Math.max(1, Math.min(500, Number(limitRaw))) : 200;

    const filtered = filterAuditLogsForUser(store.get(), user).filter((log) => {
      if (action && log.action !== action) return false;
      if (entity && log.entity !== entity) return false;
      if (actor && log.actor !== actor) return false;
      if (!search) return true;
      const serializedMetadata = JSON.stringify(log.metadata).toLowerCase();
      return log.summary.toLowerCase().includes(search) || log.action.toLowerCase().includes(search) || log.entity.toLowerCase().includes(search) || log.actor.toLowerCase().includes(search) || serializedMetadata.includes(search);
    });

    res.json(filtered.slice(0, Number.isFinite(limit) ? limit : 200));
  });

  router.get('/notifications', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const visible = db.notifications.filter((notification) => {
      if (notification.scope === 'GLOBAL') return true;
      if (notification.scope === 'EMPLOYEE') return user.employeeId === notification.employeeId;
      if (notification.scope === 'DEPARTMENT') {
        const employee = db.employees.find((item) => item.id === user.employeeId);
        return employee?.departmentId === notification.departmentId;
      }
      return false;
    });
    res.json(visible);
  });

  router.post('/notifications', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeNotificationInput(req.body);
    validateNotificationRelations(db, payload);

    if (user.role === 'MANAGER') {
      assert(payload.scope !== 'GLOBAL', 403, 'Manager can only send notifications within their department scope.');
      if (payload.departmentId !== null) {
        assert(canManagerAssignDepartment(db, user, payload.departmentId), 403, 'Manager can only send department notifications inside their department scope.');
      }
      if (payload.employeeId !== null) {
        const employee = db.employees.find((item) => item.id === payload.employeeId);
        assert(employee && canManagerAssignDepartment(db, user, employee.departmentId), 403, 'Manager can only send notifications to employees in their department scope.');
      }
    }

    const notification = { id: nextId(db.notifications), ...payload, createdBy: user.username, createdAt: new Date().toISOString(), isReadByEmployeeIds: [] as number[] };
    db.notifications.unshift(notification);
    appendAudit(db, user, 'NOTIFICATION', notification.id, 'CREATE', `Created notification ${notification.title}`, notification);
    await store.save();
    res.status(201).json(notification);
  });

  router.patch('/notifications/:id/read', authGuard(jwtSecret), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const notification = db.notifications.find((item) => item.id === Number(req.params.id));
    assert(notification, 404, 'Notification not found.');
    const visibleToUser = notification.scope === 'GLOBAL'
      || (notification.scope === 'EMPLOYEE' && user.employeeId === notification.employeeId)
      || (notification.scope === 'DEPARTMENT' && db.employees.find((item) => item.id === user.employeeId)?.departmentId === notification.departmentId);
    assert(visibleToUser, 403, 'You cannot access this notification.');
    if (user.employeeId && !notification.isReadByEmployeeIds.includes(user.employeeId)) {
      notification.isReadByEmployeeIds.push(user.employeeId);
      await store.save();
    }
    res.json(notification);
  });

  router.delete('/notifications/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const notification = db.notifications.find((item) => item.id === Number(req.params.id));
    assert(notification, 404, 'Notification not found.');

    if (user.role === 'MANAGER') {
      assert(notification.createdBy === user.username, 403, 'Manager can only delete notifications created by themselves.');
    }

    db.notifications = db.notifications.filter((item) => item.id !== notification.id);
    appendAudit(db, user, 'NOTIFICATION', notification.id, 'DELETE', `Deleted notification ${notification.title}`, notification);
    await store.save();
    res.json({ success: true });
  });

  router.get('/attendance-devices', authGuard(jwtSecret), (_req, res) => {
    res.json(store.get().attendanceDevices);
  });

  router.post('/attendance-devices', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeAttendanceDeviceInput(req.body);
    validateAttendanceDeviceUniqueness(db, payload);
    const device = { id: nextId(db.attendanceDevices), ...payload };
    db.attendanceDevices.push(device);
    appendAudit(db, user, 'ATTENDANCE_DEVICE', device.id, 'CREATE', `Created attendance device ${device.code}`, device);
    await store.save();
    res.status(201).json(device);
  });

  router.put('/attendance-devices/:id', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const device = db.attendanceDevices.find((item) => item.id === Number(req.params.id));
    assert(device, 404, 'Attendance device not found.');
    const payload = sanitizeAttendanceDeviceInput(req.body);
    validateAttendanceDeviceUniqueness(db, payload, device.id);
    const before = { ...device };
    Object.assign(device, payload);
    appendAudit(db, user, 'ATTENDANCE_DEVICE', device.id, 'UPDATE', `Updated attendance device ${device.code}`, { before, after: device });
    await store.save();
    res.json(device);
  });

  router.delete('/attendance-devices/:id', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const device = db.attendanceDevices.find((item) => item.id === Number(req.params.id));
    assert(device, 404, 'Attendance device not found.');
    db.attendanceDevices = db.attendanceDevices.filter((item) => item.id !== device.id);
    appendAudit(db, user, 'ATTENDANCE_DEVICE', device.id, 'DELETE', `Deleted attendance device ${device.code}`, device);
    await store.save();
    res.json({ success: true });
  });

  router.post('/reset-seed', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const nextState = await store.reset();
    appendAudit(nextState, user, 'SYSTEM', null, 'RESET_SEED', 'Reset database to seed data', { driver: store.getStatus().activeDriver });
    await store.save();
    res.json({ success: true, store: store.getStatus() });
  });

  return router;
}
