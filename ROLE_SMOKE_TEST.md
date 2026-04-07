# ROLE_SMOKE_TEST

Date: 2026-04-07
Repo: `attendance-management-system`
Method: smoke test nhanh bằng đọc FE/BE RBAC logic + build FE/BE thành công. Dùng seed/demo data để suy ra scope thực tế (`admin`, `hr`, `manager`, `employee`).

## Summary

| Role | Visible tabs | Allowed actions | Scope notes | Issues found |
|---|---|---|---|---|
| Admin | Dashboard, Hồ sơ cá nhân, Quên mật khẩu, Accounts, Employees, Departments, Shifts, Schedules, Attendance, Requests, Notifications, Reports, Camera / AI, Devices, Audit log | Full CRUD accounts; create/update employees; create/update/activate/deactivate departments; full shift CRUD; full schedule CRUD; adjust attendance; check-in/out for accessible employee; create/edit/delete/approve/reject requests; send GLOBAL/DEPARTMENT/EMPLOYEE notifications; create/update devices; view/export reports; view face events; run mock camera; view audit logs; reset seed | Data scope = toàn bộ employees/departments/requests/attendance/reports/audit | Không thấy lỗi RBAC nghiêm trọng sau patch |
| HR | Dashboard, Hồ sơ cá nhân, Quên mật khẩu, Employees, Departments, Shifts, Schedules, Attendance, Requests, Notifications, Reports, Devices, Audit log | Create/update employees; create/update/activate/deactivate departments; create/update/delete shifts; full schedule CRUD; adjust attendance; check-in/out for any employee; create/edit/delete/approve/reject requests; send GLOBAL/DEPARTMENT/EMPLOYEE notifications; create/update devices; view/export reports; view audit logs; reset seed | Data scope = toàn bộ employees/departments/requests/attendance/reports/audit; không có Accounts tab; không có Camera tab | Không thấy lỗi RBAC nghiêm trọng |
| Manager | Dashboard, Hồ sơ cá nhân, Quên mật khẩu, Employees, Departments, Shifts, Schedules, Attendance, Requests, Notifications, Reports, Camera / AI, Audit log | Create/update/delete employees trong phạm vi team/department tree; create/update shifts; create/update/delete schedules trong team; adjust attendance trong team; check-in/out cho team; create request cho employee trong scope; approve/reject request SUBMITTED trong scope nhưng không tự duyệt request của chính mình; gửi notification DEPARTMENT/EMPLOYEE trong scope; xem/export reports; xem face events và tạo mock camera trong scope; xem audit logs đã lọc | Scope = department của manager + descendant departments + chính manager. Với seed hiện tại manager ở IT nên thấy IT + Frontend + Backend; thấy nhân viên 2,3,4; không thấy HR/OPS | **Đã sửa FE**: trước patch UI Requests hiện nút Sửa/Gửi/Xóa cho request team của manager dù API chặn; giờ nút hiển thị đúng permission thực tế |
| Employee | Dashboard, Hồ sơ cá nhân, Quên mật khẩu, Attendance, Requests, Notifications | Xem profile/schedule cá nhân; check-in/out cho chính mình; tạo request cho chính mình; sửa/gửi draft của mình; xóa draft/submitted của mình; xem báo cáo/nhân sự/phòng ban/audit/accounts/devices/camera = không có tab | Scope = chỉ employeeId của chính user; departments chỉ department của mình; notifications gồm GLOBAL + department của mình + cá nhân mình | Không thấy lỗi RBAC nghiêm trọng |

## Module notes

| Module | Admin | HR | Manager | Employee |
|---|---|---|---|---|
| accounts | full | no access | no access | no access |
| employees | full | full | scoped team CRUD | own record only via profile; no employees tab |
| departments | full CRUD | full CRUD | read scoped departments only | no tab |
| shifts | full CRUD | full CRUD | create/update, no delete | no tab |
| schedules | full CRUD | full CRUD | scoped CRUD | own schedules via profile only |
| attendance | full + manual adjust | full + manual adjust | scoped + manual adjust | self check-in/out only |
| requests | full | full | scoped review/create; cannot approve own request | own requests only |
| notifications | full | full | scoped DEPARTMENT/EMPLOYEE only, no GLOBAL | receive/read only |
| reports | full | full | scoped | no tab |
| audit | full | full | filtered scoped | no tab |

## Evidence checked

- FE tab visibility: `attendance-fe/src/app/app.ts` (`tabsForRole`)
- FE action visibility: `attendance-fe/src/app/app.html`, `attendance-fe/src/app/app.ts`
- BE auth + role guards: `attendance-be/src/app/auth.ts`
- BE scope helpers: `attendance-be/src/app/access.ts`
- BE routes:
  - `attendance-be/src/app/routes/directory.ts`
  - `attendance-be/src/app/routes/operations.ts`
  - `attendance-be/src/app/routes/admin.ts`
- Audit filtering and request helpers: `attendance-be/src/app/logic.ts`
- Seed/demo data used for scope examples: `attendance-be/data/demo-fallback.json`

## Smoke-test verdict

- RBAC hiện tại **usable** cho 4 role chính.
- Backend scope logic khá nhất quán: Admin/HR = all, Manager = department tree + self, Employee = self.
- Đã fix 1 lệch nhỏ ở FE Requests để nút action khớp permission thật của API.
