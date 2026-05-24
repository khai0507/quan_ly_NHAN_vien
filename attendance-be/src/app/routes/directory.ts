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
import { createAccount, updateAccount } from '../accountService';
import { AppStore, Department, Employee, Shift } from '../types';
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

  router.post('/employees/bulk', authGuard(jwtSecret, ['ADMIN', 'HR', 'MANAGER']), async (req, res) => {
    const user = requireUser(req);
    const db = store.get();
    const items = req.body.items;
    assert(Array.isArray(items), 400, 'items must be an array.');
    assert(items.length > 0, 400, 'items array is empty.');
    assert(items.length <= 1000, 400, 'Cannot import more than 1000 items at once.');

    const tempEmployees: Employee[] = [];
    const errors: string[] = [];

    const batchCodes = new Set<string>();
    const batchEmails = new Set<string>();

    for (let idx = 0; idx < items.length; idx++) {
      const item = { ...items[idx] };
      const rowNum = idx + 2;
      try {
        if (item.departmentCode && !item.departmentId) {
          const deptCode = String(item.departmentCode).toUpperCase().trim();
          const dept = db.departments.find(d => d.code === deptCode);
          assert(dept, 400, `Không tìm thấy phòng ban với mã "${deptCode}".`);
          item.departmentId = dept.id;
        }

        if (item.managerCode && item.managerId === undefined) {
          const mCode = String(item.managerCode).toUpperCase().trim();
          const manager = db.employees.find(e => e.code === mCode);
          assert(manager, 400, `Không tìm thấy quản lý với mã nhân viên "${mCode}".`);
          item.managerId = manager.id;
        } else if (item.managerCode === '') {
          item.managerId = null;
        }

        const payload = sanitizeEmployeeInput(item);

        assert(!batchCodes.has(payload.code), 409, `Mã nhân viên "${payload.code}" bị trùng lặp trong file Excel.`);
        assert(!batchEmails.has(payload.email), 409, `Email "${payload.email}" bị trùng lặp trong file Excel.`);
        batchCodes.add(payload.code);
        batchEmails.add(payload.email);

        validateEmployeeRelations(db, payload);

        if (user.role === 'MANAGER') {
          assert(canManagerAssignDepartment(db, user, payload.departmentId), 403, `Quản lý không thể thêm nhân sự vào phòng ban khác phòng ban của mình.`);
          assert(payload.managerId === null || payload.managerId === user.employeeId, 403, `Quản lý chỉ có thể tự gán mình làm người quản lý trực tiếp.`);
        }

        const nextEmpId = nextId(db.employees) + tempEmployees.length;
        const employee: Employee = { id: nextEmpId, ...payload };
        tempEmployees.push(employee);
      } catch (err: any) {
        errors.push(`Dòng ${rowNum}: ${err.message || 'Lỗi không xác định'}`);
      }
    }

    if (errors.length > 0) {
      assert(false, 400, `Lỗi nhập Excel:\n${errors.join('\n')}`);
    }

    for (const emp of tempEmployees) {
      db.employees.push(emp);
    }

    appendAudit(db, user, 'EMPLOYEE', null, 'BULK_CREATE', `Imported ${tempEmployees.length} employees via Excel`, { count: tempEmployees.length });
    await store.save();
    res.status(201).json({ success: true, count: tempEmployees.length, items: tempEmployees });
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
    const payload = sanitizeUserInput(req.body, { requirePassword: true });
    validateUserRelations(db, payload);
    const { account, mailResult } = await createAccount(store, actor, payload);
    res.status(201).json({ ...account, password: undefined, mailResult });
  });

  router.put('/accounts/:id', authGuard(jwtSecret, ['ADMIN']), async (req, res) => {
    const actor = requireUser(req);
    const db = store.get();
    const account = db.users.find((item) => item.id === ensurePositiveInteger(req.params.id, 'id'));
    assert(account, 404, 'Account not found.');
    const payload = sanitizeUserInput({ ...account, ...req.body }, { requirePassword: false });
    validateUserRelations(db, payload, account.id);
    await updateAccount(store, actor, account, payload);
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
