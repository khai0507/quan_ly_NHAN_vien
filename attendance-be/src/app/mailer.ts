import nodemailer from 'nodemailer';

export type MailDeliveryResult = {
  enabled: boolean;
  previewOnly: boolean;
  deliveryMode: 'smtp' | 'disabled';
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

export function isMailEnabled(): boolean {
  return isTrue(process.env.MAIL_ENABLED);
}

export async function sendOtpEmail(input: {
  to: string;
  username: string;
  otpCode: string;
  expiresAt: string;
}): Promise<MailDeliveryResult> {
  if (!isMailEnabled()) {
    return { enabled: false, previewOnly: true, deliveryMode: 'disabled' };
  }

  const host = requiredWhenEnabled(process.env.SMTP_HOST, 'SMTP_HOST');
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = isTrue(process.env.SMTP_SECURE);
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const from = requiredWhenEnabled(process.env.MAIL_FROM, 'MAIL_FROM');
  const appName = process.env.MAIL_APP_NAME?.trim() || 'Attendance Management System';

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass } : undefined
  });

  const expiresLocal = new Date(input.expiresAt).toLocaleString('vi-VN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });

  const subject = `[${appName}] Mã OTP đặt lại mật khẩu`;
  const text = [
    `Xin chào ${input.username},`,
    '',
    `Mã OTP đặt lại mật khẩu của bạn là: ${input.otpCode}`,
    `Mã có hiệu lực đến: ${expiresLocal}`,
    '',
    'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.',
    '',
    `${appName}`
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden">
        <div style="padding:20px 24px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#ffffff">
          <h2 style="margin:0;font-size:22px">${appName}</h2>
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

  await transporter.sendMail({
    from,
    to: input.to,
    subject,
    text,
    html
  });

  return { enabled: true, previewOnly: false, deliveryMode: 'smtp' };
}
