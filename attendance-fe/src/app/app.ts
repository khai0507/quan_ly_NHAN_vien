import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import { downloadCsv, downloadXlsx, ExportSheet } from './export.helper';

import {
  AccountMutationResponse,
  Attendance,
  AttendanceDevice,
  AuditLog,
  CurrentUser,
  DailyAttendanceOverviewResponse,
  DashboardResponse,
  DemoAccount,
  Department,
  Employee,
  FaceEvent,
  LeaveRequest,
  LoginResponse,
  LogoutResponse,
  MonthlyAttendanceResponse,
  RefreshTokenResponse,
  Notification,
  ProfileResponse,
  QrAttendanceSession,
  Schedule,
  Shift,
  UserAccount
} from './models';

type TabKey = 'dashboard' | 'profile' | 'accounts' | 'employees' | 'departments' | 'shifts' | 'schedules' | 'attendance' | 'requests' | 'notifications' | 'reports' | 'camera' | 'devices' | 'audit' | 'forgot-password';
type ModalKey = 'account' | 'employee' | 'department' | 'shift' | 'schedule' | 'request' | 'notification' | 'device' | 'camera' | 'attendance';
type AttendanceAction = 'CHECK_IN' | 'CHECK_OUT';
type ExportFormat = 'csv' | 'xlsx';
type ToastTone = 'success' | 'error';
type ToastItem = { id: number; tone: ToastTone; message: string };
type DepartmentStatusConfirmState = { departmentId: number; departmentName: string; nextStatus: Department['status'] } | null;

type VisibleTab = { key: TabKey; label: string };
type ExportableTab = Exclude<TabKey, 'forgot-password'>;

@Component({
  selector: 'app-root',
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  private readonly http = inject(HttpClient);
  private readonly toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly apiBase = 'http://localhost:3000/api';
  private refreshInFlight: Promise<boolean> | null = null;

  protected readonly token = signal(localStorage.getItem('attendance_access_token') ?? localStorage.getItem('attendance_token') ?? '');
  protected readonly refreshToken = signal(localStorage.getItem('attendance_refresh_token') ?? '');
  protected readonly currentUser = signal<CurrentUser | null>(this.readJson('attendance_user'));
  protected readonly activeTab = signal<TabKey>('dashboard');
  protected readonly errorMessage = signal('');
  protected readonly successMessage = signal('');
  protected readonly loading = signal(false);
  protected readonly toasts = signal<ToastItem[]>([]);
  protected readonly dashboard = signal<DashboardResponse | null>(null);
  protected readonly profile = signal<ProfileResponse | null>(null);
  protected readonly departments = signal<Department[]>([]);
  protected readonly employees = signal<Employee[]>([]);
  protected readonly accounts = signal<UserAccount[]>([]);
  protected readonly shifts = signal<Shift[]>([]);
  protected readonly schedules = signal<Schedule[]>([]);
  protected readonly attendances = signal<Attendance[]>([]);
  protected readonly requests = signal<LeaveRequest[]>([]);
  protected readonly notifications = signal<Notification[]>([]);
  protected readonly auditLogs = signal<AuditLog[]>([]);
  protected readonly faceEvents = signal<FaceEvent[]>([]);
  protected readonly attendanceDevices = signal<AttendanceDevice[]>([]);
  protected readonly qrAttendanceSessions = signal<QrAttendanceSession[]>([]);
  protected readonly activeQrSession = signal<QrAttendanceSession | null>(null);
  protected readonly activeQrPayload = signal('');
  protected readonly activeQrImage = signal('');
  protected readonly dailyAttendanceOverview = signal<DailyAttendanceOverviewResponse | null>(null);
  protected readonly monthlySummary = signal<MonthlyAttendanceResponse | null>(null);
  protected readonly demoAccounts = signal<DemoAccount[]>(this.readJson('attendance_demo_accounts') ?? []);
  protected readonly selectedAuditLog = signal<AuditLog | null>(null);
  protected readonly selectedCameraEmployeeId = signal<number | null>(null);
  protected readonly pendingAccountPromptEmployee = signal<Employee | null>(null);
  protected readonly editingRequestId = signal<number | null>(null);
  protected readonly editingDepartmentId = signal<number | null>(null);
  protected readonly editingEmployeeId = signal<number | null>(null);
  protected readonly editingShiftId = signal<number | null>(null);
  protected readonly editingScheduleId = signal<number | null>(null);
  protected readonly editingDeviceId = signal<number | null>(null);
  protected readonly editingAttendanceId = signal<number | null>(null);
  protected readonly departmentStatusConfirm = signal<DepartmentStatusConfirmState>(null);

  protected readonly accountModalOpen = signal(false);
  protected readonly employeeModalOpen = signal(false);
  protected readonly departmentModalOpen = signal(false);
  protected readonly shiftModalOpen = signal(false);
  protected readonly scheduleModalOpen = signal(false);
  protected readonly requestModalOpen = signal(false);
  protected readonly notificationModalOpen = signal(false);
  protected readonly deviceModalOpen = signal(false);
  protected readonly cameraModalOpen = signal(false);
  protected readonly attendanceModalOpen = signal(false);
  protected readonly attendanceAction = signal<AttendanceAction>('CHECK_IN');

  protected readonly importModalOpen = signal(false);
  protected readonly importType = signal<'EMPLOYEES' | 'SCHEDULES' | null>(null);
  protected readonly importPreviewRows = signal<any[]>([]);
  protected readonly importPreviewColumns = signal<{ key: string; label: string }[]>([]);

  protected readonly loginForm = { username: 'admin', password: '123456' };
  protected readonly authScreen = signal<'login' | 'forgot-password'>('login');
  protected readonly forgotPasswordForm = { identifier: '' };
  protected readonly otpForm = { sessionId: 0, otpCode: '', resetToken: '', newPassword: '123456' };
  protected readonly forgotPasswordState = signal<{ step: 'request' | 'verify' | 'reset' | 'done'; delivery: string; mockOtp: string; expiresAt: string; deliveryMode: 'smtp' | 'disabled'; mailEnabled: boolean }>({ step: 'request', delivery: '', mockOtp: '', expiresAt: '', deliveryMode: 'disabled', mailEnabled: false });

  protected readonly departmentForm: Omit<Department, 'id'> = { code: '', name: '', parentDepartmentId: null, status: 'ACTIVE' };
  protected readonly employeeForm: Omit<Employee, 'id'> = { code: '', fullName: '', dob: '', hometown: '', gender: 'MALE', email: '', phone: '', departmentId: 1, position: '', managerId: null, status: 'ACTIVE' };
  protected readonly employeeFormErrors = signal<Record<string, string>>({});
  protected readonly accountForm = { username: '', password: '123456', fullName: '', role: 'EMPLOYEE', status: 'ACTIVE', employeeId: null as number | null, id: null as number | null };
  protected readonly shiftForm: Omit<Shift, 'id'> = { code: '', name: '', startTime: '08:00', endTime: '17:00', lateGraceMinutes: 5 };
  protected readonly scheduleForm: Omit<Schedule, 'id'> = { employeeId: 1, shiftId: 1, workDate: this.currentDate(), note: '' };
  protected scheduleAssignType: 'employee' | 'department' = 'employee';
  protected scheduleFormDepartmentId = 1;
  protected scheduleOverwriteExisting = true;
  protected readonly requestForm = { employeeId: 1, type: 'LEAVE', title: '', reason: '', fromDate: this.currentDate(), toDate: this.currentDate(), status: 'DRAFT' };
  protected readonly attendanceForm = { employeeId: 1, workDate: this.currentDate(), checkIn: '08:00', checkOut: '17:00', source: 'SELF_SERVICE' as Attendance['source'] };
  protected readonly attendanceFilter = { employeeId: null as number | null, status: '', keyword: '' };
  protected readonly operationalAttendanceFilter = { employeeId: null as number | null, status: '', keyword: '' };
  protected readonly reportFilter = { month: this.currentMonth(), employeeId: '' };
  protected readonly auditFilter = { action: '', entity: '', actor: '', search: '' };
  protected readonly cameraForm = { employeeId: 1, deviceCode: 'CAM-IT-01', deviceLocation: 'Main Entrance', timestamp: this.currentLocalDateTime(), recognitionStatus: 'MATCHED', confidence: 0.96, matchedLabel: '', note: '', preferredAction: 'AUTO' };
  protected readonly notificationForm = { title: '', message: '', scope: 'GLOBAL', departmentId: null as number | null, employeeId: null as number | null };
  protected readonly deviceForm = { code: '', name: '', location: '', type: 'CAMERA', status: 'ACTIVE', lastSyncAt: '', note: '' };
  protected readonly qrSessionForm = { title: '', workDate: this.currentDate(), shiftId: null as number | null, mode: 'CHECK_IN' as QrAttendanceSession['mode'], expiresAt: '', note: '' };
  protected readonly qrScanForm = { token: '' };

  protected readonly visibleTabs = computed(() => this.tabsForRole(this.currentUser()?.role));
  protected readonly selectedCameraEmployee = computed(() => this.employeeById(this.selectedCameraEmployeeId()));
  protected readonly mySchedules = computed(() => {
    const employeeId = this.currentUser()?.employeeId;
    return this.schedules().filter((item) => !employeeId || item.employeeId === employeeId).sort((a, b) => a.workDate.localeCompare(b.workDate));
  });
  protected readonly filteredAttendances = computed(() => {
    const employeeIdFilter = this.attendanceFilter.employeeId;
    const keyword = this.attendanceFilter.keyword.trim().toLowerCase();
    return this.attendances().filter((attendance) => {
      if (employeeIdFilter !== null && attendance.employeeId !== employeeIdFilter) return false;
      if (this.attendanceFilter.status && attendance.status !== this.attendanceFilter.status) return false;
      if (!keyword) return true;
      const employee = this.employeeById(attendance.employeeId);
      const haystack = [employee?.fullName, employee?.code, attendance.workDate, attendance.checkIn, attendance.checkOut, attendance.source, attendance.status].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
  });
  protected readonly attendanceSummary = computed(() => {
    const list = this.filteredAttendances();
    return {
      total: list.length,
      onTime: list.filter((item) => item.status === 'ON_TIME').length,
      late: list.filter((item) => item.status === 'LATE').length,
      incomplete: list.filter((item) => item.status === 'INCOMPLETE').length
    };
  });
  protected readonly isQrManager = computed(() => ['ADMIN', 'HR'].includes(this.currentUser()?.role ?? ''));
  protected readonly canUseQrAttendance = computed(() => !!this.currentUser()?.employeeId);
  protected readonly activeQrSessions = computed(() => this.qrAttendanceSessions().filter((item) => item.status === 'ACTIVE'));
  protected readonly todayAssignedSchedule = computed(() => {
    const employeeId = this.currentUser()?.employeeId;
    const today = this.currentDate();
    return this.schedules().find((item) => item.employeeId === employeeId && item.workDate === today) ?? null;
  });
  protected readonly activeCheckInSession = computed(() => this.findPreferredQrSession('CHECK_IN'));
  protected readonly activeCheckOutSession = computed(() => this.findPreferredQrSession('CHECK_OUT'));
  protected readonly todayAttendanceItems = computed(() => this.dailyAttendanceOverview()?.items ?? []);
  protected readonly todayQueueNotCheckedIn = computed(() => this.todayAttendanceItems().filter((item) => !item.checkedIn));
  protected readonly todayQueueNotCheckedOut = computed(() => this.todayAttendanceItems().filter((item) => item.checkedIn && !item.checkedOut));
  protected readonly todayQueueLate = computed(() => this.todayAttendanceItems().filter((item) => item.attendanceStatus === 'LATE'));
  protected readonly operationalAttendanceView = signal<'ALL' | 'NOT_CHECKED_IN' | 'NOT_CHECKED_OUT' | 'LATE'>('ALL');
  protected readonly visibleOperationalAttendanceItems = computed(() => {
    const mode = this.operationalAttendanceView();
    const employeeIdFilter = this.operationalAttendanceFilter.employeeId;
    const statusFilter = this.operationalAttendanceFilter.status;
    const keyword = this.operationalAttendanceFilter.keyword.trim().toLowerCase();

    let items = mode === 'NOT_CHECKED_IN'
      ? this.todayQueueNotCheckedIn()
      : mode === 'NOT_CHECKED_OUT'
        ? this.todayQueueNotCheckedOut()
        : mode === 'LATE'
          ? this.todayQueueLate()
          : this.todayAttendanceItems();

    return items.filter((item) => {
      if (employeeIdFilter !== null && item.employeeId !== employeeIdFilter) return false;
      if (statusFilter === 'NOT_CHECKED_IN' && item.attendanceState !== 'NOT_CHECKED_IN') return false;
      if (statusFilter === 'CHECKED_IN' && item.attendanceState !== 'CHECKED_IN') return false;
      if (statusFilter === 'CHECKED_OUT' && item.attendanceState !== 'CHECKED_OUT') return false;
      if (statusFilter === 'LATE' && item.attendanceStatus !== 'LATE') return false;
      if (!keyword) return true;
      const haystack = [item.employeeCode, item.employeeName, item.departmentName, item.shiftName, item.scheduledStart, item.scheduledEnd, item.checkIn, item.checkOut, item.attendanceStatus, item.attendanceState, item.source].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
  });
  protected readonly myTodayAttendance = computed(() => {
    const employeeId = this.currentUser()?.employeeId;
    if (!employeeId) return null;
    return this.todayAttendanceItems().find((item) => item.employeeId === employeeId) ?? null;
  });
  protected readonly canCheckInNow = computed(() => !!this.activeCheckInSession() && !this.myTodayAttendance()?.checkedIn);
  protected readonly canCheckOutNow = computed(() => !!this.activeCheckOutSession() && !!this.myTodayAttendance()?.checkedIn && !this.myTodayAttendance()?.checkedOut);
  protected readonly isAnyModalOpen = computed(() => [
    this.accountModalOpen(),
    this.employeeModalOpen(),
    this.departmentModalOpen(),
    this.shiftModalOpen(),
    this.scheduleModalOpen(),
    this.requestModalOpen(),
    this.notificationModalOpen(),
    this.deviceModalOpen(),
    this.cameraModalOpen(),
    this.attendanceModalOpen(),
    !!this.selectedAuditLog(),
    !!this.pendingAccountPromptEmployee()
  ].some(Boolean));

  constructor() {
    this.clearQrSessionForm();
    this.handleVneidMockCallback();
    this.ensureActiveTabAllowed();
    if (this.token()) {
      this.loadAll();
      return;
    }
    if (this.refreshToken()) {
      this.restoreSession();
    }
  }

  protected openForgotPassword() {
    this.authScreen.set('forgot-password');
    this.forgotPasswordState.set({ step: 'request', delivery: '', mockOtp: '', expiresAt: '', deliveryMode: 'disabled', mailEnabled: false });
    this.forgotPasswordForm.identifier = '';
    this.otpForm.sessionId = 0;
    this.otpForm.otpCode = '';
    this.otpForm.resetToken = '';
    this.otpForm.newPassword = '123456';
    this.clearMessages();
  }

  protected backToLogin() {
    this.authScreen.set('login');
    this.clearMessages();
  }

  protected async handleLoginVneId() {
    this.clearMessages();
    this.loading.set(true);

    try {
      const urlRedirect = await this.getUrlRedirect('Vneid_Test', 'Dev');
      const redirectUrl = urlRedirect?.data?.duongDan || urlRedirect?.duongDan || urlRedirect?.url;

      if (!redirectUrl) {
        throw new Error('Không lấy được đường dẫn đăng nhập VNeID.');
      }

      window.location.href = redirectUrl;
    } catch (error: any) {
      this.showError(error?.error?.message || error?.message || 'Đăng nhập VNeID thất bại.');
      this.loading.set(false);
    }
  }

  protected login() {
    this.clearMessages();
    this.loading.set(true);
    this.http.post<LoginResponse>(`${this.apiBase}/auth/login`, this.loginForm).subscribe({
      next: (response) => {
        this.authScreen.set('login');
        this.applyAuthSession(response, response.demoAccounts ?? []);
        this.showSuccess('Đăng nhập thành công.');
        this.loading.set(false);
        this.ensureActiveTabAllowed();
        this.loadAll();
      },
      error: (error) => {
        this.showError(error.error?.message || 'Đăng nhập thất bại.');
        this.loading.set(false);
      }
    });
  }

  private async getUrlRedirect(serviceCode: string, environment: string) {
    return firstValueFrom(this.http.post<any>(`${this.apiBase}/auth/vneid/url-redirect`, {
      serviceCode,
      environment
    }));
  }

  protected logout(allDevices = false) {
    const refreshToken = this.refreshToken();
    if (!refreshToken) {
      this.finishLogoutCleanup();
      return;
    }

    this.clearMessages();
    this.loading.set(true);
    this.http.post<LogoutResponse>(`${this.apiBase}/auth/logout`, { refreshToken, allDevices }, { headers: this.authHeaders() }).subscribe({
      next: (response) => {
        this.finishLogoutCleanup();
        this.showSuccess(response.allDevices ? 'Đã đăng xuất khỏi tất cả thiết bị.' : 'Đã đăng xuất khỏi thiết bị hiện tại.');
        this.loading.set(false);
      },
      error: (error) => {
        this.loading.set(false);
        if (this.isAuthTerminationError(error)) {
          this.finishLogoutCleanup();
          this.showError(this.resolveErrorMessage(error, 'Phiên đăng nhập không còn hợp lệ. Đã xóa phiên cục bộ.'));
          return;
        }
        this.showError(this.resolveErrorMessage(error, 'Đăng xuất thất bại. Phiên hiện tại vẫn được giữ nguyên.'));
      }
    });
  }

  protected selectTab(tab: TabKey) {
    const allowedTabs = this.tabsForRole(this.currentUser()?.role).map((item) => item.key);
    if (!allowedTabs.includes(tab)) return;
    this.activeTab.set(tab);
    this.closeAllModals();
    if (tab === 'reports') this.loadMonthlyReport();
    if (tab === 'camera') this.loadFaceEvents();
    if (tab === 'audit') this.loadAuditLogs();
    if (tab === 'profile') this.loadProfile();
    if (tab === 'accounts') this.loadAccounts();
    if (tab === 'notifications') this.loadNotifications();
    if (tab === 'devices') this.loadDevices();
  }

  protected openCreateModal(modal: ModalKey) {
    if (modal === 'account') this.clearAccountForm();
    if (modal === 'employee') this.clearEmployeeForm();
    if (modal === 'department') this.clearDepartmentForm();
    if (modal === 'shift') this.clearShiftForm();
    if (modal === 'schedule') this.clearScheduleForm();
    if (modal === 'request') this.clearRequestForm();
    if (modal === 'notification') this.clearNotificationForm();
    if (modal === 'device') this.clearDeviceForm();
    if (modal === 'camera') this.resetCameraForm();
    if (modal === 'attendance') this.prepareAttendanceModal('CHECK_IN');
    this.openModal(modal);
  }

  protected openEditAccount(account: UserAccount) { this.editAccount(account); this.openModal('account'); }
  protected openEditEmployee(employee: Employee) { this.editEmployee(employee); this.openModal('employee'); }
  protected openEditDepartment(department: Department) { this.editDepartment(department); this.openModal('department'); }
  protected openEditShift(shift: Shift) { this.editShift(shift); this.openModal('shift'); }
  protected openEditSchedule(schedule: Schedule) { this.editSchedule(schedule); this.openModal('schedule'); }
  protected openEditRequest(request: LeaveRequest) { this.startEditRequest(request); this.openModal('request'); }
  protected openEditDevice(device: AttendanceDevice) { this.editDevice(device); this.openModal('device'); }
  protected openAttendanceModal(action: AttendanceAction) { this.prepareAttendanceModal(action); this.openModal('attendance'); }
  protected openEditAttendance(attendance: Attendance) { this.editAttendance(attendance); this.openModal('attendance'); }

  protected closeModal(modal: ModalKey) {
    if (modal === 'account') { this.accountModalOpen.set(false); this.clearAccountForm(); }
    if (modal === 'employee') { this.employeeModalOpen.set(false); this.clearEmployeeForm(); }
    if (modal === 'department') { this.departmentModalOpen.set(false); this.clearDepartmentForm(); }
    if (modal === 'shift') { this.shiftModalOpen.set(false); this.clearShiftForm(); }
    if (modal === 'schedule') { this.scheduleModalOpen.set(false); this.clearScheduleForm(); }
    if (modal === 'request') { this.requestModalOpen.set(false); this.clearRequestForm(); }
    if (modal === 'notification') { this.notificationModalOpen.set(false); this.clearNotificationForm(); }
    if (modal === 'device') { this.deviceModalOpen.set(false); this.clearDeviceForm(); }
    if (modal === 'camera') { this.cameraModalOpen.set(false); this.resetCameraForm(); }
    if (modal === 'attendance') { this.attendanceModalOpen.set(false); this.clearAttendanceForm(); }
  }

  protected closeAllModals() {
    this.accountModalOpen.set(false);
    this.employeeModalOpen.set(false);
    this.departmentModalOpen.set(false);
    this.shiftModalOpen.set(false);
    this.scheduleModalOpen.set(false);
    this.requestModalOpen.set(false);
    this.notificationModalOpen.set(false);
    this.deviceModalOpen.set(false);
    this.cameraModalOpen.set(false);
    this.attendanceModalOpen.set(false);
    this.selectedAuditLog.set(null);
    this.pendingAccountPromptEmployee.set(null);
  }

  protected readonly activeDepartments = computed(() => this.departments().filter((department) => department.status === 'ACTIVE'));

  protected saveDepartment() {
    const done = () => {
      this.showSuccess(this.editingDepartmentId() ? 'Đã cập nhật phòng ban.' : 'Đã thêm phòng ban.');
      this.closeModal('department');
      this.loadDepartments();
      this.loadDashboard();
    };
    if (this.editingDepartmentId()) this.put(`/departments/${this.editingDepartmentId()}`, this.departmentForm, done); else this.post('/departments', this.departmentForm, done);
  }
  protected editDepartment(department: Department) { this.editingDepartmentId.set(department.id); this.departmentForm.code = department.code; this.departmentForm.name = department.name; this.departmentForm.parentDepartmentId = department.parentDepartmentId; this.departmentForm.status = department.status; }
  protected toggleDepartmentStatus(department: Department) {
    this.departmentStatusConfirm.set({
      departmentId: department.id,
      departmentName: department.name,
      nextStatus: department.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    });
  }
  protected cancelDepartmentStatusToggle() { this.departmentStatusConfirm.set(null); }
  protected confirmDepartmentStatusToggle() {
    const pending = this.departmentStatusConfirm();
    if (!pending) return;
    this.patch(`/departments/${pending.departmentId}/status`, { status: pending.nextStatus }, () => {
      this.showSuccess(pending.nextStatus === 'ACTIVE' ? 'Đã kích hoạt lại phòng ban.' : 'Đã vô hiệu hóa phòng ban.');
      this.departmentStatusConfirm.set(null);
      this.loadDepartments();
      this.loadDashboard();
      this.loadAuditLogs();
    });
  }
  protected departmentStatusConfirmTitle() { return this.departmentStatusConfirm()?.nextStatus === 'ACTIVE' ? 'Xác nhận kích hoạt lại phòng ban' : 'Xác nhận vô hiệu hóa phòng ban'; }
  protected departmentStatusConfirmMessage() {
    const pending = this.departmentStatusConfirm();
    if (!pending) return '';
    return pending.nextStatus === 'ACTIVE'
      ? `Bạn có chắc muốn kích hoạt lại phòng ban ${pending.departmentName}?`
      : `Bạn có chắc muốn vô hiệu hóa phòng ban ${pending.departmentName}?`;
  }
  protected departmentStatusConfirmActionLabel() { return this.departmentStatusConfirm()?.nextStatus === 'ACTIVE' ? 'Xác nhận kích hoạt lại' : 'Xác nhận vô hiệu hóa'; }
  protected clearDepartmentForm() { this.editingDepartmentId.set(null); this.departmentForm.code = ''; this.departmentForm.name = ''; this.departmentForm.parentDepartmentId = null; this.departmentForm.status = 'ACTIVE'; }

  protected saveEmployee() {
    if (!this.validateEmployeeForm()) {
      this.showError('Vui lòng kiểm tra lại các trường bắt buộc của nhân viên.');
      return;
    }

    const isEditing = !!this.editingEmployeeId();
    const done = (employee?: Employee) => {
      this.showSuccess(isEditing ? 'Đã cập nhật nhân viên.' : 'Đã thêm nhân viên.');
      this.closeModal('employee');
      this.loadEmployees();
      this.loadDashboard();
      this.loadProfile();

      if (!isEditing && employee) {
        this.pendingAccountPromptEmployee.set(employee);
      }
    };

    if (isEditing) this.put(`/employees/${this.editingEmployeeId()}`, this.employeeForm, () => done());
    else this.post<Employee>('/employees', this.employeeForm, (employee) => done(employee));
  }
  protected editEmployee(employee: Employee) { this.editingEmployeeId.set(employee.id); this.employeeForm.code = employee.code; this.employeeForm.fullName = employee.fullName; this.employeeForm.dob = employee.dob; this.employeeForm.hometown = employee.hometown; this.employeeForm.gender = employee.gender; this.employeeForm.email = employee.email; this.employeeForm.phone = employee.phone; this.employeeForm.departmentId = employee.departmentId; this.employeeForm.position = employee.position; this.employeeForm.managerId = employee.managerId; this.employeeForm.status = employee.status; this.employeeFormErrors.set({}); }
  protected deleteEmployee(id: number) { this.delete(`/employees/${id}`, () => { this.showSuccess('Đã xóa nhân viên.'); this.loadEmployees(); this.loadDashboard(); }); }
  protected clearEmployeeForm() { this.editingEmployeeId.set(null); this.employeeForm.code = ''; this.employeeForm.fullName = ''; this.employeeForm.dob = ''; this.employeeForm.hometown = ''; this.employeeForm.gender = 'MALE'; this.employeeForm.email = ''; this.employeeForm.phone = ''; this.employeeForm.position = ''; this.employeeForm.managerId = null; this.employeeForm.status = 'ACTIVE'; this.employeeForm.departmentId = this.activeDepartments()[0]?.id ?? this.departments()[0]?.id ?? 1; this.employeeFormErrors.set({}); }
  protected prefillAccountFormFromEmployee(employee: Employee) { this.clearAccountForm(); this.accountForm.employeeId = employee.id; this.accountForm.fullName = employee.fullName; this.accountForm.username = employee.email.trim().toLowerCase(); this.accountForm.role = 'EMPLOYEE'; }
  protected openAccountPromptForCreatedEmployee() {
    const employee = this.pendingAccountPromptEmployee();
    if (!employee) return;
    this.pendingAccountPromptEmployee.set(null);
    this.prefillAccountFormFromEmployee(employee);
    this.openModal('account');
  }
  protected dismissAccountPrompt() {
    this.pendingAccountPromptEmployee.set(null);
  }

  protected saveShift() {
    const done = () => {
      this.showSuccess(this.editingShiftId() ? 'Đã cập nhật ca làm việc.' : 'Đã thêm ca làm việc.');
      this.closeModal('shift');
      this.loadShifts();
      this.loadDashboard();
    };
    if (this.editingShiftId()) this.put(`/shifts/${this.editingShiftId()}`, this.shiftForm, done); else this.post('/shifts', this.shiftForm, done);
  }
  protected editShift(shift: Shift) { this.editingShiftId.set(shift.id); this.shiftForm.code = shift.code; this.shiftForm.name = shift.name; this.shiftForm.startTime = shift.startTime; this.shiftForm.endTime = shift.endTime; this.shiftForm.lateGraceMinutes = shift.lateGraceMinutes; }
  protected deleteShift(id: number) { this.delete(`/shifts/${id}`, () => { this.showSuccess('Đã xóa ca làm việc.'); this.loadShifts(); this.loadDashboard(); }); }
  protected clearShiftForm() { this.editingShiftId.set(null); this.shiftForm.code = ''; this.shiftForm.name = ''; this.shiftForm.startTime = '08:00'; this.shiftForm.endTime = '17:00'; this.shiftForm.lateGraceMinutes = 5; }

  protected saveSchedule() {
    const done = (res?: any) => {
      let msg = this.editingScheduleId() ? 'Đã cập nhật lịch làm việc.' : 'Đã gán lịch làm việc.';
      if (res && res.message) {
        msg = res.message;
      }
      this.showSuccess(msg);
      this.closeModal('schedule');
      this.loadSchedules();
      this.loadDashboard();
      this.loadProfile();
    };
    if (this.editingScheduleId()) {
      this.put(`/schedules/${this.editingScheduleId()}`, this.scheduleForm, done);
    } else {
      if (this.scheduleAssignType === 'employee') {
        this.post('/schedules', this.scheduleForm, done);
      } else {
        const payload = {
          departmentId: this.scheduleFormDepartmentId,
          shiftId: this.scheduleForm.shiftId,
          workDate: this.scheduleForm.workDate,
          note: this.scheduleForm.note,
          overwrite: this.scheduleOverwriteExisting
        };
        this.post('/schedules/department', payload, done);
      }
    }
  }
  protected editSchedule(schedule: Schedule) {
    this.editingScheduleId.set(schedule.id);
    this.scheduleForm.employeeId = schedule.employeeId;
    this.scheduleForm.shiftId = schedule.shiftId;
    this.scheduleForm.workDate = schedule.workDate;
    this.scheduleForm.note = schedule.note;
    this.scheduleAssignType = 'employee';
  }
  protected deleteSchedule(id: number) { this.delete(`/schedules/${id}`, () => { this.showSuccess('Đã xóa lịch làm việc.'); this.loadSchedules(); this.loadDashboard(); this.loadProfile(); }); }
  protected clearScheduleForm() {
    this.editingScheduleId.set(null);
    this.scheduleForm.employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1;
    this.scheduleForm.shiftId = this.shifts()[0]?.id ?? 1;
    this.scheduleForm.workDate = this.currentDate();
    this.scheduleForm.note = '';
    this.scheduleAssignType = 'employee';
    this.scheduleOverwriteExisting = true;
    this.scheduleFormDepartmentId = this.activeDepartments()[0]?.id ?? this.departments()[0]?.id ?? 1;
  }

  protected createOrUpdateRequest() {
    const onDone = () => {
      this.showSuccess(this.editingRequestId() ? 'Đã cập nhật đơn từ.' : 'Đã lưu đơn từ.');
      this.closeModal('request');
      this.loadRequests();
      this.loadDashboard();
      this.loadProfile();
    };
    if (this.editingRequestId()) this.put(`/requests/${this.editingRequestId()}`, this.requestForm, onDone); else this.post('/requests', this.requestForm, onDone);
  }
  protected submitRequest(id: number) { this.post(`/requests/${id}/submit`, {}, () => { this.showSuccess('Đã gửi đơn.'); this.loadRequests(); this.loadDashboard(); this.loadProfile(); }); }
  protected startEditRequest(request: LeaveRequest) { this.editingRequestId.set(request.id); this.requestForm.employeeId = request.employeeId; this.requestForm.type = request.type; this.requestForm.title = request.title; this.requestForm.reason = request.reason; this.requestForm.fromDate = request.fromDate; this.requestForm.toDate = request.toDate; this.requestForm.status = request.status; }
  protected deleteRequest(id: number) { this.delete(`/requests/${id}`, () => { this.showSuccess('Đã xóa đơn.'); this.loadRequests(); this.loadDashboard(); this.loadProfile(); }); }
  protected cancelRequestEdit() { this.closeModal('request'); }

  protected runAttendanceAction() {
    if (this.editingAttendanceId()) {
      this.put(`/attendances/${this.editingAttendanceId()}`, this.attendanceForm, () => {
        this.showSuccess('Đã cập nhật bản ghi chấm công.');
        this.closeModal('attendance');
        this.refreshAttendanceViews();
      });
      return;
    }

    if (this.attendanceAction() === 'CHECK_IN') {
      this.post('/attendances/check-in', this.attendanceForm, () => {
        this.showSuccess('Check-in thành công.');
        this.closeModal('attendance');
        this.refreshAttendanceViews();
      });
      return;
    }

    this.post('/attendances/check-out', this.attendanceForm, () => {
      this.showSuccess('Check-out thành công.');
      this.closeModal('attendance');
      this.refreshAttendanceViews();
    });
  }

  protected updateRequestStatus(id: number, status: string) { this.patch(`/requests/${id}/status`, { status }, () => { this.showSuccess(`Đã cập nhật trạng thái đơn thành ${status}.`); this.loadRequests(); this.loadDashboard(); this.loadAuditLogs(); }); }

  protected saveNotification() {
    this.post('/notifications', this.notificationForm, () => {
      this.showSuccess('Đã gửi thông báo mock.');
      this.closeModal('notification');
      this.loadNotifications();
      this.loadDashboard();
    });
  }
  protected markNotificationRead(id: number) { this.patch(`/notifications/${id}/read`, {}, () => { this.showSuccess('Đã đánh dấu thông báo đã đọc.'); this.loadNotifications(); }); }
  protected deleteNotification(id: number) { this.delete(`/notifications/${id}`, () => { this.showSuccess('Đã xóa thông báo.'); this.loadNotifications(); this.loadDashboard(); this.loadAuditLogs(); }); }

  protected saveDevice() {
    const done = () => {
      this.showSuccess(this.editingDeviceId() ? 'Đã cập nhật thiết bị.' : 'Đã thêm thiết bị.');
      this.closeModal('device');
      this.loadDevices();
      this.loadDashboard();
    };
    if (this.editingDeviceId()) this.put(`/attendance-devices/${this.editingDeviceId()}`, this.deviceForm, done); else this.post('/attendance-devices', this.deviceForm, done);
  }
  protected editDevice(device: AttendanceDevice) { this.editingDeviceId.set(device.id); this.deviceForm.code = device.code; this.deviceForm.name = device.name; this.deviceForm.location = device.location; this.deviceForm.type = device.type; this.deviceForm.status = device.status; this.deviceForm.lastSyncAt = this.toDateTimeLocal(device.lastSyncAt); this.deviceForm.note = device.note; }
  protected deleteDevice(id: number) { this.delete(`/attendance-devices/${id}`, () => { this.showSuccess('Đã xóa thiết bị.'); this.loadDevices(); this.loadDashboard(); this.loadAuditLogs(); }); }
  protected clearDeviceForm() { this.editingDeviceId.set(null); this.deviceForm.code = ''; this.deviceForm.name = ''; this.deviceForm.location = ''; this.deviceForm.type = 'CAMERA'; this.deviceForm.status = 'ACTIVE'; this.deviceForm.lastSyncAt = ''; this.deviceForm.note = ''; }

  protected createQrAttendanceSession() {
    const payload = {
      title: this.qrSessionForm.title,
      workDate: this.qrSessionForm.workDate,
      shiftId: this.qrSessionForm.shiftId,
      mode: this.qrSessionForm.mode,
      expiresAt: this.qrSessionForm.expiresAt ? new Date(this.qrSessionForm.expiresAt).toISOString() : null,
      note: this.qrSessionForm.note
    };
    this.post<QrAttendanceSession & { qrPayload: string }>('/qr-attendance-sessions', payload, async (response) => {
      this.showSuccess('Đã tạo phiên QR chấm công.');
      await this.activateQrSession(response, response.qrPayload);
      this.loadQrAttendanceSessions();
      this.loadAuditLogs();
    });
  }

  protected async showQrSession(session: QrAttendanceSession) {
    await this.activateQrSession(session, JSON.stringify({ type: 'ATTENDANCE_QR', token: session.token }));
  }

  protected closeQrAttendanceSession(session: QrAttendanceSession) {
    this.patch(`/qr-attendance-sessions/${session.id}/close`, {}, () => {
      this.showSuccess('Đã đóng phiên QR.');
      if (this.activeQrSession()?.id === session.id) {
        this.activeQrSession.set(null);
        this.activeQrPayload.set('');
        this.activeQrImage.set('');
      }
      this.loadQrAttendanceSessions();
      this.loadAuditLogs();
    });
  }

  protected submitQrAttendance() {
    this.post<{ attendance: Attendance; session: QrAttendanceSession }>('/qr-attendance-sessions/scan', this.qrScanForm, (response) => {
      this.showSuccess(`Quét QR ${response.session.mode === 'CHECK_IN' ? 'check-in' : 'check-out'} thành công.`);
      this.qrScanForm.token = '';
      this.refreshAttendanceViews();
      this.loadQrAttendanceSessions();
    });
  }

  protected useQrSession(session: QrAttendanceSession | null, fallbackMessage: string) {
    if (!session) {
      this.showError(fallbackMessage);
      return;
    }
    this.qrScanForm.token = session.token;
    this.submitQrAttendance();
  }

  protected quickCheckInWithActiveQr() {
    this.useQrSession(this.activeCheckInSession(), 'Hiện chưa có QR check-in đang hoạt động.');
  }

  protected quickCheckOutWithActiveQr() {
    this.useQrSession(this.activeCheckOutSession(), 'Hiện chưa có QR check-out đang hoạt động.');
  }

  protected saveAccount() {
    const done = (response?: AccountMutationResponse) => {
      const baseMessage = this.accountForm.id ? 'Đã cập nhật tài khoản.' : 'Đã tạo tài khoản.';
      const mailResult = response?.mailResult;

      if (!this.accountForm.id && mailResult && !mailResult.sent) {
        const mailMessage = mailResult.failureReason === 'not_configured'
          ? ' Email chưa gửi được vì SMTP/mail chưa cấu hình đủ.'
          : mailResult.failureReason === 'send_failed'
            ? ' Email thông báo chưa gửi được, vui lòng kiểm tra cấu hình/mail server.'
            : ' Email thông báo chưa được gửi vì mail đang tắt.';
        this.showSuccess(`${baseMessage}${mailMessage}`);
      } else if (!this.accountForm.id && mailResult?.sent) {
        this.showSuccess(`${baseMessage} Email thông báo đã được gửi cho nhân viên.`);
      } else {
        this.showSuccess(baseMessage);
      }

      this.closeModal('account');
      this.loadAccounts();
      this.loadDashboard();
    };
    if (this.accountForm.id) this.put(`/accounts/${this.accountForm.id}`, this.accountForm, done); else this.post<AccountMutationResponse>('/accounts', this.accountForm, done);
  }
  protected editAccount(account: UserAccount) { this.accountForm.id = account.id; this.accountForm.username = account.username; this.accountForm.fullName = account.fullName; this.accountForm.role = account.role; this.accountForm.status = account.status; this.accountForm.employeeId = account.employeeId ?? null; this.accountForm.password = '123456'; }
  protected clearAccountForm() { this.accountForm.id = null; this.accountForm.username = ''; this.accountForm.fullName = ''; this.accountForm.role = 'EMPLOYEE'; this.accountForm.status = 'ACTIVE'; this.accountForm.employeeId = null; this.accountForm.password = '123456'; }
  protected toggleAccountStatus(account: UserAccount) { const nextStatus = account.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'; this.patch(`/accounts/${account.id}/status`, { status: nextStatus }, () => { this.showSuccess(`Đã chuyển trạng thái tài khoản sang ${nextStatus}.`); this.loadAccounts(); }); }

  protected requestResetOtp() { this.clearMessages(); this.http.post<{ sessionId: number; deliveryTargetMasked: string; expiresAt: string; mockOtp?: string; deliveryMode?: 'smtp' | 'disabled'; mailEnabled?: boolean }>(`${this.apiBase}/auth/forgot-password`, this.forgotPasswordForm).subscribe({ next: (response) => { const mailEnabled = response.mailEnabled ?? response.deliveryMode === 'smtp'; const mockOtp = mailEnabled ? '' : (response.mockOtp ?? ''); this.otpForm.sessionId = response.sessionId; this.otpForm.otpCode = ''; this.otpForm.resetToken = ''; this.forgotPasswordState.set({ step: 'verify', delivery: response.deliveryTargetMasked, mockOtp, expiresAt: response.expiresAt, deliveryMode: response.deliveryMode ?? 'disabled', mailEnabled }); this.showSuccess(mailEnabled ? 'Đã gửi mã OTP về email đã đăng ký.' : (mockOtp ? 'Không có email nhận OTP thật, đang hiển thị OTP tạm trên màn hình để test.' : 'Chưa gửi được OTP qua email thật.')); }, error: (error) => this.showError(error.error?.message || 'Không gửi được mã xác nhận.') }); }
  protected verifyOtp() { this.clearMessages(); this.http.post<{ resetToken: string }>(`${this.apiBase}/auth/verify-reset-otp`, { sessionId: this.otpForm.sessionId, otpCode: this.otpForm.otpCode }).subscribe({ next: (response) => { this.otpForm.resetToken = response.resetToken; this.forgotPasswordState.update((state) => ({ ...state, step: 'reset' })); this.showSuccess('Xác thực OTP thành công. Mời nhập mật khẩu mới.'); }, error: (error) => this.showError(error.error?.message || 'OTP không hợp lệ.') }); }
  protected resetPassword() { this.clearMessages(); this.http.post(`${this.apiBase}/auth/reset-password`, { resetToken: this.otpForm.resetToken, newPassword: this.otpForm.newPassword }).subscribe({ next: () => { this.forgotPasswordState.update((state) => ({ ...state, step: 'done' })); this.showSuccess('Đặt lại mật khẩu thành công. Bạn có thể đăng nhập lại.'); }, error: (error) => this.showError(error.error?.message || 'Đặt lại mật khẩu thất bại.') }); }

  protected loadMonthlyReport() { const employeeIdQuery = this.reportFilter.employeeId ? `&employeeId=${this.reportFilter.employeeId}` : ''; this.get<MonthlyAttendanceResponse>(`/reports/monthly-attendance?month=${this.reportFilter.month}${employeeIdQuery}`, (data) => this.monthlySummary.set(data)); }
  protected exportMonthlyCsv() { const employeeIdQuery = this.reportFilter.employeeId ? `&employeeId=${this.reportFilter.employeeId}` : ''; this.http.get(`${this.apiBase}/reports/monthly-attendance?month=${this.reportFilter.month}${employeeIdQuery}&format=csv`, { headers: this.authHeaders(), responseType: 'blob' }).subscribe({ next: (blob) => { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `monthly-attendance-${this.reportFilter.month}.csv`; link.click(); URL.revokeObjectURL(url); this.showSuccess('Đã xuất báo cáo CSV.'); }, error: (error) => this.showError(error.error?.message || 'Xuất CSV thất bại.') }); }
  protected exportTabData(tab: ExportableTab, format: ExportFormat) {
    if (tab === 'reports' && format === 'csv') {
      this.exportMonthlyCsv();
      return;
    }

    const payload = this.buildExportPayload(tab);
    if (!payload || !payload.sheets.some((sheet) => sheet.rows.length > 0)) {
      this.showError('Không có dữ liệu để xuất.');
      return;
    }

    if (format === 'csv') downloadCsv(payload.fileName, payload.sheets);
    else downloadXlsx(payload.fileName, payload.sheets);

    this.showSuccess(format === 'csv' ? 'Đã xuất CSV.' : 'Đã xuất Excel.');
  }
  protected loadAuditLogs() { const params = new URLSearchParams(); if (this.auditFilter.action) params.set('action', this.auditFilter.action); if (this.auditFilter.entity) params.set('entity', this.auditFilter.entity); if (this.auditFilter.actor) params.set('actor', this.auditFilter.actor); if (this.auditFilter.search) params.set('search', this.auditFilter.search); this.get<AuditLog[]>(`/audit-logs?${params.toString()}`, (data) => this.auditLogs.set(data), false); }
  protected openAuditDetail(log: AuditLog) { this.selectedAuditLog.set(log); }
  protected closeAuditDetail() { this.selectedAuditLog.set(null); }
  protected updateSelectedCameraEmployee(value: string | number | null) {
    this.selectedCameraEmployeeId.set(value === '' || value === null ? null : Number(value));
    this.loadFaceEvents();
  }

  protected runMockCamera() {
    this.clearMessages();
    this.http.post<{ attendance: Attendance | null; faceEvent: FaceEvent; attendanceUpdated: boolean }>(`${this.apiBase}/attendance-events/mock-camera`, this.cameraForm, { headers: this.authHeaders() }).subscribe({
      next: (response) => {
        this.showSuccess(`Đã tạo lượt quét mô phỏng ${response.faceEvent.eventType} (${response.faceEvent.recognitionStatus}).`);
        this.selectedCameraEmployeeId.set(response.faceEvent.employeeId);
        this.closeModal('camera');
        this.loadAttendances();
        this.loadFaceEvents();
        this.loadDashboard();
        this.loadMonthlyReport();
        this.loadAuditLogs();
        this.loadDevices();
      },
      error: (error) => this.showError(error.error?.message || 'Không tạo được lượt quét QR mô phỏng.')
    });
  }

  protected resetSeed() { this.http.post<{ message: string }>(`${this.apiBase}/reset-seed`, {}, { headers: this.authHeaders() }).subscribe({ next: () => { this.showSuccess('Đã reset dữ liệu mẫu.'); this.loadAll(); }, error: (error) => { this.showError(error.error?.message || 'Reset dữ liệu thất bại.'); } }); }

  protected triggerExcelImport(type: 'EMPLOYEES' | 'SCHEDULES', event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    const reader = new FileReader();
    reader.onload = (e: any) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { defval: '' });

        if (rawRows.length === 0) {
          this.showError('File Excel không có dữ liệu.');
          input.value = '';
          return;
        }

        const normalizedRows: any[] = [];
        if (type === 'EMPLOYEES') {
          this.importPreviewColumns.set([
            { key: 'code', label: 'Mã NV' },
            { key: 'fullName', label: 'Họ tên' },
            { key: 'dob', label: 'Ngày sinh' },
            { key: 'hometown', label: 'Quê quán' },
            { key: 'gender', label: 'Giới tính' },
            { key: 'email', label: 'Email' },
            { key: 'phone', label: 'Điện thoại' },
            { key: 'departmentCode', label: 'Mã PB' },
            { key: 'position', label: 'Chức vụ' },
            { key: 'managerCode', label: 'Mã QL' }
          ]);

          rawRows.forEach((row) => {
            const code = String(row['Mã nhân viên'] || row['Mã NV'] || row['Employee Code'] || row['code'] || '').trim();
            const fullName = String(row['Họ tên'] || row['Họ và tên'] || row['Full Name'] || row['fullName'] || '').trim();
            const dob = String(row['Ngày sinh'] || row['Date of Birth'] || row['dob'] || '').trim();
            const hometown = String(row['Quê quán'] || row['Hometown'] || row['hometown'] || '').trim();
            const gender = String(row['Giới tính'] || row['Gender'] || row['gender'] || 'MALE').toUpperCase().trim();
            const email = String(row['Email'] || row['email'] || '').trim();
            const phone = String(row['Điện thoại'] || row['SĐT'] || row['Phone'] || row['phone'] || '').trim();
            const departmentCode = String(row['Mã phòng ban'] || row['Mã PB'] || row['Department Code'] || row['departmentCode'] || '').trim();
            const position = String(row['Chức vụ'] || row['Position'] || row['position'] || '').trim();
            const managerCode = String(row['Mã người quản lý'] || row['Mã QL'] || row['Manager Code'] || row['managerCode'] || '').trim();

            if (code || fullName || email) {
              normalizedRows.push({ code, fullName, dob, hometown, gender, email, phone, departmentCode, position, managerCode });
            }
          });
        } else {
          this.importPreviewColumns.set([
            { key: 'employeeCode', label: 'Mã NV' },
            { key: 'shiftCode', label: 'Mã ca' },
            { key: 'workDate', label: 'Ngày làm' },
            { key: 'note', label: 'Ghi chú' }
          ]);

          rawRows.forEach((row) => {
            const employeeCode = String(row['Mã nhân viên'] || row['Mã NV'] || row['Employee Code'] || row['employeeCode'] || '').trim();
            const shiftCode = String(row['Mã ca'] || row['Shift Code'] || row['shiftCode'] || '').trim();
            const workDate = String(row['Ngày làm việc'] || row['Ngày làm'] || row['Work Date'] || row['workDate'] || '').trim();
            const note = String(row['Ghi chú'] || row['Note'] || row['note'] || '').trim();

            if (employeeCode || shiftCode || workDate) {
              normalizedRows.push({ employeeCode, shiftCode, workDate, note });
            }
          });
        }

        if (normalizedRows.length === 0) {
          this.showError('Không nhận dạng được cột thông tin phù hợp trong file Excel.');
          input.value = '';
          return;
        }

        this.importType.set(type);
        this.importPreviewRows.set(normalizedRows);
        this.importModalOpen.set(true);
      } catch (err: any) {
        this.showError(`Lỗi đọc file: ${err.message || err}`);
      }
      input.value = '';
    };
    reader.readAsArrayBuffer(file);
  }

  protected executeImport() {
    const type = this.importType();
    const rows = this.importPreviewRows();
    if (!type || rows.length === 0) return;

    this.loading.set(true);
    const url = type === 'EMPLOYEES' ? '/employees/bulk' : '/schedules/bulk';
    this.http.post<any>(`${this.apiBase}${url}`, { items: rows }, { headers: this.authHeaders() }).subscribe({
      next: (res) => {
        this.showSuccess(`Nhập Excel thành công! Đã thêm ${res.count} bản ghi.`);
        this.closeImportModal();
        this.loading.set(false);
        this.loadAll();
      },
      error: (err) => {
        this.showError(err.error?.message || 'Lỗi xảy ra trong quá trình nhập dữ liệu.');
        this.loading.set(false);
      }
    });
  }

  protected closeImportModal() {
    this.importModalOpen.set(false);
    this.importPreviewRows.set([]);
    this.importType.set(null);
  }

  protected downloadImportTemplate(type: 'EMPLOYEES' | 'SCHEDULES') {
    const workbook = XLSX.utils.book_new();
    let worksheet: XLSX.WorkSheet;
    let fileName = '';

    if (type === 'EMPLOYEES') {
      fileName = 'mau-import-nhan-vien.xlsx';
      const headers = [
        ['Mã nhân viên', 'Họ tên', 'Ngày sinh', 'Quê quán', 'Giới tính', 'Email', 'Điện thoại', 'Mã phòng ban', 'Chức vụ', 'Mã người quản lý'],
        ['EMP006', 'Nguyen Van Test', '1995-10-15', 'Ha Noi', 'MALE', 'test@company.local', '0901234567', 'IT-FE', 'Frontend Developer', 'EMP002']
      ];
      worksheet = XLSX.utils.aoa_to_sheet(headers);
    } else {
      fileName = 'mau-import-lich-lam-viec.xlsx';
      const headers = [
        ['Mã nhân viên', 'Mã ca', 'Ngày làm việc', 'Ghi chú'],
        ['EMP003', 'HC', this.currentDate(), 'Phân ca hành chính'],
        ['EMP004', 'MID', this.currentDate(), 'Phân ca chiều']
      ];
      worksheet = XLSX.utils.aoa_to_sheet(headers);
    }

    XLSX.utils.book_append_sheet(workbook, worksheet, 'Template');
    XLSX.writeFile(workbook, fileName);
    this.showSuccess(`Đã tải file mẫu: ${fileName}`);
  }

  protected attendanceStatusLabel(status: Attendance['status']) {
    return status === 'ON_TIME' ? 'Đúng giờ' : status === 'LATE' ? 'Đi muộn' : 'Thiếu dữ liệu';
  }
  protected myAttendanceStateLabel() {
    const item = this.myTodayAttendance();
    if (!item) return 'Hôm nay bạn chưa check-in';
    if (!item.checkedIn) return 'Hôm nay bạn chưa check-in';
    if (!item.checkedOut) return 'Bạn đã check-in, đang chờ check-out';
    return 'Bạn đã hoàn tất công hôm nay';
  }

  protected qrActionHint() {
    if (this.canCheckInNow()) return 'Đang trong khung check-in. Bạn có thể chấm công vào ngay.';
    if (this.myTodayAttendance()?.checkedIn && !this.canCheckOutNow()) return 'Bạn đã check-in. QR check-out sẽ hiện khi tới giờ ra ca.';
    if (this.canCheckOutNow()) return 'Đã tới khung check-out. Bạn có thể chấm công ra.';
    return 'Hiện chưa có thao tác nào cần thực hiện.';
  }
  protected overviewAttendanceStateLabel(state: 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'CHECKED_OUT') {
    return state === 'NOT_CHECKED_IN' ? 'Chưa check-in' : state === 'CHECKED_IN' ? 'Đã check-in' : 'Đã check-out';
  }
  protected setOperationalAttendanceView(view: 'ALL' | 'NOT_CHECKED_IN' | 'NOT_CHECKED_OUT' | 'LATE') {
    this.operationalAttendanceView.set(view);
  }
  protected attendanceStatusClass(status: Attendance['status']) {
    return status === 'ON_TIME' ? 'badge success' : status === 'LATE' ? 'badge warning' : 'badge danger';
  }
  protected attendanceSourceLabel(source: Attendance['source']) {
    return source === 'SELF_SERVICE' ? 'Tự chấm công' : source === 'CAMERA_AI' ? 'Quét QR / kiosk' : source === 'QR_CODE' ? 'QR Code' : 'Điều chỉnh tay';
  }
  protected canManageAttendance() { return this.currentUser()?.role !== 'EMPLOYEE'; }
  protected qrSessionModeLabel(mode: QrAttendanceSession['mode']) { return mode === 'CHECK_IN' ? 'Check-in' : 'Check-out'; }
  protected qrSessionStatusLabel(status: QrAttendanceSession['status']) { return status === 'ACTIVE' ? 'Đang hoạt động' : status === 'EXPIRED' ? 'Hết hạn' : 'Đã đóng'; }
  protected qrSessionShiftLabel(session: QrAttendanceSession) { return session.shiftName || (session.shiftId ? this.shiftName(session.shiftId) : 'Chưa gắn ca'); }
  protected qrSessionTimeRange(session: QrAttendanceSession) {
    if (!session.shiftStartTime || !session.shiftEndTime) return 'Chưa có giờ ca';
    return `${session.shiftStartTime} - ${session.shiftEndTime}`;
  }
  protected qrSessionAppliesToMine(session: QrAttendanceSession) {
    const schedule = this.todayAssignedSchedule();
    return !!schedule && session.workDate === schedule.workDate && session.shiftId === schedule.shiftId;
  }
  protected shouldSuggestExplanation(attendance: Attendance) {
    return attendance.status === 'INCOMPLETE' || attendance.status === 'LATE';
  }
  protected hasExplanationRequest(attendance: Attendance) {
    return this.requests().some((request) => request.employeeId === attendance.employeeId && request.type === 'EXPLANATION' && request.fromDate <= attendance.workDate && request.toDate >= attendance.workDate && request.status !== 'REJECTED');
  }
  protected explainAttendance(attendance: Attendance) {
    this.clearRequestForm();
    this.requestForm.employeeId = attendance.employeeId;
    this.requestForm.type = 'EXPLANATION';
    this.requestForm.fromDate = attendance.workDate;
    this.requestForm.toDate = attendance.workDate;
    this.requestForm.title = attendance.status === 'LATE' ? `Giải trình đi muộn ngày ${attendance.workDate}` : `Giải trình chấm công thiếu ngày ${attendance.workDate}`;
    this.requestForm.reason = attendance.status === 'LATE'
      ? `Đi muộn ngày ${attendance.workDate}. Vui lòng bổ sung nguyên nhân và xác nhận của quản lý nếu cần.`
      : `Bản ghi chấm công ngày ${attendance.workDate} đang thiếu giờ vào hoặc giờ ra. Vui lòng giải trình nguyên nhân và đề xuất xử lý.`;
    this.openModal('request');
  }
  protected employeeName(employeeId: number) { return this.employeeById(employeeId)?.fullName ?? `#${employeeId}`; }
  protected departmentName(departmentId: number | null) { return this.departments().find((item) => item.id === departmentId)?.name ?? '-'; }
  protected tabLabel(tab: TabKey) { return this.visibleTabs().find((item) => item.key === tab)?.label ?? 'Tổng quan'; }
  protected tabDescription(tab: TabKey) {
    const descriptions: Record<TabKey, string> = {
      dashboard: 'Nhìn nhanh số liệu và hoạt động mới.',
      profile: 'Hồ sơ, lịch làm việc và đơn cá nhân.',
      accounts: 'Phân quyền và tài khoản đăng nhập.',
      employees: 'Danh sách nhân sự và thông tin hồ sơ.',
      departments: 'Cấu trúc phòng ban và trạng thái hoạt động.',
      shifts: 'Khung giờ làm việc và grace time.',
      schedules: 'Phân công lịch theo người và ca.',
      attendance: 'Bản ghi công, check-in/out và giải trình.',
      requests: 'Tạo đơn, gửi đơn và duyệt đơn.',
      notifications: 'Thông báo nội bộ theo phạm vi.',
      reports: 'Tổng hợp công theo tháng và xuất CSV.',
      camera: 'Mô phỏng lượt quét QR/kiosk và điểm danh.',
      devices: 'Thiết bị chấm công và trạng thái sync.',
      audit: 'Lịch sử thao tác và metadata.',
      'forgot-password': 'Khôi phục mật khẩu bằng OTP.'
    };
    return descriptions[tab];
  }
  protected departmentStatusLabel(status: Department['status']) { return status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã vô hiệu hóa'; }
  protected departmentStatusClass(status: Department['status']) { return status === 'ACTIVE' ? 'badge' : 'badge muted'; }
  protected canEditDepartmentParent(candidate: Department) { return candidate.status === 'ACTIVE' && candidate.id !== this.editingDepartmentId(); }
  protected shiftName(shiftId: number) { return this.shifts().find((item) => item.id === shiftId)?.name ?? `#${shiftId}`; }
  protected departmentPath(department: Department) { const names: string[] = [department.name]; let parentId = department.parentDepartmentId; while (parentId) { const parent = this.departments().find((item) => item.id === parentId); if (!parent) break; names.unshift(parent.name); parentId = parent.parentDepartmentId; } return names.join(' / '); }
  protected workedHours(minutes: number) { return (minutes / 60).toFixed(1); }
  protected json(value: unknown) { return JSON.stringify(value, null, 2); }
  protected reportTotalWorkDays() { return (this.monthlySummary()?.employeeSummary || []).reduce((sum, row) => sum + row.totalWorkDays, 0); }
  protected reportTotalLateCount() { return (this.monthlySummary()?.employeeSummary || []).reduce((sum, row) => sum + row.lateCount, 0); }
  protected myUnreadNotificationCount() { const employeeId = this.currentUser()?.employeeId; return this.notifications().filter((item) => employeeId && !item.isReadByEmployeeIds.includes(employeeId)).length; }
  protected modalTitle(type: 'create' | 'edit', entity: string) { return type === 'edit' ? `Cập nhật ${entity}` : `Tạo mới ${entity}`; }
  protected canManageDepartments() { return this.currentUser()?.role === 'ADMIN' || this.currentUser()?.role === 'HR'; }
  protected canCreateNotification() { return this.currentUser()?.role === 'ADMIN' || this.currentUser()?.role === 'HR' || this.currentUser()?.role === 'MANAGER'; }
  protected isNotificationRead(item: Notification) {
    const employeeId = this.currentUser()?.employeeId;
    return employeeId ? item.isReadByEmployeeIds.includes(employeeId) : false;
  }
  protected canMarkNotificationRead(item: Notification) {
    return !!this.currentUser()?.employeeId && !this.isNotificationRead(item);
  }
  protected canDeleteNotification(item: Notification) {
    const role = this.currentUser()?.role;
    if (role === 'ADMIN' || role === 'HR') return true;
    return role === 'MANAGER' && item.createdBy === this.currentUser()?.username;
  }
  protected canManageDevices() {
    return this.currentUser()?.role === 'ADMIN' || this.currentUser()?.role === 'HR';
  }
  protected canEditRequest(request: LeaveRequest) {
    const role = this.currentUser()?.role;
    const currentEmployeeId = this.currentUser()?.employeeId;
    return role === 'ADMIN' || role === 'HR' || (request.status === 'DRAFT' && currentEmployeeId === request.employeeId);
  }
  protected fieldError(field: string) {
    return this.employeeFormErrors()[field] || '';
  }
  protected canSubmitRequest(request: LeaveRequest) {
    return request.status === 'DRAFT' && this.currentUser()?.employeeId === request.employeeId;
  }
  protected canDeleteRequest(request: LeaveRequest) {
    const role = this.currentUser()?.role;
    const currentEmployeeId = this.currentUser()?.employeeId;
    return role === 'ADMIN' || role === 'HR' || ((request.status === 'DRAFT' || request.status === 'SUBMITTED') && currentEmployeeId === request.employeeId);
  }
  protected canReviewRequest(request: LeaveRequest) {
    const role = this.currentUser()?.role;
    if (request.status !== 'SUBMITTED' || role === 'EMPLOYEE' || !role) return false;
    if (role === 'MANAGER') return request.employeeId !== this.currentUser()?.employeeId;
    return true;
  }
  protected notificationScopeOptions() {
    return this.currentUser()?.role === 'MANAGER'
      ? [
          { value: 'DEPARTMENT', label: 'DEPARTMENT' },
          { value: 'EMPLOYEE', label: 'EMPLOYEE' }
        ]
      : [
          { value: 'GLOBAL', label: 'GLOBAL' },
          { value: 'DEPARTMENT', label: 'DEPARTMENT' },
          { value: 'EMPLOYEE', label: 'EMPLOYEE' }
        ];
  }

  private async restoreSession() {
    const refreshed = await this.tryRefreshAccessToken(false);
    if (refreshed) {
      this.showSuccess('Đã khôi phục phiên đăng nhập.');
      this.ensureActiveTabAllowed();
      this.loadAll();
      return;
    }
    this.clearAuthSession();
  }

  private applyAuthSession(response: LoginResponse | RefreshTokenResponse, demoAccounts: DemoAccount[] = this.demoAccounts()) {
    this.token.set(response.accessToken);
    this.refreshToken.set(response.refreshToken);
    this.currentUser.set(response.user);
    this.demoAccounts.set(demoAccounts);
    localStorage.setItem('attendance_access_token', response.accessToken);
    localStorage.setItem('attendance_refresh_token', response.refreshToken);
    localStorage.setItem('attendance_token', response.accessToken);
    localStorage.setItem('attendance_user', JSON.stringify(response.user));
    localStorage.setItem('attendance_demo_accounts', JSON.stringify(demoAccounts));
  }

  private clearAuthSession() {
    this.token.set('');
    this.refreshToken.set('');
    this.currentUser.set(null);
    localStorage.removeItem('attendance_access_token');
    localStorage.removeItem('attendance_refresh_token');
    localStorage.removeItem('attendance_token');
    localStorage.removeItem('attendance_user');
  }

  private finishLogoutCleanup() {
    this.clearAuthSession();
    this.activeTab.set('dashboard');
    this.closeAllModals();
    this.resetCollections();
  }

  private async tryRefreshAccessToken(showError = true): Promise<boolean> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    if (!this.refreshToken()) {
      return false;
    }

    this.refreshInFlight = firstValueFrom(
      this.http.post<RefreshTokenResponse>(`${this.apiBase}/auth/refresh`, { refreshToken: this.refreshToken() })
    )
      .then((response) => {
        this.applyAuthSession(response);
        return true;
      })
      .catch((error) => {
        if (showError) {
          this.showError(this.resolveErrorMessage(error, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'));
        }
        this.clearAuthSession();
        this.resetCollections();
        return false;
      })
      .finally(() => {
        this.refreshInFlight = null;
      });

    return this.refreshInFlight;
  }

  private handleVneidMockCallback() {
    if (typeof window === 'undefined') return;

    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const encryptKey = url.searchParams.get('encrypt_key');
    if (!code) return;

    const serviceCode = url.searchParams.get('serviceCode') || 'Vneid_Test';
    const environment = url.searchParams.get('environment') || 'Dev';
    this.completeVneidLogin({ code, encryptKey, serviceCode, environment, url });
  }

  private completeVneidLogin(params: { code: string; encryptKey: string | null; serviceCode: string; environment: string; url: URL }) {
    this.clearMessages();
    this.loading.set(true);

    this.http.post<LoginResponse & { vneidProfile?: unknown }>(`${this.apiBase}/auth/vneid/login`, {
      code: params.code,
      encrypt_key: params.encryptKey,
      serviceCode: params.serviceCode,
      environment: params.environment
    }).subscribe({
      next: (response) => {
        this.authScreen.set('login');
        this.applyAuthSession(response, response.demoAccounts ?? []);
        this.showSuccess(`Đăng nhập VNeID thành công (${params.serviceCode} / ${params.environment}).`);
        this.loading.set(false);
        params.url.searchParams.delete('code');
        params.url.searchParams.delete('encrypt_key');
        params.url.searchParams.delete('serviceCode');
        params.url.searchParams.delete('environment');
        params.url.searchParams.delete('vneidMock');
        window.history.replaceState({}, document.title, `${params.url.pathname}${params.url.search}${params.url.hash}`);
        this.ensureActiveTabAllowed();
        this.loadAll();
      },
      error: (error) => {
        this.showError(error.error?.message || 'Đăng nhập VNeID thất bại.');
        this.loading.set(false);
      }
    });
  }

  private validateEmployeeForm() {
    const errors: Record<string, string> = {};
    const code = this.employeeForm.code.trim();
    const fullName = this.employeeForm.fullName.trim();
    const dob = this.employeeForm.dob.trim();
    const hometown = this.employeeForm.hometown.trim();
    const email = this.employeeForm.email.trim();
    const phone = this.employeeForm.phone.trim();
    const position = this.employeeForm.position.trim();

    if (!code) errors['code'] = 'Mã nhân viên là bắt buộc.';
    else if (!/^[A-Za-z0-9_-]{2,20}$/.test(code)) errors['code'] = 'Mã nhân viên chỉ gồm chữ, số, gạch ngang hoặc gạch dưới.';

    if (!fullName) errors['fullName'] = 'Họ tên là bắt buộc.';
    else if (fullName.length < 2) errors['fullName'] = 'Họ tên quá ngắn.';

    if (!dob) errors['dob'] = 'Ngày sinh là bắt buộc.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) errors['dob'] = 'Ngày sinh phải đúng định dạng yyyy-mm-dd.';
    else if (new Date(dob).getTime() > Date.now()) errors['dob'] = 'Ngày sinh không hợp lệ.';

    if (!hometown) errors['hometown'] = 'Quê quán là bắt buộc.';

    if (!email) errors['email'] = 'Email là bắt buộc.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors['email'] = 'Email không hợp lệ.';

    if (phone && !/^[0-9+()\s.-]{6,20}$/.test(phone)) errors['phone'] = 'Số điện thoại không hợp lệ.';

    if (!this.employeeForm.departmentId) errors['departmentId'] = 'Phòng ban là bắt buộc.';
    if (!position) errors['position'] = 'Chức vụ là bắt buộc.';

    this.employeeFormErrors.set(errors);
    return Object.keys(errors).length === 0;
  }

  private openModal(modal: ModalKey) {
    this.closeAllModals();
    if (modal === 'account') this.accountModalOpen.set(true);
    if (modal === 'employee') this.employeeModalOpen.set(true);
    if (modal === 'department') this.departmentModalOpen.set(true);
    if (modal === 'shift') this.shiftModalOpen.set(true);
    if (modal === 'schedule') this.scheduleModalOpen.set(true);
    if (modal === 'request') this.requestModalOpen.set(true);
    if (modal === 'notification') this.notificationModalOpen.set(true);
    if (modal === 'device') this.deviceModalOpen.set(true);
    if (modal === 'camera') this.cameraModalOpen.set(true);
    if (modal === 'attendance') this.attendanceModalOpen.set(true);
  }

  private prepareAttendanceModal(action: AttendanceAction) {
    this.editingAttendanceId.set(null);
    this.attendanceAction.set(action);
    const employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1;
    this.attendanceForm.employeeId = employeeId;
    this.attendanceForm.workDate = this.currentDate();
    this.attendanceForm.source = 'SELF_SERVICE';
    if (action === 'CHECK_IN') this.attendanceForm.checkIn = '08:00';
    if (action === 'CHECK_OUT') this.attendanceForm.checkOut = '17:00';
  }

  private clearNotificationForm() {
    this.notificationForm.title = '';
    this.notificationForm.message = '';
    this.notificationForm.scope = this.currentUser()?.role === 'MANAGER' ? 'DEPARTMENT' : 'GLOBAL';
    this.notificationForm.departmentId = this.departments()[0]?.id ?? null;
    this.notificationForm.employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? null;
  }

  private clearQrSessionForm() {
    this.qrSessionForm.title = '';
    this.qrSessionForm.workDate = this.currentDate();
    this.qrSessionForm.shiftId = this.shifts()[0]?.id ?? null;
    this.qrSessionForm.mode = 'CHECK_IN';
    this.qrSessionForm.expiresAt = this.currentLocalDateTimePlusMinutes(30);
    this.qrSessionForm.note = '';
  }

  private resetCameraForm() {
    this.cameraForm.employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1;
    this.cameraForm.deviceCode = 'CAM-IT-01';
    this.cameraForm.deviceLocation = 'Main Entrance';
    this.cameraForm.timestamp = this.currentLocalDateTime();
    this.cameraForm.recognitionStatus = 'MATCHED';
    this.cameraForm.confidence = 0.96;
    this.cameraForm.matchedLabel = '';
    this.cameraForm.note = '';
    this.cameraForm.preferredAction = 'AUTO';
  }

  private tabsForRole(role: CurrentUser['role'] | undefined): VisibleTab[] {
    const commonTabs: VisibleTab[] = [
      { key: 'dashboard', label: 'Dashboard' },
      { key: 'profile', label: 'Hồ sơ cá nhân' }
    ];

    switch (role) {
      case 'ADMIN':
        return [
          ...commonTabs,
          { key: 'accounts', label: 'Tài khoản' },
          { key: 'employees', label: 'Nhân viên' },
          { key: 'departments', label: 'Phòng ban' },
          { key: 'shifts', label: 'Ca làm việc' },
          { key: 'schedules', label: 'Lịch làm việc' },
          { key: 'attendance', label: 'Chấm công' },
          { key: 'requests', label: 'Đơn từ' },
          { key: 'notifications', label: 'Thông báo' },
          { key: 'reports', label: 'Báo cáo' },
          { key: 'camera', label: 'QR / Kiosk' },
          { key: 'devices', label: 'Thiết bị' },
          { key: 'audit', label: 'Audit log' }
        ];
      case 'HR':
        return [
          ...commonTabs,
          { key: 'employees', label: 'Nhân viên' },
          { key: 'departments', label: 'Phòng ban' },
          { key: 'shifts', label: 'Ca làm việc' },
          { key: 'schedules', label: 'Lịch làm việc' },
          { key: 'attendance', label: 'Chấm công' },
          { key: 'requests', label: 'Đơn từ' },
          { key: 'notifications', label: 'Thông báo' },
          { key: 'reports', label: 'Báo cáo' },
          { key: 'devices', label: 'Thiết bị' },
          { key: 'audit', label: 'Audit log' }
        ];
      case 'MANAGER':
        return [
          ...commonTabs,
          { key: 'employees', label: 'Nhân viên' },
          { key: 'departments', label: 'Phòng ban' },
          { key: 'shifts', label: 'Ca làm việc' },
          { key: 'schedules', label: 'Lịch làm việc' },
          { key: 'attendance', label: 'Chấm công' },
          { key: 'requests', label: 'Đơn từ' },
          { key: 'notifications', label: 'Thông báo' },
          { key: 'reports', label: 'Báo cáo' },
          { key: 'camera', label: 'QR / Kiosk' },
          { key: 'audit', label: 'Audit log' }
        ];
      case 'EMPLOYEE':
        return [
          ...commonTabs,
          { key: 'attendance', label: 'Chấm công' },
          { key: 'requests', label: 'Đơn từ' },
          { key: 'notifications', label: 'Thông báo' }
        ];
      default:
        return commonTabs;
    }
  }

  private ensureActiveTabAllowed() {
    const tabs = this.tabsForRole(this.currentUser()?.role);
    if (!tabs.some((item) => item.key === this.activeTab())) {
      this.activeTab.set(tabs[0]?.key ?? 'dashboard');
    }
  }

  private findPreferredQrSession(mode: QrAttendanceSession['mode']) {
    const schedule = this.todayAssignedSchedule();
    const sessions = this.activeQrSessions().filter((item) => item.mode === mode);
    if (schedule) {
      return sessions.find((item) => item.workDate === schedule.workDate && item.shiftId === schedule.shiftId) ?? null;
    }
    return sessions[0] ?? null;
  }

  private employeeById(employeeId: number | null | undefined) { return this.employees().find((item) => item.id === employeeId) ?? null; }
  private editAttendance(attendance: Attendance) {
    this.editingAttendanceId.set(attendance.id);
    this.attendanceAction.set(attendance.checkOut ? 'CHECK_OUT' : 'CHECK_IN');
    this.attendanceForm.employeeId = attendance.employeeId;
    this.attendanceForm.workDate = attendance.workDate;
    this.attendanceForm.checkIn = attendance.checkIn ?? '08:00';
    this.attendanceForm.checkOut = attendance.checkOut ?? '17:00';
    this.attendanceForm.source = attendance.source;
  }
  private clearAttendanceForm() {
    this.editingAttendanceId.set(null);
    this.attendanceForm.employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1;
    this.attendanceForm.workDate = this.currentDate();
    this.attendanceForm.checkIn = '08:00';
    this.attendanceForm.checkOut = '17:00';
    this.attendanceForm.source = 'SELF_SERVICE';
  }
  private clearRequestForm() { this.editingRequestId.set(null); this.requestForm.employeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1; this.requestForm.type = 'LEAVE'; this.requestForm.title = ''; this.requestForm.reason = ''; this.requestForm.fromDate = this.currentDate(); this.requestForm.toDate = this.currentDate(); this.requestForm.status = 'DRAFT'; }
  private buildExportPayload(tab: ExportableTab): { fileName: string; sheets: ExportSheet[] } | null {
    switch (tab) {
      case 'dashboard': return this.buildDashboardExport();
      case 'profile': return this.buildProfileExport();
      case 'accounts': return this.buildAccountsExport();
      case 'employees': return this.buildEmployeesExport();
      case 'departments': return this.buildDepartmentsExport();
      case 'shifts': return this.buildShiftsExport();
      case 'schedules': return this.buildSchedulesExport();
      case 'attendance': return this.buildAttendanceExport();
      case 'requests': return this.buildRequestsExport();
      case 'notifications': return this.buildNotificationsExport();
      case 'reports': return this.buildReportsExport();
      case 'camera': return this.buildCameraExport();
      case 'devices': return this.buildDevicesExport();
      case 'audit': return this.buildAuditExport();
      default: return null;
    }
  }
  private buildDashboardExport() {
    const dashboard = this.dashboard();
    if (!dashboard) return null;
    return {
      fileName: `dashboard-${this.currentDate()}`,
      sheets: [
        { name: 'Tổng quan', rows: Object.entries(dashboard.counts).map(([metric, value]) => ({ metric: this.dashboardMetricLabel(metric), value })), columns: this.columns([['metric', 'Chỉ số'], ['value', 'Giá trị']]) },
        { name: 'Thông báo gần đây', rows: (dashboard.recentNotifications || []).map((item) => ({ title: item.title, message: item.message, scope: this.notificationScopeLabel(item.scope), createdBy: item.createdBy, createdAt: this.formatDateTime(item.createdAt) })), columns: this.columns([['title', 'Tiêu đề'], ['message', 'Nội dung'], ['scope', 'Phạm vi'], ['createdBy', 'Người tạo'], ['createdAt', 'Thời gian tạo']]) },
        { name: 'Audit gần đây', rows: (dashboard.recentLogs || []).map((log) => ({ createdAt: this.formatDateTime(log.createdAt), action: log.action, entity: log.entity, actor: log.actor, summary: log.summary })), columns: this.columns([['createdAt', 'Thời điểm'], ['action', 'Action'], ['entity', 'Entity'], ['actor', 'Actor'], ['summary', 'Mô tả']]) },
        { name: 'QR gần đây', rows: (dashboard.recentFaceEvents || []).map((event) => ({ capturedAt: this.formatDateTime(event.capturedAt), employee: this.employeeName(event.employeeId), eventType: this.faceEventTypeLabel(event.eventType), status: this.faceRecognitionStatusLabel(event.recognitionStatus), location: `${event.deviceCode} - ${event.deviceLocation}`, confidence: event.confidence })), columns: this.columns([['capturedAt', 'Thời điểm'], ['employee', 'Nhân viên'], ['eventType', 'Sự kiện'], ['status', 'Trạng thái'], ['location', 'Thiết bị / vị trí'], ['confidence', 'Độ tin cậy']]) }
      ]
    };
  }
  private buildProfileExport() {
    const profile = this.profile();
    if (!profile) return null;
    return {
      fileName: `ho-so-ca-nhan-${profile.user.username}-${this.currentDate()}`,
      sheets: [
        { name: 'Hồ sơ', rows: [{ fullName: profile.employee?.fullName || profile.user.fullName, code: profile.employee?.code || '', username: profile.account?.username || profile.user.username, role: this.roleLabel(profile.user.role), department: profile.department?.name || '', position: profile.employee?.position || '', email: profile.employee?.email || '', phone: profile.employee?.phone || '' }], columns: this.columns([['fullName', 'Họ tên'], ['code', 'Mã nhân viên'], ['username', 'Tài khoản'], ['role', 'Vai trò'], ['department', 'Phòng ban'], ['position', 'Chức vụ'], ['email', 'Email'], ['phone', 'Điện thoại']]) },
        { name: 'Lịch cá nhân', rows: this.mySchedules().map((schedule) => ({ workDate: schedule.workDate, employee: this.employeeName(schedule.employeeId), shift: this.shiftName(schedule.shiftId), note: schedule.note })), columns: this.columns([['workDate', 'Ngày'], ['employee', 'Nhân viên'], ['shift', 'Ca làm việc'], ['note', 'Ghi chú']]) },
        { name: 'Đơn cá nhân', rows: (profile.requests || []).map((request) => ({ type: this.requestTypeLabel(request.type), title: request.title, reason: request.reason, fromDate: request.fromDate, toDate: request.toDate, status: this.requestStatusLabel(request.status), reviewer: request.reviewer || '' })), columns: this.columns([['type', 'Loại đơn'], ['title', 'Tiêu đề'], ['reason', 'Lý do'], ['fromDate', 'Từ ngày'], ['toDate', 'Đến ngày'], ['status', 'Trạng thái'], ['reviewer', 'Người duyệt']]) }
      ]
    };
  }
  private buildAccountsExport() { return { fileName: `tai-khoan-${this.currentDate()}`, sheets: [{ name: 'Tài khoản', rows: this.accounts().map((account) => ({ username: account.username, fullName: account.fullName, role: this.roleLabel(account.role), status: this.accountStatusLabel(account.status), employee: account.employeeId ? this.employeeName(account.employeeId) : '' })), columns: this.columns([['username', 'Tên đăng nhập'], ['fullName', 'Họ tên'], ['role', 'Vai trò'], ['status', 'Trạng thái'], ['employee', 'Nhân viên']]) }] }; }
  private buildEmployeesExport() { return { fileName: `nhan-vien-${this.currentDate()}`, sheets: [{ name: 'Nhân viên', rows: this.employees().map((employee) => ({ code: employee.code, fullName: employee.fullName, dob: employee.dob, hometown: employee.hometown, gender: this.genderLabel(employee.gender), email: employee.email, phone: employee.phone, department: this.departmentName(employee.departmentId), position: employee.position, manager: employee.managerId ? this.employeeName(employee.managerId) : '', status: this.employeeStatusLabel(employee.status) })), columns: this.columns([['code', 'Mã'], ['fullName', 'Họ tên'], ['dob', 'Ngày sinh'], ['hometown', 'Quê quán'], ['gender', 'Giới tính'], ['email', 'Email'], ['phone', 'Điện thoại'], ['department', 'Phòng ban'], ['position', 'Chức vụ'], ['manager', 'Quản lý'], ['status', 'Trạng thái']]) }] }; }
  private buildDepartmentsExport() { return { fileName: `phong-ban-${this.currentDate()}`, sheets: [{ name: 'Phòng ban', rows: this.departments().map((department) => ({ code: department.code, name: department.name, parent: this.departmentName(department.parentDepartmentId), path: this.departmentPath(department), status: this.departmentStatusLabel(department.status) })), columns: this.columns([['code', 'Mã'], ['name', 'Tên phòng ban'], ['parent', 'Phòng ban cha'], ['path', 'Cấu trúc'], ['status', 'Trạng thái']]) }] }; }
  private buildShiftsExport() { return { fileName: `ca-lam-viec-${this.currentDate()}`, sheets: [{ name: 'Ca làm việc', rows: this.shifts().map((shift) => ({ code: shift.code, name: shift.name, startTime: shift.startTime, endTime: shift.endTime, lateGraceMinutes: shift.lateGraceMinutes })), columns: this.columns([['code', 'Mã ca'], ['name', 'Tên ca'], ['startTime', 'Giờ bắt đầu'], ['endTime', 'Giờ kết thúc'], ['lateGraceMinutes', 'Phút cho phép đi muộn']]) }] }; }
  private buildSchedulesExport() { return { fileName: `lich-lam-viec-${this.currentDate()}`, sheets: [{ name: 'Lịch làm việc', rows: this.schedules().map((schedule) => ({ employee: this.employeeName(schedule.employeeId), shift: this.shiftName(schedule.shiftId), workDate: schedule.workDate, note: schedule.note })), columns: this.columns([['employee', 'Nhân viên'], ['shift', 'Ca làm việc'], ['workDate', 'Ngày làm việc'], ['note', 'Ghi chú']]) }] }; }
  private buildAttendanceExport() {
    const overview = this.dailyAttendanceOverview();
    return { fileName: `cham-cong-${this.currentDate()}`, sheets: [
      { name: 'Bản ghi chấm công', rows: this.filteredAttendances().map((attendance) => ({ employee: this.employeeName(attendance.employeeId), workDate: attendance.workDate, checkIn: attendance.checkIn || '', checkOut: attendance.checkOut || '', source: this.attendanceSourceLabel(attendance.source), status: this.attendanceStatusLabel(attendance.status) })), columns: this.columns([['employee', 'Nhân viên'], ['workDate', 'Ngày'], ['checkIn', 'Giờ vào'], ['checkOut', 'Giờ ra'], ['source', 'Nguồn dữ liệu'], ['status', 'Trạng thái']]) },
      { name: 'Tổng quan ngày', rows: overview ? [{ workDate: overview.workDate, totalEmployees: overview.summary.totalEmployees, checkedIn: overview.summary.checkedIn, notCheckedIn: overview.summary.notCheckedIn, checkedOut: overview.summary.checkedOut, notCheckedOut: overview.summary.notCheckedOut, late: overview.summary.late, incomplete: overview.summary.incomplete }] : [], columns: this.columns([['workDate', 'Ngày'], ['totalEmployees', 'Tổng nhân sự'], ['checkedIn', 'Đã check-in'], ['notCheckedIn', 'Chưa check-in'], ['checkedOut', 'Đã check-out'], ['notCheckedOut', 'Chưa check-out'], ['late', 'Đi muộn'], ['incomplete', 'Thiếu dữ liệu']]) },
      { name: 'Chi tiết vận hành', rows: this.visibleOperationalAttendanceItems().map((item) => ({ employee: item.employeeName, department: item.departmentName || '', shift: item.shiftName || '', scheduledStart: item.scheduledStart || '', scheduledEnd: item.scheduledEnd || '', checkIn: item.checkIn || '', checkOut: item.checkOut || '', state: this.overviewAttendanceStateLabel(item.attendanceState), result: item.attendanceStatus ? this.attendanceStatusLabel(item.attendanceStatus) : '' })), columns: this.columns([['employee', 'Nhân viên'], ['department', 'Phòng ban'], ['shift', 'Ca'], ['scheduledStart', 'Bắt đầu ca'], ['scheduledEnd', 'Kết thúc ca'], ['checkIn', 'Check-in'], ['checkOut', 'Check-out'], ['state', 'Trạng thái hôm nay'], ['result', 'Kết quả công']]) }
    ] };
  }
  private buildRequestsExport() { return { fileName: `don-tu-${this.currentDate()}`, sheets: [{ name: 'Đơn từ', rows: this.requests().map((request) => ({ employee: this.employeeName(request.employeeId), type: this.requestTypeLabel(request.type), title: request.title, reason: request.reason, fromDate: request.fromDate, toDate: request.toDate, status: this.requestStatusLabel(request.status), createdBy: request.createdBy, reviewer: request.reviewer || '' })), columns: this.columns([['employee', 'Nhân viên'], ['type', 'Loại đơn'], ['title', 'Tiêu đề'], ['reason', 'Lý do'], ['fromDate', 'Từ ngày'], ['toDate', 'Đến ngày'], ['status', 'Trạng thái'], ['createdBy', 'Người tạo'], ['reviewer', 'Người duyệt']]) }] }; }
  private buildNotificationsExport() { return { fileName: `thong-bao-${this.currentDate()}`, sheets: [{ name: 'Thông báo', rows: this.notifications().map((item) => ({ title: item.title, message: item.message, scope: this.notificationScopeLabel(item.scope), department: item.departmentId ? this.departmentName(item.departmentId) : '', employee: item.employeeId ? this.employeeName(item.employeeId) : '', createdBy: item.createdBy, createdAt: this.formatDateTime(item.createdAt), readStatus: this.isNotificationRead(item) ? 'Đã đọc' : 'Chưa đọc' })), columns: this.columns([['title', 'Tiêu đề'], ['message', 'Nội dung'], ['scope', 'Phạm vi'], ['department', 'Phòng ban'], ['employee', 'Nhân viên'], ['createdBy', 'Người tạo'], ['createdAt', 'Ngày tạo'], ['readStatus', 'Trạng thái đọc']]) }] }; }
  private buildReportsExport() {
    const summary = this.monthlySummary();
    if (!summary) return null;
    return { fileName: `bao-cao-cham-cong-${summary.month}`, sheets: [
      { name: 'Tham số', rows: [{ month: summary.month, employeeFilter: this.reportFilter.employeeId ? this.employeeName(Number(this.reportFilter.employeeId)) : 'Tất cả', generatedAt: this.formatDateTime(summary.generatedAt) }], columns: this.columns([['month', 'Tháng'], ['employeeFilter', 'Bộ lọc nhân viên'], ['generatedAt', 'Thời điểm tạo']]) },
      { name: 'Tổng hợp nhân viên', rows: summary.employeeSummary.map((row) => ({ employeeCode: row.employeeCode, employeeName: row.employeeName, departmentName: row.departmentName || '', totalWorkDays: row.totalWorkDays, totalWorkedHours: this.workedHours(row.totalWorkedMinutes), lateCount: row.lateCount, missingCheckInCount: row.missingCheckInCount, missingCheckOutCount: row.missingCheckOutCount, incompleteCount: row.incompleteCount, approvedOtRequests: row.approvedOtRequests, approvedLeaveRequests: row.approvedLeaveRequests })), columns: this.columns([['employeeCode', 'Mã nhân viên'], ['employeeName', 'Nhân viên'], ['departmentName', 'Phòng ban'], ['totalWorkDays', 'Ngày công'], ['totalWorkedHours', 'Giờ công'], ['lateCount', 'Đi muộn'], ['missingCheckInCount', 'Thiếu check-in'], ['missingCheckOutCount', 'Thiếu check-out'], ['incompleteCount', 'Thiếu dữ liệu'], ['approvedOtRequests', 'OT duyệt'], ['approvedLeaveRequests', 'Phép duyệt']]) },
      { name: 'Tổng hợp phòng ban', rows: summary.departmentSummary.map((row) => ({ departmentCode: row.departmentCode, departmentName: row.departmentName, employeeCount: row.employeeCount, totalWorkDays: row.totalWorkDays, totalWorkedHours: this.workedHours(row.totalWorkedMinutes), lateCount: row.lateCount, incompleteCount: row.incompleteCount })), columns: this.columns([['departmentCode', 'Mã phòng ban'], ['departmentName', 'Phòng ban'], ['employeeCount', 'Số nhân viên'], ['totalWorkDays', 'Ngày công'], ['totalWorkedHours', 'Giờ công'], ['lateCount', 'Đi muộn'], ['incompleteCount', 'Chưa đủ công']]) },
      { name: 'Chi tiết', rows: summary.details.map((row) => ({ workDate: row.workDate, employeeCode: row.employeeCode, employeeName: row.employeeName, departmentName: row.departmentName || '', shiftCode: row.shiftCode || '', shiftName: row.shiftName || '', scheduledStart: row.scheduledStart || '', scheduledEnd: row.scheduledEnd || '', checkIn: row.checkIn || '', checkOut: row.checkOut || '', status: this.attendanceStatusLabel(row.status), source: this.attendanceSourceLabel(row.source), workedHours: this.workedHours(row.workedMinutes), faceEventCount: row.faceEventCount, latestFaceEventAt: this.formatDateTime(row.latestFaceEventAt) })), columns: this.columns([['workDate', 'Ngày'], ['employeeCode', 'Mã nhân viên'], ['employeeName', 'Nhân viên'], ['departmentName', 'Phòng ban'], ['shiftCode', 'Mã ca'], ['shiftName', 'Tên ca'], ['scheduledStart', 'Bắt đầu ca'], ['scheduledEnd', 'Kết thúc ca'], ['checkIn', 'Giờ vào'], ['checkOut', 'Giờ ra'], ['status', 'Trạng thái'], ['source', 'Nguồn dữ liệu'], ['workedHours', 'Giờ công'], ['faceEventCount', 'Lượt quét QR'], ['latestFaceEventAt', 'Lượt quét cuối']]) }
    ] };
  }
  private buildCameraExport() { return { fileName: `qr-kiosk-${this.currentDate()}`, sheets: [{ name: 'Lịch sử QR', rows: this.faceEvents().map((event) => ({ capturedAt: this.formatDateTime(event.capturedAt), employee: this.employeeName(event.employeeId), deviceCode: event.deviceCode, deviceLocation: event.deviceLocation, eventType: this.faceEventTypeLabel(event.eventType), recognitionStatus: this.faceRecognitionStatusLabel(event.recognitionStatus), confidence: event.confidence, note: event.note })), columns: this.columns([['capturedAt', 'Thời điểm'], ['employee', 'Nhân viên'], ['deviceCode', 'Mã thiết bị'], ['deviceLocation', 'Vị trí'], ['eventType', 'Sự kiện'], ['recognitionStatus', 'Trạng thái'], ['confidence', 'Độ tin cậy'], ['note', 'Ghi chú']]) }] }; }
  private buildDevicesExport() { return { fileName: `thiet-bi-${this.currentDate()}`, sheets: [{ name: 'Thiết bị', rows: this.attendanceDevices().map((item) => ({ code: item.code, name: item.name, type: item.type === 'CAMERA' ? 'Camera' : 'Kiosk', location: item.location, status: item.status === 'ACTIVE' ? 'Đang hoạt động' : 'Ngưng hoạt động', lastSyncAt: this.formatDateTime(item.lastSyncAt), note: item.note })), columns: this.columns([['code', 'Mã thiết bị'], ['name', 'Tên thiết bị'], ['type', 'Loại'], ['location', 'Vị trí'], ['status', 'Trạng thái'], ['lastSyncAt', 'Đồng bộ cuối'], ['note', 'Ghi chú']]) }] }; }
  private buildAuditExport() { return { fileName: `audit-log-${this.currentDate()}`, sheets: [{ name: 'Audit log', rows: this.auditLogs().map((log) => ({ createdAt: this.formatDateTime(log.createdAt), action: log.action, entity: log.entity, entityId: log.entityId ?? '', actor: log.actor, actorRole: this.roleLabel(log.actorRole), summary: log.summary, metadata: this.json(log.metadata) })), columns: this.columns([['createdAt', 'Thời điểm'], ['action', 'Action'], ['entity', 'Entity'], ['entityId', 'Entity ID'], ['actor', 'Actor'], ['actorRole', 'Vai trò'], ['summary', 'Mô tả'], ['metadata', 'Metadata']]) }] }; }
  private columns(entries: Array<[string, string]>) { return entries.map(([key, header]) => ({ key, header })); }
  private dashboardMetricLabel(metric: string) { const labels: Record<string, string> = { departments: 'Phòng ban', employees: 'Nhân viên', accounts: 'Tài khoản', shifts: 'Ca làm việc', schedules: 'Lịch làm việc', submittedRequests: 'Đơn chờ duyệt', draftRequests: 'Đơn nháp', todayAttendances: 'Chấm công hôm nay', faceEvents: 'Lượt quét QR', notifications: 'Thông báo', attendanceDevices: 'Thiết bị chấm công' }; return labels[metric] || metric; }
  private roleLabel(role: CurrentUser['role'] | AuditLog['actorRole']) { const labels: Record<string, string> = { ADMIN: 'Quản trị viên', HR: 'Nhân sự', MANAGER: 'Quản lý', EMPLOYEE: 'Nhân viên', SYSTEM: 'Hệ thống' }; return labels[role] || role; }
  private genderLabel(gender: Employee['gender']) { return gender === 'MALE' ? 'Nam' : gender === 'FEMALE' ? 'Nữ' : 'Khác'; }
  private employeeStatusLabel(status: Employee['status']) { return status === 'ACTIVE' ? 'Đang làm việc' : 'Ngưng làm việc'; }
  private accountStatusLabel(status: UserAccount['status']) { return status === 'ACTIVE' ? 'Đang hoạt động' : 'Ngưng hoạt động'; }
  private requestTypeLabel(type: LeaveRequest['type']) { return type === 'LEAVE' ? 'Nghỉ phép' : type === 'OT' ? 'Làm thêm giờ' : 'Giải trình'; }
  private requestStatusLabel(status: LeaveRequest['status']) { return status === 'DRAFT' ? 'Nháp' : status === 'SUBMITTED' ? 'Đã gửi' : status === 'APPROVED' ? 'Đã duyệt' : 'Từ chối'; }
  private notificationScopeLabel(scope: Notification['scope']) { return scope === 'GLOBAL' ? 'Toàn công ty' : scope === 'DEPARTMENT' ? 'Phòng ban' : 'Nhân viên'; }
  private faceEventTypeLabel(type: FaceEvent['eventType']) { return type === 'CHECK_IN' ? 'Check-in' : type === 'CHECK_OUT' ? 'Check-out' : 'Từ chối'; }
  private faceRecognitionStatusLabel(status: FaceEvent['recognitionStatus']) { const labels: Record<FaceEvent['recognitionStatus'], string> = { MATCHED: 'Khớp', NO_MATCH: 'Không khớp', LOW_CONFIDENCE: 'Độ tin cậy thấp', DUPLICATE_SCAN: 'Quét trùng' }; return labels[status]; }
  private formatDateTime(value: string | null | undefined) { return value ? new Date(value).toLocaleString('vi-VN') : ''; }

  private loadAll() { this.loadDashboard(); this.loadProfile(); this.loadDepartments(); this.loadEmployees(); this.loadAccounts(); this.loadShifts(); this.loadSchedules(); this.loadAttendances(); this.loadRequests(); this.loadNotifications(); this.loadAuditLogs(); this.loadFaceEvents(); this.loadDevices(); this.loadQrAttendanceSessions(); this.loadDailyAttendanceOverview(); this.loadMonthlyReport(); this.syncDefaultSelections(); }
  private syncDefaultSelections() { const firstDepartmentId = this.activeDepartments()[0]?.id ?? this.departments()[0]?.id ?? 1; const firstEmployeeId = this.currentUser()?.employeeId ?? this.employees()[0]?.id ?? 1; const firstShiftId = this.shifts()[0]?.id ?? 1; this.employeeForm.departmentId ||= firstDepartmentId; this.scheduleForm.employeeId ||= firstEmployeeId; this.scheduleForm.shiftId ||= firstShiftId; this.scheduleFormDepartmentId ||= firstDepartmentId; this.attendanceForm.employeeId ||= firstEmployeeId; this.attendanceForm.source ||= 'SELF_SERVICE'; this.requestForm.employeeId ||= firstEmployeeId; this.cameraForm.employeeId ||= firstEmployeeId; this.notificationForm.departmentId ??= firstDepartmentId; this.notificationForm.employeeId ??= firstEmployeeId; this.accountForm.employeeId ??= firstEmployeeId; this.qrSessionForm.shiftId ??= firstShiftId; }
  private loadDashboard() { this.get<DashboardResponse>('/dashboard', (data) => this.dashboard.set(data)); }
  private loadProfile() { this.get<ProfileResponse>('/profile', (data) => this.profile.set(data)); }
  private loadDepartments() { this.get<Department[]>('/departments', (data) => { this.departments.set(data); this.syncDefaultSelections(); }); }
  private loadEmployees() { this.get<Employee[]>('/employees', (data) => { this.employees.set(data); this.syncDefaultSelections(); }); }
  private loadAccounts() { if (this.currentUser()?.role === 'ADMIN') this.get<UserAccount[]>('/accounts', (data) => this.accounts.set(data)); }
  private loadShifts() { this.get<Shift[]>('/shifts', (data) => { this.shifts.set(data); this.syncDefaultSelections(); }); }
  private loadSchedules() { this.get<Schedule[]>('/schedules', (data) => this.schedules.set(data)); }
  private loadAttendances() { this.get<Attendance[]>('/attendances', (data) => this.attendances.set(data)); }
  private loadRequests() { this.get<LeaveRequest[]>('/requests', (data) => this.requests.set(data)); }
  private loadNotifications() { this.get<Notification[]>('/notifications', (data) => this.notifications.set(data), false); }
  protected loadFaceEvents() { const employeeIdQuery = this.selectedCameraEmployeeId() ? `?employeeId=${this.selectedCameraEmployeeId()}` : ''; this.get<FaceEvent[]>(`/face-events${employeeIdQuery}`, (data) => this.faceEvents.set(data), false); }
  private loadDevices() { this.get<AttendanceDevice[]>('/attendance-devices', (data) => this.attendanceDevices.set(data), false); }
  protected loadDailyAttendanceOverview() {
    this.get<DailyAttendanceOverviewResponse>('/attendances/overview/daily', (data) => this.dailyAttendanceOverview.set(data), false);
  }
  protected loadQrAttendanceSessions() {
    this.get<QrAttendanceSession[]>('/qr-attendance-sessions', async (data) => {
      this.qrAttendanceSessions.set(data);
      const current = this.activeQrSession();
      const refreshed = current ? data.find((item) => item.id === current.id) ?? null : data[0] ?? null;
      if (refreshed) await this.showQrSession(refreshed); else {
        this.activeQrSession.set(null);
        this.activeQrPayload.set('');
        this.activeQrImage.set('');
      }
    }, false);
  }
  private refreshAttendanceViews() { this.loadAttendances(); this.loadRequests(); this.loadDashboard(); this.loadMonthlyReport(); this.loadProfile(); this.loadAuditLogs(); this.loadDailyAttendanceOverview(); }

  private async activateQrSession(session: QrAttendanceSession, payload: string) {
    this.activeQrSession.set(session);
    this.activeQrPayload.set(payload);
    this.activeQrImage.set(await QRCode.toDataURL(payload, { width: 280, margin: 1 }));
  }

  private get<T>(path: string, onSuccess: (data: T) => void, showError = true) {
    this.requestWithAutoRefresh<T>(() => this.http.get<T>(`${this.apiBase}${path}`, { headers: this.authHeaders() }), onSuccess, showError ? 'Tải dữ liệu thất bại.' : null);
  }
  private post<T = unknown>(path: string, body: unknown, onSuccess: (response: T) => void) {
    this.clearMessages();
    this.requestWithAutoRefresh<T>(() => this.http.post<T>(`${this.apiBase}${path}`, body, { headers: this.authHeaders() }), onSuccess, 'Thao tác thất bại.');
  }
  private put<T = unknown>(path: string, body: unknown, onSuccess: (response: T) => void) {
    this.clearMessages();
    this.requestWithAutoRefresh<T>(() => this.http.put<T>(`${this.apiBase}${path}`, body, { headers: this.authHeaders() }), onSuccess, 'Cập nhật thất bại.');
  }
  private patch<T = unknown>(path: string, body: unknown, onSuccess: (response: T) => void) {
    this.clearMessages();
    this.requestWithAutoRefresh<T>(() => this.http.patch<T>(`${this.apiBase}${path}`, body, { headers: this.authHeaders() }), onSuccess, 'Cập nhật thất bại.');
  }
  private delete<T = unknown>(path: string, onSuccess: (response: T) => void) {
    this.clearMessages();
    this.requestWithAutoRefresh<T>(() => this.http.delete<T>(`${this.apiBase}${path}`, { headers: this.authHeaders() }), onSuccess, 'Xóa thất bại.');
  }
  private requestWithAutoRefresh<T>(requestFactory: () => import('rxjs').Observable<T>, onSuccess: (response: T) => void, fallbackMessage: string | null, allowRetry = true) {
    requestFactory().subscribe({
      next: onSuccess,
      error: async (error) => {
        if (allowRetry && this.isUnauthorizedError(error) && this.refreshToken()) {
          const refreshed = await this.tryRefreshAccessToken(false);
          if (refreshed) {
            this.requestWithAutoRefresh(requestFactory, onSuccess, fallbackMessage, false);
            return;
          }
        }
        if (fallbackMessage) {
          this.showError(this.resolveErrorMessage(error, fallbackMessage));
        }
      }
    });
  }
  private authHeaders() {
    return this.token() ? new HttpHeaders({ Authorization: `Bearer ${this.token()}` }) : new HttpHeaders();
  }
  private isUnauthorizedError(error: unknown) {
    return typeof error === 'object' && error !== null && 'status' in error && (error as { status?: number }).status === 401;
  }
  private isBadRequestError(error: unknown) {
    return typeof error === 'object' && error !== null && 'status' in error && (error as { status?: number }).status === 400;
  }
  private isAuthTerminationError(error: unknown) {
    return this.isUnauthorizedError(error) || this.isBadRequestError(error);
  }
  private resolveErrorMessage(error: unknown, fallback: string) {
    const message = typeof error === 'object' && error !== null && 'error' in error
      ? (error as { error?: { message?: string } }).error?.message
      : undefined;
    return this.normalizeVietnameseText(message || fallback);
  }
  private normalizeVietnameseText(message: string) {
    if (!message || !message.includes('?')) return message;
    return message
      .normalize('NFC')
      .replace(/Kh\?ng th\? v\? hi\?u h\?a ph\?ng ban khi c\?n nh\?n vi\?n \?ang ho\?t \?\?ng\./g, '\u004b\u0068\u00f4\u006e\u0067\u0020\u0074\u0068\u1ec3\u0020\u0076\u00f4\u0020\u0068\u0069\u1ec7\u0075\u0020\u0068\u00f3\u0061\u0020\u0070\u0068\u00f2\u006e\u0067\u0020\u0062\u0061\u006e\u0020\u006b\u0068\u0069\u0020\u0063\u00f2\u006e\u0020\u006e\u0068\u00e2\u006e\u0020\u0076\u0069\u00ea\u006e\u0020\u0111\u0061\u006e\u0067\u0020\u0068\u006f\u1ea1\u0074\u0020\u0111\u1ed9\u006e\u0067\u002e')
      .replace(/Kh\?ng th\? v\? hi\?u h\?a ph\?ng ban khi c\?n ph\?ng ban con \?ang ho\?t \?\?ng\./g, '\u004b\u0068\u00f4\u006e\u0067\u0020\u0074\u0068\u1ec3\u0020\u0076\u00f4\u0020\u0068\u0069\u1ec7\u0075\u0020\u0068\u00f3\u0061\u0020\u0070\u0068\u00f2\u006e\u0067\u0020\u0062\u0061\u006e\u0020\u006b\u0068\u0069\u0020\u0063\u00f2\u006e\u0020\u0070\u0068\u00f2\u006e\u0067\u0020\u0062\u0061\u006e\u0020\u0063\u006f\u006e\u0020\u0111\u0061\u006e\u0067\u0020\u0068\u006f\u1ea1\u0074\u0020\u0111\u1ed9\u006e\u0067\u002e')
      .replace(/Kh\?ng th\? k\?ch ho\?t l\?i khi ph\?ng ban cha \?ang v\? hi\?u h\?a\./g, '\u004b\u0068\u00f4\u006e\u0067\u0020\u0074\u0068\u1ec3\u0020\u006b\u00ed\u0063\u0068\u0020\u0068\u006f\u1ea1\u0074\u0020\u006c\u1ea1\u0069\u0020\u006b\u0068\u0069\u0020\u0070\u0068\u00f2\u006e\u0067\u0020\u0062\u0061\u006e\u0020\u0063\u0068\u0061\u0020\u0111\u0061\u006e\u0067\u0020\u0076\u00f4\u0020\u0068\u0069\u1ec7\u0075\u0020\u0068\u00f3\u0061\u002e');
  }
  protected dismissToast(id: number) {
    const timer = this.toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.toasts.update((items) => items.filter((item) => item.id !== id));
  }
  private showSuccess(message: string) {
    if (!message) {
      this.successMessage.set('');
      return;
    }
    this.errorMessage.set('');
    this.successMessage.set(message);
    this.pushToast('success', message);
  }
  private showError(message: string) {
    if (!message) {
      this.errorMessage.set('');
      return;
    }
    this.successMessage.set('');
    this.errorMessage.set(message);
    this.pushToast('error', message);
  }
  private pushToast(tone: ToastTone, message: string) {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    this.toasts.update((items) => [...items, { id, tone, message }]);
    const timer = setTimeout(() => this.dismissToast(id), 4000);
    this.toastTimers.set(id, timer);
  }
  private clearMessages() {
    this.errorMessage.set('');
    this.successMessage.set('');
  }
  private resetCollections() { this.dashboard.set(null); this.profile.set(null); this.departments.set([]); this.employees.set([]); this.accounts.set([]); this.shifts.set([]); this.schedules.set([]); this.attendances.set([]); this.requests.set([]); this.notifications.set([]); this.auditLogs.set([]); this.faceEvents.set([]); this.attendanceDevices.set([]); this.qrAttendanceSessions.set([]); this.activeQrSession.set(null); this.activeQrPayload.set(''); this.activeQrImage.set(''); this.dailyAttendanceOverview.set(null); this.monthlySummary.set(null); }
  private currentDate() { return new Date().toISOString().slice(0, 10); }
  private currentMonth() { return new Date().toISOString().slice(0, 7); }
  private currentLocalDateTime() { return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
  private currentLocalDateTimePlusMinutes(minutes: number) { return new Date(Date.now() + minutes * 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
  private toDateTimeLocal(value: string | null | undefined) { return value ? new Date(value).toISOString().slice(0, 16) : ''; }
  private readJson(key: string) { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
}
