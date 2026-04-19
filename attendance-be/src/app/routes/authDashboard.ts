import { randomBytes, randomInt } from 'node:crypto';

import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { loginWithRefreshToken, logoutRefreshSession, refreshAccessToken } from '../authService';
import { assert } from '../errors';
import { appendAudit, buildDashboard, maskDeliveryTarget, nextId } from '../logic';
import { sendOtpEmail } from '../mailer';
import { hashPassword, assertPasswordPolicy } from '../passwordSecurity';
import { AppStore } from '../types';
import { ensurePositiveInteger, requiredBoolean, requiredString } from '../validation';

function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function isSessionExpired(expiresAt: string): boolean {
  return Date.parse(expiresAt) <= Date.now();
}

function buildVneidRedirectUrl(serviceCode: string, environment: string) {
  const configuredRedirectUrl = process.env.VNEID_REDIRECT_URL?.trim();
  if (configuredRedirectUrl) {
    const url = new URL(configuredRedirectUrl);
    url.searchParams.set('serviceCode', serviceCode);
    url.searchParams.set('environment', environment);
    return {
      duongDan: url.toString(),
      serviceCode,
      environment,
      mode: 'configured' as const
    };
  }

  const frontendBaseUrl = process.env.VNEID_FRONTEND_BASE_URL?.trim() || 'http://localhost:4200';
  const callbackUrl = new URL('/', frontendBaseUrl);
  callbackUrl.searchParams.set('vneidMock', '1');
  callbackUrl.searchParams.set('serviceCode', serviceCode);
  callbackUrl.searchParams.set('environment', environment);
  callbackUrl.searchParams.set('status', 'success');

  return {
    duongDan: callbackUrl.toString(),
    serviceCode,
    environment,
    mode: 'mock' as const,
    message: 'VNeID sandbox URL is not configured. Returning a local mock callback for demo flow.'
  };
}

export function createAuthDashboardRouter(store: AppStore, jwtSecret: string) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'attendance-be', generatedAt: new Date().toISOString(), store: store.getStatus() });
  });

  router.post('/auth/login', async (req, res) => {
    const username = requiredString(req.body.username, 'username').toLowerCase();
    const password = requiredString(req.body.password, 'password');
    const response = await loginWithRefreshToken(store, username, password, jwtSecret);

    res.json(response);
  });

  router.post('/auth/refresh', async (req, res) => {
    const refreshToken = requiredString(req.body.refreshToken, 'refreshToken');
    const response = await refreshAccessToken(store, refreshToken, jwtSecret);
    res.json(response);
  });

  router.post('/auth/logout', async (req, res) => {
    const refreshToken = requiredString(req.body.refreshToken, 'refreshToken');
    const allDevices = req.body.allDevices === undefined ? false : requiredBoolean(req.body.allDevices, 'allDevices');
    const response = await logoutRefreshSession(store, refreshToken, allDevices, jwtSecret, null);
    res.json(response);
  });

  router.post('/auth/vneid/url-redirect', (req, res) => {
    const serviceCode = requiredString(req.body.serviceCode, 'serviceCode');
    const environment = requiredString(req.body.environment, 'environment');
    res.json({
      success: true,
      data: buildVneidRedirectUrl(serviceCode, environment)
    });
  });

  router.post('/auth/forgot-password', async (req, res) => {
    const identifier = requiredString(req.body.identifier, 'identifier').toLowerCase();
    const db = store.get();
    const employeeByEmail = db.employees.find((item) => item.email.toLowerCase() === identifier);
    const user = db.users.find((item) => item.username.toLowerCase() === identifier) ?? db.users.find((item) => employeeByEmail && item.employeeId === employeeByEmail.id);

    assert(user, 404, 'Account not found.');
    assert(user.status === 'ACTIVE', 403, 'Account is inactive.');

    const employee = user.employeeId ? db.employees.find((item) => item.id === user.employeeId) : undefined;
    const employeeEmail = employee?.email?.trim() || '';
    const hasRealEmail = employeeEmail.includes('@') && !employeeEmail.toLowerCase().endsWith('@mock.local');
    const deliveryTarget = hasRealEmail ? employeeEmail : `${user.username}@mock.local`;
    assert(deliveryTarget.includes('@'), 400, 'Account does not have a valid email to receive OTP.');

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    for (const session of db.passwordResetSessions) {
      if (session.userId === user.id && session.status !== 'COMPLETED' && session.status !== 'EXPIRED') {
        session.status = 'EXPIRED';
      }
    }

    const session = {
      id: nextId(db.passwordResetSessions),
      userId: user.id,
      username: user.username,
      deliveryTarget,
      otpCode: generateOtpCode(),
      resetToken: null,
      createdAt: now.toISOString(),
      expiresAt,
      verifiedAt: null,
      completedAt: null,
      attempts: 0,
      status: 'OTP_SENT' as const
    };
    db.passwordResetSessions.unshift(session);

    const mailResult = hasRealEmail
      ? await sendOtpEmail({
          to: session.deliveryTarget,
          username: session.username,
          otpCode: session.otpCode,
          expiresAt: session.expiresAt
        })
      : {
          enabled: false,
          previewOnly: true,
          deliveryMode: 'disabled' as const,
          sent: false,
          failureReason: 'disabled' as const
        };

    appendAudit(db, null, 'AUTH', user.id, 'PASSWORD_RESET_REQUESTED', `Generated OTP reset flow for ${user.username}`, {
      userId: user.id,
      username: user.username,
      sessionId: session.id,
      deliveryTarget,
      deliveryMode: mailResult.deliveryMode
    });
    await store.save();

    res.status(201).json({
      sessionId: session.id,
      username: session.username,
      deliveryTargetMasked: maskDeliveryTarget(session.deliveryTarget),
      expiresAt: session.expiresAt,
      deliveryMode: mailResult.deliveryMode,
      mockOtp: mailResult.sent ? undefined : session.otpCode,
      mailEnabled: mailResult.sent
    });
  });

  router.post('/auth/verify-reset-otp', async (req, res) => {
    const sessionId = ensurePositiveInteger(req.body.sessionId, 'sessionId');
    const otpCode = requiredString(req.body.otpCode, 'otpCode');
    const db = store.get();
    const session = db.passwordResetSessions.find((item) => item.id === sessionId);

    assert(session, 404, 'Reset session not found.');
    if (isSessionExpired(session.expiresAt)) {
      session.status = 'EXPIRED';
      appendAudit(db, null, 'AUTH', session.userId, 'PASSWORD_RESET_EXPIRED', `Expired reset session ${session.id}`, { sessionId: session.id, username: session.username });
      await store.save();
      assert(false, 410, 'Reset session has expired.');
    }

    assert(session.status === 'OTP_SENT', 409, 'Reset session is not waiting for OTP verification.');
    session.attempts += 1;

    if (session.otpCode !== otpCode) {
      if (session.attempts >= 5) session.status = 'EXPIRED';
      appendAudit(db, null, 'AUTH', session.userId, 'PASSWORD_RESET_OTP_FAILED', `Invalid OTP for reset session ${session.id}`, { sessionId: session.id, username: session.username, attempts: session.attempts });
      await store.save();
      assert(false, 400, 'Invalid OTP code.');
    }

    session.status = 'VERIFIED';
    session.verifiedAt = new Date().toISOString();
    session.resetToken = randomBytes(24).toString('hex');
    appendAudit(db, null, 'AUTH', session.userId, 'PASSWORD_RESET_OTP_VERIFIED', `OTP verified for ${session.username}`, { sessionId: session.id, username: session.username });
    await store.save();

    res.json({ sessionId: session.id, resetToken: session.resetToken, expiresAt: session.expiresAt });
  });

  router.post('/auth/reset-password', async (req, res) => {
    const resetToken = requiredString(req.body.resetToken, 'resetToken');
    const newPassword = assertPasswordPolicy(requiredString(req.body.newPassword, 'newPassword'), 'newPassword');

    const db = store.get();
    const session = db.passwordResetSessions.find((item) => item.resetToken === resetToken);
    assert(session, 404, 'Reset token not found.');

    if (isSessionExpired(session.expiresAt)) {
      session.status = 'EXPIRED';
      appendAudit(db, null, 'AUTH', session.userId, 'PASSWORD_RESET_EXPIRED', `Expired reset token for session ${session.id}`, { sessionId: session.id, username: session.username });
      await store.save();
      assert(false, 410, 'Reset token has expired.');
    }

    assert(session.status === 'VERIFIED', 409, 'Reset token is not ready to change password.');
    const user = db.users.find((item) => item.id === session.userId);
    assert(user, 404, 'User not found for reset session.');

    const revokedAt = new Date().toISOString();
    user.password = await hashPassword(newPassword);
    for (const refreshSession of db.refreshSessions) {
      if (refreshSession.userId === user.id && !refreshSession.revokedAt) {
        refreshSession.revokedAt = revokedAt;
        refreshSession.lastUsedAt = revokedAt;
      }
    }
    session.status = 'COMPLETED';
    session.completedAt = revokedAt;
    session.resetToken = null;
    appendAudit(db, null, 'AUTH', user.id, 'PASSWORD_RESET_COMPLETED', `Password reset completed for ${user.username}`, { sessionId: session.id, username: user.username, passwordMigration: 'RESET_TO_SCRYPT', revokedRefreshSessionsAt: revokedAt });
    await store.save();

    res.json({ success: true, username: user.username });
  });

  router.get('/me', authGuard(jwtSecret), (req, res) => {
    res.json(requireUser(req));
  });

  router.get('/dashboard', authGuard(jwtSecret), (req, res) => {
    const user = requireUser(req);
    res.json({ ...buildDashboard(store.get(), user), storeStatus: store.getStatus() });
  });

  return router;
}
