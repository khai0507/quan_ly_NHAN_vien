import { Database } from './types';

export const seedDatabase: Database = {
  users: [
    { id: 1, username: 'admin', password: '123456', fullName: 'System Admin', role: 'ADMIN', status: 'ACTIVE' },
    { id: 2, username: 'hr', password: '123456', fullName: 'Human Resources', role: 'HR', status: 'ACTIVE', employeeId: 1 },
    { id: 3, username: 'manager', password: '123456', fullName: 'IT Manager', role: 'MANAGER', status: 'ACTIVE', employeeId: 2 },
    { id: 4, username: 'employee', password: '123456', fullName: 'Nguyen Van A', role: 'EMPLOYEE', status: 'ACTIVE', employeeId: 3 },
    { id: 5, username: 'employee2', password: '123456', fullName: 'Tran Thi B', role: 'EMPLOYEE', status: 'ACTIVE', employeeId: 4 }
  ],
  departments: [
    { id: 1, code: 'HR', name: 'Human Resources', parentDepartmentId: null, status: 'ACTIVE' },
    { id: 2, code: 'IT', name: 'Information Technology', parentDepartmentId: null, status: 'ACTIVE' },
    { id: 3, code: 'OPS', name: 'Operations', parentDepartmentId: null, status: 'ACTIVE' },
    { id: 4, code: 'IT-FE', name: 'Frontend Team', parentDepartmentId: 2, status: 'ACTIVE' },
    { id: 5, code: 'IT-BE', name: 'Backend Team', parentDepartmentId: 2, status: 'ACTIVE' }
  ],
  employees: [
    { id: 1, code: 'EMP001', fullName: 'Human Resources', dob: '1995-01-15', hometown: 'Ha Noi', gender: 'FEMALE', email: 'hr@company.local', phone: '0900000001', departmentId: 1, position: 'HR Specialist', managerId: null, status: 'ACTIVE' },
    { id: 2, code: 'EMP002', fullName: 'IT Manager', dob: '1992-06-20', hometown: 'Da Nang', gender: 'MALE', email: 'manager@company.local', phone: '0900000002', departmentId: 2, position: 'Engineering Manager', managerId: null, status: 'ACTIVE' },
    { id: 3, code: 'EMP003', fullName: 'Nguyen Van A', dob: '1998-03-10', hometown: 'Hai Phong', gender: 'MALE', email: 'employee@company.local', phone: '0900000003', departmentId: 4, position: 'Frontend Developer', managerId: 2, status: 'ACTIVE' },
    { id: 4, code: 'EMP004', fullName: 'Tran Thi B', dob: '1997-09-05', hometown: 'Hue', gender: 'FEMALE', email: 'employee2@company.local', phone: '0900000004', departmentId: 5, position: 'Backend Developer', managerId: 2, status: 'ACTIVE' },
    { id: 5, code: 'EMP005', fullName: 'Le Van C', dob: '1994-11-22', hometown: 'Can Tho', gender: 'MALE', email: 'ops@company.local', phone: '0900000005', departmentId: 3, position: 'Operations Executive', managerId: null, status: 'ACTIVE' }
  ],
  shifts: [
    { id: 1, code: 'HC', name: 'Office Shift', startTime: '08:00', endTime: '17:00', lateGraceMinutes: 5 },
    { id: 2, code: 'MID', name: 'Mid Shift', startTime: '09:00', endTime: '18:00', lateGraceMinutes: 10 },
    { id: 3, code: 'OPS', name: 'Ops Shift', startTime: '07:30', endTime: '16:30', lateGraceMinutes: 5 }
  ],
  schedules: [
    { id: 1, employeeId: 3, shiftId: 1, workDate: '2026-04-01', note: 'Sprint feature work' },
    { id: 2, employeeId: 3, shiftId: 1, workDate: '2026-04-02', note: 'Sprint feature work' },
    { id: 3, employeeId: 3, shiftId: 1, workDate: '2026-04-03', note: 'Client demo prep' },
    { id: 4, employeeId: 4, shiftId: 2, workDate: '2026-04-01', note: 'API hardening' },
    { id: 5, employeeId: 4, shiftId: 2, workDate: '2026-04-02', note: 'API hardening' },
    { id: 6, employeeId: 4, shiftId: 2, workDate: '2026-04-03', note: 'Release support' },
    { id: 7, employeeId: 5, shiftId: 3, workDate: '2026-04-01', note: 'Morning ops coverage' },
    { id: 8, employeeId: 5, shiftId: 3, workDate: '2026-04-02', note: 'Morning ops coverage' }
  ],
  attendances: [
    { id: 1, employeeId: 3, workDate: '2026-04-01', checkIn: '08:01', checkOut: '17:10', status: 'ON_TIME', source: 'SELF_SERVICE' },
    { id: 2, employeeId: 3, workDate: '2026-04-02', checkIn: '08:12', checkOut: '17:02', status: 'LATE', source: 'SELF_SERVICE' },
    { id: 3, employeeId: 3, workDate: '2026-04-03', checkIn: '08:00', checkOut: null, status: 'INCOMPLETE', source: 'CAMERA_AI' },
    { id: 4, employeeId: 4, workDate: '2026-04-01', checkIn: '09:03', checkOut: '18:06', status: 'ON_TIME', source: 'MANUAL' },
    { id: 5, employeeId: 4, workDate: '2026-04-02', checkIn: '09:15', checkOut: '18:04', status: 'LATE', source: 'CAMERA_AI' },
    { id: 6, employeeId: 4, workDate: '2026-04-03', checkIn: null, checkOut: '18:11', status: 'INCOMPLETE', source: 'CAMERA_AI' },
    { id: 7, employeeId: 5, workDate: '2026-04-01', checkIn: '07:28', checkOut: '16:35', status: 'ON_TIME', source: 'SELF_SERVICE' },
    { id: 8, employeeId: 5, workDate: '2026-04-02', checkIn: '07:41', checkOut: '16:40', status: 'LATE', source: 'MANUAL' }
  ],
  requests: [
    { id: 1, employeeId: 3, type: 'LEAVE', title: 'One day leave', reason: 'Personal work', fromDate: '2026-04-08', toDate: '2026-04-08', status: 'SUBMITTED', createdBy: 'employee', reviewer: null },
    { id: 2, employeeId: 4, type: 'OT', title: 'Release support', reason: 'Need support for release night', fromDate: '2026-04-05', toDate: '2026-04-05', status: 'APPROVED', createdBy: 'employee2', reviewer: 'manager' },
    { id: 3, employeeId: 3, type: 'EXPLANATION', title: 'Giải trình quên checkout', reason: 'Quên thao tác checkout sau demo', fromDate: '2026-04-03', toDate: '2026-04-03', status: 'DRAFT', createdBy: 'employee', reviewer: null }
  ],
  auditLogs: [
    { id: 1, action: 'SEED_DATA', entity: 'SYSTEM', entityId: null, actor: 'system', actorRole: 'SYSTEM', createdAt: '2026-04-03T03:00:00.000Z', summary: 'Seed data created for Level 2 demo', metadata: { source: 'seed', driver: 'seed' } }
  ],
  faceEvents: [
    { id: 1, employeeId: 3, attendanceId: 3, deviceCode: 'CAM-IT-01', deviceLocation: 'IT Floor', capturedAt: '2026-04-03T01:00:00.000Z', eventType: 'CHECK_IN', recognitionStatus: 'MATCHED', confidence: 0.98, matchedLabel: 'Nguyen Van A', processingMs: 340, note: 'Auto matched for morning check-in' },
    { id: 2, employeeId: 4, attendanceId: 5, deviceCode: 'CAM-IT-02', deviceLocation: 'Backend Corner', capturedAt: '2026-04-02T02:15:00.000Z', eventType: 'CHECK_IN', recognitionStatus: 'MATCHED', confidence: 0.92, matchedLabel: 'Tran Thi B', processingMs: 410, note: 'Matched after second frame' },
    { id: 3, employeeId: 4, attendanceId: 6, deviceCode: 'CAM-IT-02', deviceLocation: 'Backend Corner', capturedAt: '2026-04-03T11:11:00.000Z', eventType: 'CHECK_OUT', recognitionStatus: 'MATCHED', confidence: 0.95, matchedLabel: 'Tran Thi B', processingMs: 380, note: 'Late exit captured by camera' }
  ],
  passwordResetSessions: [],
  refreshSessions: [],
  notifications: [
    { id: 1, title: 'Chốt công tháng 4', message: 'HR sẽ chốt công vào ngày 30/04, vui lòng hoàn tất đơn và giải trình trước 17:00.', scope: 'GLOBAL', departmentId: null, employeeId: null, createdBy: 'hr', createdAt: '2026-04-03T08:00:00.000Z', isReadByEmployeeIds: [3] },
    { id: 2, title: 'Demo khách hàng', message: 'Team Frontend chuẩn bị demo vào 15:00 tại phòng họp tầng 6.', scope: 'DEPARTMENT', departmentId: 4, employeeId: null, createdBy: 'manager', createdAt: '2026-04-03T05:00:00.000Z', isReadByEmployeeIds: [] }
  ],
  attendanceDevices: [
    { id: 1, code: 'CAM-IT-01', name: 'Camera IT Entrance', location: 'IT Floor', type: 'CAMERA', status: 'ACTIVE', lastSyncAt: '2026-04-03T01:00:00.000Z', note: 'Mock face device for FE team' },
    { id: 2, code: 'CAM-IT-02', name: 'Camera Backend Corner', location: 'Backend Corner', type: 'CAMERA', status: 'ACTIVE', lastSyncAt: '2026-04-03T11:11:00.000Z', note: 'Mock face device for BE team' },
    { id: 3, code: 'KIOSK-OPS-01', name: 'Ops Kiosk', location: 'Operations Gate', type: 'KIOSK', status: 'INACTIVE', lastSyncAt: null, note: 'Offline for maintenance' }
  ],
  qrAttendanceSessions: []
};

export function cloneSeedDatabase(): Database {
  return JSON.parse(JSON.stringify(seedDatabase)) as Database;
}
