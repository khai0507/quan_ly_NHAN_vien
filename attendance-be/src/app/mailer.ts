import nodemailer from 'nodemailer';

export type MailDeliveryMode = 'smtp' | 'disabled';
export type MailFailureReason = 'disabled' | 'not_configured' | 'send_failed';

export type MailDeliveryResult = {
  enabled: boolean;
  previewOnly: boolean;
  deliveryMode: MailDeliveryMode;
  sent: boolean;
  failureReason?: MailFailureReason;
  errorMessage?: string;
};

function isTrue(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(value ?? '');
}

function requiredWhenEnabled(value: string | undefined, field: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(`Missing mail config: ${field}`);
  }
  return normalized;
}

function getMailerConfig() {
  const host = requiredWhenEnabled(process.env.SMTP_HOST, 'SMTP_HOST');
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = isTrue(process.env.SMTP_SECURE);
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const from = requiredWhenEnabled(process.env.MAIL_FROM, 'MAIL_FROM');
  const appName = process.env.MAIL_APP_NAME?.trim() || 'Attendance Management System';

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    appName,
    transporter: nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined
    })
  };
}

async function sendMailSafely(buildMessage: (config: ReturnType<typeof getMailerConfig>) => nodemailer.SendMailOptions): Promise<MailDeliveryResult> {
  if (!isMailEnabled()) {
    return { enabled: false, previewOnly: true, deliveryMode: 'disabled', sent: false, failureReason: 'disabled' };
  }

  try {
    const config = getMailerConfig();
    await config.transporter.sendMail(buildMessage(config));
    return { enabled: true, previewOnly: false, deliveryMode: 'smtp', sent: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown mail error';
    const failureReason: MailFailureReason = message.startsWith('Missing mail config:') ? 'not_configured' : 'send_failed';
    return {
      enabled: true,
      previewOnly: true,
      deliveryMode: 'smtp',
      sent: false,
      failureReason,
      errorMessage: message
    };
  }
}

export function isMailEnabled(): boolean {
  return isTrue(process.env.MAIL_ENABLED);
}

export async function sendOtpEmail(input: {
  to: string;
  username: string;
  otpCode: string;
  expiresAt: string;
}): Promise<MailDeliveryResult> {
  const expiresLocal = new Date(input.expiresAt).toLocaleString('vi-VN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });

  return sendMailSafely((config) => {
    const subject = `[${config.appName}] Mã OTP đặt lại mật khẩu`;
    const text = [
      `Xin chào ${input.username},`,
      '',
      `Mã OTP đặt lại mật khẩu của bạn là: ${input.otpCode}`,
      `Mã có hiệu lực đến: ${expiresLocal}`,
      '',
      'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.',
      '',
      `${config.appName}`
    ].join('\n');

    const html = `
      <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
        <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden">
          <div style="padding:20px 24px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#ffffff">
            <h2 style="margin:0;font-size:22px">${config.appName}</h2>
            <p style="margin:8px 0 0;opacity:.9">Yêu cầu đặt lại mật khẩu</p>
          </div>
          <div style="padding:24px">
            <p>Xin chào <strong>${input.username}</strong>,</p>
            <p>Bạn vừa yêu cầu đặt lại mật khẩu. Đây là mã OTP của bạn:</p>
            <div style="margin:20px 0;padding:16px 18px;border-radius:12px;background:#eff6ff;border:1px solid #bfdbfe;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#1d4ed8">${input.otpCode}</div>
            <p>Mã có hiệu lực đến <strong>${expiresLocal}</strong>.</p>
            <p style="margin-bottom:0;color:#475569">Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.</p>
          </div>
        </div>
      </div>
    `;

    return {
      from: config.from,
      to: input.to,
      subject,
      text,
      html
    };
  });
}

export async function sendAccountCreatedEmail(input: {
  to: string;
  fullName: string;
  username: string;
  role: string;
}): Promise<MailDeliveryResult> {
  return sendMailSafely((config) => {
    const companyName = 'Mobifone Solution';
    const subject = `[${companyName}] Tài khoản đăng nhập đã được tạo`;
    const text = [
      `Xin chào ${input.fullName},`,
      '',
      `${companyName} thông báo tài khoản đăng nhập của bạn đã được tạo thành công trên hệ thống chấm công.`,
      `Họ tên: ${input.fullName}`,
      `Username: ${input.username}`,
      `Vai trò: ${input.role}`,
      '',
      'Hướng dẫn đăng nhập cơ bản:',
      '- Truy cập trang đăng nhập của hệ thống.',
      `- Nhập username: ${input.username}`,
      '- Sử dụng mật khẩu đã được bộ phận quản trị cung cấp.',
      '- Sau khi đăng nhập lần đầu, vui lòng đổi mật khẩu nếu hệ thống yêu cầu.',
      '',
      'Nếu bạn cần hỗ trợ, vui lòng liên hệ bộ phận quản trị hệ thống.',
      '',
      `${companyName}`
    ].join('\n');

    const html = `
      <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
        <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden">
          <div style="padding:24px;background:linear-gradient(135deg,#0f172a,#1d4ed8);color:#ffffff">
            <p style="margin:0 0 8px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.8">${companyName}</p>
            <h2 style="margin:0;font-size:24px">Tài khoản đăng nhập đã được tạo thành công</h2>
          </div>
          <div style="padding:24px">
            <p>Xin chào <strong>${input.fullName}</strong>,</p>
            <p>Tài khoản truy cập hệ thống chấm công của bạn đã được tạo thành công.</p>
            <div style="margin:20px 0;padding:16px;border-radius:12px;background:#eff6ff;border:1px solid #bfdbfe">
              <p style="margin:0 0 8px"><strong>Họ tên:</strong> ${input.fullName}</p>
              <p style="margin:0 0 8px"><strong>Username:</strong> ${input.username}</p>
              <p style="margin:0"><strong>Vai trò:</strong> ${input.role}</p>
            </div>
            <p style="margin:0 0 8px"><strong>Hướng dẫn đăng nhập cơ bản</strong></p>
            <ul style="margin:0;padding-left:20px;color:#334155">
              <li>Truy cập trang đăng nhập của hệ thống.</li>
              <li>Đăng nhập bằng username <strong>${input.username}</strong>.</li>
              <li>Sử dụng mật khẩu do bộ phận quản trị cung cấp.</li>
              <li>Đổi mật khẩu sau lần đăng nhập đầu tiên nếu được yêu cầu.</li>
            </ul>
            <p style="margin:20px 0 0;color:#475569">Nếu anh/chị cần hỗ trợ thêm, vui lòng liên hệ quản trị hệ thống của ${companyName}.</p>
          </div>
        </div>
      </div>
    `;

    return {
      from: config.from,
      to: input.to,
      subject,
      text,
      html
    };
  });
}
