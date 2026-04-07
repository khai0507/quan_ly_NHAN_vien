# DOC Alignment Report

## Các điểm lệch lớn so với tài liệu
- Phạm vi Manager trước đây đang bám theo cây `managerId` nên có thể bỏ sót nhân viên cùng phòng ban hoặc phòng ban con; tài liệu yêu cầu Manager quản lý theo phạm vi bộ phận mình phụ trách.
- Manager trên UI chưa thấy rõ các màn hình liên quan đến phòng ban và ca làm việc, trong khi tài liệu mô tả Manager vẫn có nghiệp vụ giám sát bộ phận, xem cấu trúc phòng ban và phân ca.
- Manager có thể sửa/xóa chi tiết đơn của nhân viên trong phạm vi team; theo semantics nghiệp vụ trong tài liệu, Manager chủ yếu duyệt đơn, còn nội dung đơn thuộc HR/Admin hoặc chính người tạo khi còn draft/submitted.
- Luồng thông báo nội bộ chưa siết phạm vi cho Manager; tài liệu mô tả Manager gửi thông báo trong phạm vi bộ phận chứ không phát toàn công ty.

## Những gì đã sửa
- Backend:
  - Đổi logic access của Manager sang phạm vi `department + descendant departments` thay vì chỉ cây `managerId`.
  - Đồng bộ lại các API chịu ảnh hưởng bởi access scope: employees, schedules, attendances, requests, reports, audit log filter, notifications, face events.
  - Siết quyền gửi thông báo của Manager: không được gửi `GLOBAL`, chỉ gửi theo department/employee nằm trong phạm vi bộ phận mình quản lý.
  - Điều chỉnh semantics đơn từ: Manager không còn sửa/xóa nội dung đơn của nhân viên; vai trò chính là duyệt/từ chối. HR/Admin vẫn quản trị được, nhân viên vẫn sửa draft của chính mình.
  - Bổ sung logic hiển thị thông báo theo phạm vi department subtree cho Manager.
- Frontend:
  - Mở lại các tab `Phòng ban` và `Ca làm việc` cho Manager để bám sát mô tả nghiệp vụ.
  - Màn hình phòng ban chuyển thành read-only đối với Manager; Admin/HR mới có nút thêm/sửa/vô hiệu hóa.
  - Modal tạo thông báo chỉ hiện với Admin/HR/Manager.
  - Scope thông báo của Manager trên UI chỉ còn `DEPARTMENT` và `EMPLOYEE`.
  - Form thông báo mặc định của Manager chuyển sang `DEPARTMENT`.

## Chưa làm được / cần phase 2
- Chưa mở rộng model dữ liệu sâu hơn theo toàn bộ data dictionary trong doc (positions riêng, attendance_summary_monthly persist, attendance_exceptions, role catalog tách bảng, face templates/devices đầy đủ, đăng ký khuôn mặt thật).
- Chưa triển khai đầy đủ workflow báo cáo/bảng công theo chuẩn payroll hoặc quy tắc công nâng cao trong tài liệu.
- Chưa thêm test tự động bao phủ các rule phân quyền mới cho Manager/HR/Admin.
- Một số chức năng trong doc vẫn đang ở mức mock app/demo flow (camera AI, OTP mail, audit metadata, notification delivery).
