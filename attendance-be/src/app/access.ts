import { AuthUser, Database, Department, Employee } from './types';

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values)];
}

export function getDepartmentDescendantIds(db: Database, rootDepartmentId: number | null | undefined): number[] {
  if (!rootDepartmentId) {
    return [];
  }

  const visited = new Set<number>();
  const queue = [rootDepartmentId];

  while (queue.length > 0) {
    const departmentId = queue.shift();
    if (!departmentId || visited.has(departmentId)) {
      continue;
    }

    visited.add(departmentId);
    for (const department of db.departments) {
      if (department.parentDepartmentId === departmentId && department.status === 'ACTIVE' && !visited.has(department.id)) {
        queue.push(department.id);
      }
    }
  }

  return [...visited];
}

export function isAdminOrHr(user: AuthUser): boolean {
  return user.role === 'ADMIN' || user.role === 'HR';
}

export function getEmployeeById(db: Database, employeeId: number | undefined): Employee | undefined {
  if (!employeeId) {
    return undefined;
  }
  return db.employees.find((employee) => employee.id === employeeId);
}

export function getDepartmentById(db: Database, departmentId: number | null): Department | undefined {
  if (!departmentId) {
    return undefined;
  }
  return db.departments.find((department) => department.id === departmentId);
}

export function getManagedEmployeeIds(db: Database, managerEmployeeId: number | undefined): number[] {
  if (!managerEmployeeId) {
    return [];
  }

  const visited = new Set<number>();
  const queue = [managerEmployeeId];

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId || visited.has(currentId)) {
      continue;
    }

    visited.add(currentId);
    for (const employee of db.employees) {
      if (employee.managerId === currentId && !visited.has(employee.id)) {
        queue.push(employee.id);
      }
    }
  }

  return [...visited];
}

export function getAccessibleEmployeeIds(db: Database, user: AuthUser): number[] {
  if (isAdminOrHr(user)) {
    return db.employees.map((employee) => employee.id);
  }

  if (user.role === 'MANAGER') {
    const managerEmployee = getEmployeeById(db, user.employeeId);
    const departmentIds = getDepartmentDescendantIds(db, managerEmployee?.departmentId);
    const employeeIds = db.employees
      .filter((employee) => departmentIds.includes(employee.departmentId))
      .map((employee) => employee.id);

    if (user.employeeId) {
      employeeIds.push(user.employeeId);
    }

    return uniqueNumbers(employeeIds);
  }

  return user.employeeId ? [user.employeeId] : [];
}

export function canAccessEmployee(db: Database, user: AuthUser, employeeId: number): boolean {
  return getAccessibleEmployeeIds(db, user).includes(employeeId);
}

export function filterDepartments(db: Database, user: AuthUser) {
  if (isAdminOrHr(user)) {
    return db.departments;
  }

  if (user.role === 'MANAGER') {
    const managerEmployee = getEmployeeById(db, user.employeeId);
    const departmentIds = getDepartmentDescendantIds(db, managerEmployee?.departmentId);
    return db.departments.filter((department) => departmentIds.includes(department.id));
  }

  const accessibleEmployees = db.employees.filter((employee) => canAccessEmployee(db, user, employee.id));
  const departmentIds = uniqueNumbers(accessibleEmployees.map((employee) => employee.departmentId));
  return db.departments.filter((department) => departmentIds.includes(department.id));
}

export function canManagerAssignDepartment(db: Database, user: AuthUser, departmentId: number): boolean {
  const managerEmployee = getEmployeeById(db, user.employeeId);
  const departmentIds = getDepartmentDescendantIds(db, managerEmployee?.departmentId);
  return departmentIds.includes(departmentId);
}
