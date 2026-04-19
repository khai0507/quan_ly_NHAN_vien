import { randomBytes, randomInt } from 'node:crypto';

import { Router } from 'express';

import { authGuard, requireUser } from '../auth';
import { issueLoginTokensForUser, loginWithRefreshToken, logoutRefreshSession, refreshAccessToken } from '../authService';
import { AppError, assert } from '../errors';
import { appendAudit, buildDashboard, maskDeliveryTarget, nextId } from '../logic';
import { sendOtpEmail } from '../mailer';
import { assertPasswordPolicy, hashPassword } from '../passwordSecurity';
import { AppStore, Employee, User } from '../types';
import { ensurePositiveInteger, requiredBoolean, requiredString } from '../validation';

function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function isSessionExpired(expiresAt: string): boolean {
  return Date.parse(expiresAt) <= Date.now();
}

type VneidConfig = {
  serviceCode: string;
  environment: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  grantType: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  logoutUrl: string;
};

type VneidTokenResponse = {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
  [key: string]: unknown;
};

type VneidUserInfo = {
  accountType?: string;
  citizenPid?: string;
  orgPid?: string;
  fullName?: string;
  taxCode?: string;
  email?: string;
  phone?: string;
  [key: string]: unknown;
};

function vneidConfigKey(serviceCode: string, environment: string) {
  return `${serviceCode.trim().toLowerCase()}::${environment.trim().toLowerCase()}`;
}

function readVneidConfig(serviceCode: string, environment: string): VneidConfig | null {
  const rawMap = process.env.VNEID_CONFIG_JSON?.trim();
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap) as Record<string, Partial<VneidConfig>>;
      const candidate = parsed[vneidConfigKey(serviceCode, environment)] ?? parsed[serviceCode] ?? parsed.default;
      if (candidate?.clientId && candidate.clientSecret && candidate.redirectUri) {
        return {
          serviceCode,
          environment,
          clientId: candidate.clientId,
          clientSecret: candidate.clientSecret,
          redirectUri: candidate.redirectUri,
          grantType: candidate.grantType || 'authorization_code',
          authorizeUrl: candidate.authorizeUrl || process.env.VNEID_AUTHORIZE_URL?.trim() || 'https://oidc.vneid.gov.vn/auth',
          tokenUrl: candidate.tokenUrl || process.env.VNEID_TOKEN_URL?.trim() || 'https://oidc.vneid.gov.vn/token',
          userInfoUrl: candidate.userInfoUrl || process.env.VNEID_USERINFO_URL?.trim() || 'https://oidc.vneid.gov.vn/userinfo',
          logoutUrl: candidate.logoutUrl || process.env.VNEID_LOGOUT_URL?.trim() || 'https://oidc.vneid.gov.vn/logout'
        };
      }
    } catch {
      throw new AppError(500, 'VNEID_CONFIG_JSON is invalid JSON.');
    }
  }

  const clientId = process.env.VNEID_CLIENT_ID?.trim();
  const clientSecret = process.env.VNEID_CLIENT_SECRET?.trim();
  const redirectUri = process.env.VNEID_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;

  return {
    serviceCode,
    environment,
    clientId,
    clientSecret,
    redirectUri,
    grantType: process.env.VNEID_GRANT_TYPE?.trim() || 'authorization_code',
    authorizeUrl: process.env.VNEID_AUTHORIZE_URL?.trim() || 'https://oidc.vneid.gov.vn/auth',
    tokenUrl: process.env.VNEID_TOKEN_URL?.trim() || 'https://oidc.vneid.gov.vn/token',
    userInfoUrl: process.env.VNEID_USERINFO_URL?.trim() || 'https://oidc.vneid.gov.vn/userinfo',
    logoutUrl: process.env.VNEID_LOGOUT_URL?.trim() || 'https://oidc.vneid.gov.vn/logout'
  };
}

function buildVneidRedirectUrl(serviceCode: string, environment: string) {
  const config = readVneidConfig(serviceCode, environment);
  if (config) {
    const url = new URL(config.authorizeUrl);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid profile');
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
  callbackUrl.searchParams.set('code', randomBytes(12).toString('hex'));
  callbackUrl.searchParams.set('encrypt_key', randomBytes(16).toString('base64url'));
  callbackUrl.searchParams.set('serviceCode', serviceCode);
  callbackUrl.searchParams.set('environment', environment);
  callbackUrl.searchParams.set('vneidMock', '1');

  return {
    duongDan: callbackUrl.toString(),
    serviceCode,
    environment,
    mode: 'mock' as const,
    message: 'VNeID sandbox URL is not configured. Returning a local mock callback for demo flow.'
  };
}

async function parseJsonResponse(response: Response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return text;
  }
}

async function exchangeVneidCodeForToken(serviceCode: string, environment: string, code: string) {
  const config = readVneidConfig(serviceCode, environment);
  if (!config) {
    return {
      access_token: `mock_access_${code}`,
      refresh_token: `mock_refresh_${code}`,
      token_type: 'Bearer',
      mock: true
    } satisfies VneidTokenResponse & { mock: true };
  }

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
    grant_type: config.grantType
  });

  const response = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const payload = await parseJsonResponse(response);
  if (!response.ok) {
    throw new AppError(502, 'Lấy token VNeID thất bại.', payload);
  }
  return payload as VneidTokenResponse;
}

async function fetchVneidUserInfo(serviceCode: string, environment: string, accessToken: string) {
  const config = readVneidConfig(serviceCode, environment);
  if (!config) {
    return {
      accountType: '1',
      citizenPid: process.env.VNEID_MOCK_CITIZEN_PID?.trim() || '079204999999',
      fullName: process.env.VNEID_MOCK_FULL_NAME?.trim() || 'VNeID Demo User',
      email: process.env.VNEID_MOCK_EMAIL?.trim() || 'vneid.demo@company.local',
      phone: process.env.VNEID_MOCK_PHONE?.trim() || '0909999999'
    } satisfies VneidUserInfo;
  }

  const response = await fetch(config.userInfoUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });
  const payload = await parseJsonResponse(response);
  if (!response.ok) {
    throw new AppError(502, 'Lấy thông tin người dùng VNeID thất bại.', payload);
  }
  return payload as VneidUserInfo;
}

function resolveIdentityCode(userInfo: VneidUserInfo) {
  const accountType = String(userInfo.accountType ?? '1');
  return accountType === '2' ? String(userInfo.orgPid ?? '').trim() : String(userInfo.citizenPid ?? '').trim();
}

async function findOrCreateVneidAccount(store: AppStore, identityCode: string, userInfo: VneidUserInfo) {
  const db = store.get();
  const username = `vneid_${identityCode}`.toLowerCase();
  const existing = db.users.find((item) => item.username === username);
  if (existing) {
    existing.fullName = String(userInfo.fullName || existing.fullName || username).trim();
    return existing;
  }

  const activeDepartment = db.departments.find((item) => item.status === 'ACTIVE') ?? db.departments[0];
  assert(activeDepartment, 409, 'Không có phòng ban khả dụng để tạo tài khoản VNeID.');

  const employeeCode = `VNEID${String(nextId(db.employees)).padStart(4, '0')}`;
  const employee: Employee = {
    id: nextId(db.employees),
    code: employeeCode,
    fullName: String(userInfo.fullName || `VNeID ${identityCode}`).trim(),
    dob: '1990-01-01',
    hometown: 'Chưa cập nhật',
    gender: 'OTHER',
    email: String(userInfo.email || `${username}@vneid.local`).trim().toLowerCase(),
    phone: String(userInfo.phone || '').trim(),
    departmentId: activeDepartment.id,
    position: 'VNeID User',
    managerId: null,
    status: 'ACTIVE'
  };
  db.employees.push(employee);

  const generatedPassword = await hashPassword(randomBytes(24).toString('hex'));
  const user: User = {
    id: nextId(db.users),
    username,
    password: generatedPassword,
    fullName: employee.fullName,
    role: 'EMPLOYEE',
    status: 'ACTIVE',
    employeeId: employee.id,
    failedLoginAttempts: 0,
    lockoutUntil: null,
    loginWindowStartedAt: null,
    loginAttemptCount: 0
  };
  db.users.push(user);

  appendAudit(db, null, 'ACCOUNT', user.id, 'VNEID_AUTO_PROVISION', `Provisioned local account ${user.username} from VNeID`, {
    username: user.username,
    employeeId: employee.id,
    identityCode,
    source: 'VNEID'
  });
  await store.save();
  return user;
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

  router.get('/auth/:ma/duong-dan-dieu-huong', (req, res) => {
    const serviceCode = requiredString(req.params.ma, 'ma');
    const environment = typeof req.query.environment === 'string' ? req.query.environment : 'Dev';
    res.json({
      success: true,
      data: buildVneidRedirectUrl(serviceCode, environment)
    });
  });

  router.get('/auth/vneid/demo-callback', (req, res) => {
    const redirectUri = requiredString(req.query.redirectUri, 'redirectUri');
    const redirectUrl = new URL(redirectUri);
    redirectUrl.searchParams.set('code', randomBytes(12).toString('hex'));
    redirectUrl.searchParams.set('encrypt_key', randomBytes(16).toString('base64url'));
    res.json({ success: true, data: redirectUrl.toString() });
  });

  router.post('/auth/vneid/login', async (req, res) => {
    const serviceCode = requiredString(req.body.serviceCode ?? req.body.maDiemKetNoi ?? 'Vneid_Test', 'serviceCode');
    const environment = requiredString(req.body.environment ?? 'Dev', 'environment');
    const code = requiredString(req.body.code, 'code');

    const token = await exchangeVneidCodeForToken(serviceCode, environment, code);
    const accessToken = requiredString(token.access_token, 'access_token');
    const userInfo = await fetchVneidUserInfo(serviceCode, environment, accessToken);
    const identityCode = resolveIdentityCode(userInfo);
    assert(identityCode, 400, 'Không lấy được mã định danh từ VNeID.');

    const user = await findOrCreateVneidAccount(store, identityCode, userInfo);
    const response = await issueLoginTokensForUser(store, user, jwtSecret, {
      auditAction: 'LOGIN_VNEID',
      auditSummary: `User ${user.username} logged in via VNeID`,
      metadata: {
        identityCode,
        serviceCode,
        environment,
        vneidAccountType: userInfo.accountType ?? null,
        source: 'VNEID'
      }
    });

    res.json({
      ...response,
      vneidProfile: userInfo,
      vneidToken: {
        access_token: accessToken,
        refresh_token: token.refresh_token ?? null,
        token_type: token.token_type ?? 'Bearer'
      }
    });
  });

  router.post('/auth/vneid/dang-nhap', async (req, res) => {
    const serviceCode = requiredString(req.body.serviceCode ?? req.body.maDiemKetNoi ?? 'Vneid_Test', 'serviceCode');
    const environment = requiredString(req.body.environment ?? 'Dev', 'environment');
    const code = requiredString(req.body.code, 'code');

    const token = await exchangeVneidCodeForToken(serviceCode, environment, code);
    const accessToken = requiredString(token.access_token, 'access_token');
    const userInfo = await fetchVneidUserInfo(serviceCode, environment, accessToken);
    const identityCode = resolveIdentityCode(userInfo);
    assert(identityCode, 400, 'Không lấy được mã định danh từ VNeID.');

    const user = await findOrCreateVneidAccount(store, identityCode, userInfo);
    const response = await issueLoginTokensForUser(store, user, jwtSecret, {
      auditAction: 'LOGIN_VNEID',
      auditSummary: `User ${user.username} logged in via VNeID`,
      metadata: {
        identityCode,
        serviceCode,
        environment,
        vneidAccountType: userInfo.accountType ?? null,
        source: 'VNEID'
      }
    });

    res.json({
      ...response,
      vneidProfile: userInfo,
      vneidToken: {
        access_token: accessToken,
        refresh_token: token.refresh_token ?? null,
        token_type: token.token_type ?? 'Bearer'
      }
    });
  });

  router.get('/auth/vneid/url-dang-xuat', authGuard(jwtSecret), (req, res) => {
    const redirectUri = requiredString(req.query.redirectUri, 'redirectUri');
    const serviceCode = typeof req.query.serviceCode === 'string' ? req.query.serviceCode : 'Vneid_Test';
    const environment = typeof req.query.environment === 'string' ? req.query.environment : 'Dev';
    const config = readVneidConfig(serviceCode, environment);
    if (!config) {
      res.json({ success: true, data: `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}vneidLogout=1` });
      return;
    }
    const url = new URL(config.logoutUrl);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    res.json({ success: true, data: url.toString() });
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
