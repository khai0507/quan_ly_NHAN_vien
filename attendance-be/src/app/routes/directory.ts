import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { canManagerAssignDepartment, filterDepartments, getAccessibleEmployeeIds } from '../access';
import { assert } from '../errors';
import {
  appendAudit,
  ensureManagerCanHandleEmployee,
  nextId,
  sanitizeDepartmentInput,
  sanitizeEmployeeInput,
  sanitizeUserInput,
  summarizeEntityChange,
  validateDepartmentRelations,
  validateDepartmentUniqueness,
  ensureDepartmentCanChangeStatus,
  validateEmployeeRelations,
  validateShiftUniqueness,
  validateUserRelations,
  sanitizeShiftInput
} from '../logic';
import { sendAccountCreatedEmail } from '../mailer';
import { AppStore, Department, Employee, Shift, User } from '../types';
import { ensurePositiveInteger } from '../validation';

export function createDirectoryRouter(store: AppStore, jwtSecret: string) {
  const router = Router();

  router.get('/departments', authGuard(jwtSecret), (req, res) => {
    res.json(filterDepartments(store.get(), requireUser(req)));
  });

  router.post('/departments', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeDepartmentInput(req.body);
    validateDepartmentUniqueness(db, payload);
    validateDepartmentRelations(db, -1, payload.parentDepartmentId);
    const department: Department = { id: nextId(db.departments), ...payload, status: 'ACTIVE' };
    db.departments.push(department);
    appendAudit(db, user, 'DEPARTMENT', department.id, 'CREATE', `Created department ${department.name}`, department);
    await store.save();
    res.status(201).json(department);
  });

  router.put('/departments/:id', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const department = db.departments.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(department, 404, 'Department not found.');
    const payload = sanitizeDepartmentInput(req.body);
    validateDepartmentUniqueness(db, payload, department.id);
    validateDepartmentRelations(db, department.id, payload.parentDepartmentId);
    const before = { ...department };
    Object.assign(department, payload);
    appendAudit(db, user, 'DEPARTMENT', department.id, 'UPDATE', `Updated department ${department.name}`, summarizeEntityChange(before, department));
    await store.save();
    res.json(department);
  });

  router.patch('/departments/:id/status', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const department = db.departments.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(department, 404, 'Department not found.');

    const nextStatus = req.body.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (nextStatus === 'ACTIVE' && department.parentDepartmentId !== null) {
      const parentDepartment = db.departments.find((item) => item.id === department.parentDepartmentId);
      assert(parentDepartment?.status === 'ACTIVE', 409, 'Không thể kích hoạt lại khi phòng ban cha đang vô hiệu hóa.');
    }

    ensureDepartmentCanChangeStatus(db, department.id, nextStatus);

    const before = department.status;
    department.status = nextStatus;
    appendAudit(db, user, 'DEPARTMENT', department.id, 'STATUS', `Changed department ${department.name} to ${nextStatus}`, { before, after: nextStatus });
    await store.save();
    res.json(department);
  });

  router.get('/employees', authGuard(jwtSecret), (req, res) => {
    const db = store.get();
    const employeeIds = getAccessibleEmployeeIds(db, requireUser(req));
    res.json(db.employees.filter((employee) => employeeIds.includes(employee.id)));
  });

  router.post('/employees', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeEmployeeInput(req.body);
    validateEmployeeRelations(db, payload);
    if (user.role === 'MANAGER') {
      assert(canManagerAssignDepartment(db, user, payload.departmentId), 403, 'Manager can only add employees in own department.');
      assert(payload.managerId === null || payload.managerId === user.employeeId, 403, 'Manager can only assign themselves as manager.');
    }
    const employee: Employee = { id: nextId(db.employees), ...payload };
    db.employees.push(employee);
    appendAudit(db, user, 'EMPLOYEE', employee.id, 'CREATE', `Created employee ${employee.fullName}`, employee);
    await store.save();
    res.status(201).json(employee);
  });

  router.put('/employees/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employee = db.employees.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(employee, 404, 'Employee not found.');
    const payload = sanitizeEmployeeInput(req.body);
    validateEmployeeRelations(db, payload, employee.id);
    ensureManagerCanHandleEmployee(db, user, employee);
    if (user.role === 'MANAGER') {
      assert(canManagerAssignDepartment(db, user, payload.departmentId), 403, 'Manager can only keep employees in own department.');
      assert(payload.managerId === null || payload.managerId === user.employeeId, 403, 'Manager can only assign themselves as manager.');
    }
    const before = { ...employee };
    Object.assign(employee, payload);
    appendAudit(db, user, 'EMPLOYEE', employee.id, 'UPDATE', `Updated employee ${employee.fullName}`, summarizeEntityChange(before, employee));
    await store.save();
    res.json(employee);
  });

  router.delete('/employees/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employeeId = ensurePositiveInteger(req.params.id, 'id');
    const employee = db.employees.find((item) => item.id === employeeId);
    assert(employee, 404, 'Employee not found.');
    ensureManagerCanHandleEmployee(db, user, employee);
    assert(!db.users.some((item) => item.employeeId === employeeId), 409, 'Employee is linked to an account.');
    assert(!db.schedules.some((item) => item.employeeId === employeeId), 409, 'Employee still has schedules.');
    assert(!db.attendances.some((item) => item.employeeId === employeeId), 409, 'Employee still has attendances.');
    assert(!db.requests.some((item) => item.employeeId === employeeId), 409, 'Employee still has requests.');
    assert(!db.faceEvents.some((item) => item.employeeId === employeeId), 409, 'Employee still has face events.');
    assert(!db.notifications.some((item) => item.employeeId === employeeId), 409, 'Employee still receives notifications.');
    db.employees = db.employees.filter((item) => item.id !== employeeId);
    appendAudit(db, user, 'EMPLOYEE', employee.id, 'DELETE', `Deleted employee ${employee.fullName}`, employee);
    await store.save();
    res.json({ success: true });
  });

  router.get('/profile', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const employee = user.employeeId ? db.employees.find((item) => item.id === user.employeeId) ?? null : null;
    const department = employee ? db.departments.find((item) => item.id === employee.departmentId) ?? null : null;
    const account = db.users.find((item) => item.id === user.userId) ?? null;
    const schedules = employee ? db.schedules.filter((item) => item.employeeId === employee.id).sort((a, b) => a.workDate.localeCompare(b.workDate)) : [];
    const requests = employee ? db.requests.filter((item) => item.employeeId === employee.id) : [];
    res.json({ user, employee, department, account, schedules, requests });
  });

  router.get('/accounts', authGuard(jwtSecret, ['ADMIN']), (_req, res) => {
    const db = store.get();
    res.json(db.users.map((user) => ({ ...user, password: undefined })));
  });

  router.post('/accounts', authGuard(jwtSecret, ['ADMIN']), async (req, res) => {
    const actor = requireUser(req);
    const db = store.get();
    const payload = sanitizeUserInput(req.body);
    validateUserRelations(db, payload);
    const account: User = { id: nextId(db.users), username: payload.username, password: payload.password, fullName: payload.fullName, role: payload.role, status: payload.status, employeeId: payload.employeeId ?? undefined };
    db.users.push(account);

    const linkedEmployee = account.employeeId ? db.employees.find((item) => item.id === account.employeeId) ?? null : null;
    const mailResult = linkedEmployee?.email
      ? await sendAccountCreatedEmail({
          to: linkedEmployee.email,
          fullName: linkedEmployee.fullName || account.fullName,
          username: account.username,
          role: account.role
        })
      : { enabled: false, previewOnly: true, deliveryMode: 'disabled' as const, sent: false, failureReason: 'disabled' as const };

    appendAudit(db, actor, 'ACCOUNT', account.id, 'CREATE', `Created account ${account.username}`, {
      username: account.username,
      role: account.role,
      status: account.status,
      employeeId: account.employeeId ?? null,
      notificationEmail: linkedEmployee?.email ?? null,
      mailSent: mailResult.sent,
      mailDeliveryMode: mailResult.deliveryMode,
      mailFailureReason: mailResult.failureReason ?? null
    });
    await store.save();
    res.status(201).json({ ...account, password: undefined, mailResult });
  });

  router.put('/accounts/:id', authGuard(jwtSecret, ['ADMIN']), async (req, res) => {
    const actor = requireUser(req);
    const db = store.get();
    const account = db.users.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(account, 404, 'Account not found.');
    const payload = sanitizeUserInput({ ...account, ...req.body, password: req.body.password ?? account.password });
    validateUserRelations(db, payload, account.id);
    assert(!(actor.userId === account.id && payload.role !== 'ADMIN'), 409, 'Admin cannot remove their own admin role.');
    const before = { username: account.username, fullName: account.fullName, role: account.role, status: account.status, employeeId: account.employeeId ?? null };
    account.username = payload.username;
    account.password = payload.password;
    account.fullName = payload.fullName;
    account.role = payload.role;
    account.status = payload.status;
    account.employeeId = payload.employeeId ?? undefined;
    appendAudit(db, actor, 'ACCOUNT', account.id, 'UPDATE', `Updated account ${account.username}`, summarizeEntityChange(before, { username: account.username, fullName: account.fullName, role: account.role, status: account.status, employeeId: account.employeeId ?? null }));
    await store.save();
    res.json({ ...account, password: undefined });
  });

  router.patch('/accounts/:id/status', authGuard(jwtSecret, ['ADMIN']), async (req, res) => {
    const actor = requireUser(req);
    const db = store.get();
    const account = db.users.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(account, 404, 'Account not found.');
    const status = req.body.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    assert(!(actor.userId === account.id && status === 'INACTIVE'), 409, 'Admin cannot deactivate own account.');
    const before = account.status;
    account.status = status;
    appendAudit(db, actor, 'ACCOUNT', account.id, 'STATUS', `Changed account ${account.username} to ${status}`, { before, after: status });
    await store.save();
    res.json({ ...account, password: undefined });
  });

  router.get('/shifts', authGuard(jwtSecret), (_req, res) => {
    res.json(store.get().shifts);
  });

  router.post('/shifts', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const payload = sanitizeShiftInput(req.body);
    validateShiftUniqueness(db, payload);
    const shift: Shift = { id: nextId(db.shifts), ...payload };
    db.shifts.push(shift);
    appendAudit(db, user, 'SHIFT', shift.id, 'CREATE', `Created shift ${shift.name}`, shift);
    await store.save();
    res.status(201).json(shift);
  });

  router.put('/shifts/:id', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const shift = db.shifts.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(shift, 404, 'Shift not found.');
    const payload = sanitizeShiftInput(req.body);
    validateShiftUniqueness(db, payload, shift.id);
    const before = { ...shift };
    Object.assign(shift, payload);
    appendAudit(db, user, 'SHIFT', shift.id, 'UPDATE', `Updated shift ${shift.name}`, summarizeEntityChange(before, shift));
    await store.save();
    res.json(shift);
  });

  router.delete('/shifts/:id', authGuard(jwtSecret, ['ADMIN', 'HR']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const shiftId = ensurePositiveInteger(req.params.id, 'id');
    const shift = db.shifts.find((item) => item.id === shiftId);
    assert(shift, 404, 'Shift not found.');
    assert(!db.schedules.some((item) => item.shiftId === shiftId), 409, 'Shift still has schedules.');
    db.shifts = db.shifts.filter((item) => item.id !== shiftId);
    appendAudit(db, user, 'SHIFT', shift.id, 'DELETE', `Deleted shift ${shift.name}`, shift);
    await store.save();
    res.json({ success: true });
  });

  return router;
}
