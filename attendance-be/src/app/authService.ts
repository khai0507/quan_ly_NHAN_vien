import jwt from 'jsonwebtoken';

import { AppError, assert } from './errors';
import { appendAudit, nextId } from './logic';
import { AppStore, AuthUser, Database, RefreshSession, User } from './types';
import { hashToken, signAccessToken, signRefreshToken, verifyRefreshToken } from './auth';
import { hashPassword, isPasswordHash, verifyPassword } from './passwordSecurity';

const LOGIN_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const LOGIN_LOCKOUT_THRESHOLD = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

function isExpired(expiresAt: string) {
  return Date.parse(expiresAt) <= Date.now();
}

function responseUser(user: User): AuthUser {
  return { userId: user.id, username: user.username, role: user.role, fullName: user.fullName, employeeId: user.employeeId };
}

function sanitizeRefreshSession(session: RefreshSession) {
  return {
    id: session.id,
    userId: session.userId,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    revokedAt: session.revokedAt,
    lastUsedAt: session.lastUsedAt
  };
}

function activeRefreshSessions(db: Database, userId: number) {
  return db.refreshSessions.filter((session) => session.userId === userId && !session.revokedAt && !isExpired(session.expiresAt));
}

function createRefreshSession(db: Database, user: User, jwtSecret: string) {
  const sessionId = nextId(db.refreshSessions);
  const refreshToken = signRefreshToken(user.id, sessionId, jwtSecret);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const session: RefreshSession = {
    id: sessionId,
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    createdAt: nowIso(),
    expiresAt,
    revokedAt: null,
    lastUsedAt: null
  };
  db.refreshSessions.unshift(session);
  return { session, refreshToken };
}

function revokeExpiredSessions(db: Database) {
  const changedSessions: RefreshSession[] = [];
  for (const session of db.refreshSessions) {
    if (!session.revokedAt && isExpired(session.expiresAt)) {
      session.revokedAt = nowIso();
      changedSessions.push(session);
    }
  }
  return changedSessions;
}

function findRefreshSession(db: Database, refreshToken: string, jwtSecret: string) {
  try {
    const payload = verifyRefreshToken(refreshToken, jwtSecret);
    const session = db.refreshSessions.find((item) => item.id === payload.sessionId && item.userId === payload.userId);
    assert(session, 401, 'Refresh token không hợp lệ.');
    assert(!session.revokedAt, 401, 'Phiên đăng nhập đã được đăng xuất.');
    assert(!isExpired(session.expiresAt), 401, 'Refresh token đã hết hạn.');
    assert(session.tokenHash === hashToken(refreshToken), 401, 'Refresh token không hợp lệ.');
    return { payload, session };
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'Refresh token đã hết hạn.');
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new AppError(400, 'Refresh token không đúng định dạng hoặc chữ ký không hợp lệ.');
    }
    throw error;
  }
}

function ensureLoginTrackingDefaults(user: User) {
  user.failedLoginAttempts ??= 0;
  user.lockoutUntil ??= null;
  user.loginWindowStartedAt ??= null;
  user.loginAttemptCount ??= 0;
}

function updateLoginRateLimit(user: User, now = Date.now()) {
  ensureLoginTrackingDefaults(user);
  const windowStartedAt = user.loginWindowStartedAt ? Date.parse(user.loginWindowStartedAt) : Number.NaN;
  const windowExpired = Number.isNaN(windowStartedAt) || now - windowStartedAt >= LOGIN_RATE_LIMIT_WINDOW_MS;

  if (windowExpired) {
    user.loginWindowStartedAt = new Date(now).toISOString();
    user.loginAttemptCount = 1;
  } else {
    user.loginAttemptCount = (user.loginAttemptCount ?? 0) + 1;
  }

  if ((user.loginAttemptCount ?? 0) > LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
    const retryAfterMs = Math.max(1_000, LOGIN_RATE_LIMIT_WINDOW_MS - (now - Date.parse(user.loginWindowStartedAt!)));
    return {
      limited: true as const,
      details: {
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        rateLimitWindowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
        maxAttempts: LOGIN_RATE_LIMIT_MAX_ATTEMPTS
      }
    };
  }

  return { limited: false as const };
}

function ensureAccountNotLocked(user: User, now = Date.now()) {
  ensureLoginTrackingDefaults(user);
  if (!user.lockoutUntil) {
    return;
  }

  const lockoutUntilMs = Date.parse(user.lockoutUntil);
  if (Number.isNaN(lockoutUntilMs) || lockoutUntilMs <= now) {
    user.lockoutUntil = null;
    user.failedLoginAttempts = 0;
    return;
  }

  throw new AppError(423, 'Account is temporarily locked due to repeated failed login attempts.', {
    lockoutUntil: user.lockoutUntil,
    retryAfterSeconds: Math.ceil((lockoutUntilMs - now) / 1000)
  });
}

function registerFailedLogin(user: User, now = Date.now()) {
  ensureLoginTrackingDefaults(user);
  user.failedLoginAttempts = (user.failedLoginAttempts ?? 0) + 1;

  if ((user.failedLoginAttempts ?? 0) >= LOGIN_LOCKOUT_THRESHOLD) {
    user.lockoutUntil = new Date(now + LOGIN_LOCKOUT_MS).toISOString();
  }
}

function clearLoginFailures(user: User) {
  ensureLoginTrackingDefaults(user);
  user.failedLoginAttempts = 0;
  user.lockoutUntil = null;
}

export async function issueLoginTokensForUser(store: AppStore, user: User, jwtSecret: string, options?: { auditAction?: string; auditSummary?: string; metadata?: Record<string, unknown> }) {
  const db = store.get();
  revokeExpiredSessions(db);
  assert(user.status === 'ACTIVE', 403, 'Account is inactive.');
  clearLoginFailures(user);

  const { session, refreshToken } = createRefreshSession(db, user, jwtSecret);
  const authUser = responseUser(user);

  appendAudit(db, authUser, 'AUTH', user.id, options?.auditAction ?? 'LOGIN', options?.auditSummary ?? `User ${user.username} logged in`, {
    username: user.username,
    refreshSessionId: session.id,
    activeRefreshSessions: activeRefreshSessions(db, user.id).length,
    ...(options?.metadata ?? {})
  });
  await store.save();

  return {
    accessToken: signAccessToken(user, jwtSecret),
    refreshToken,
    user: authUser,
    refreshSession: sanitizeRefreshSession(session),
    demoAccounts: db.users.map((item) => ({ username: item.username, role: item.role, password: isPasswordHash(item.password) ? 'Use current assigned password' : item.password, status: item.status }))
  };
}

export async function loginWithRefreshToken(store: AppStore, username: string, password: string, jwtSecret: string) {
  const db = store.get();
  revokeExpiredSessions(db);
  const user = db.users.find((item) => item.username === username);

  assert(user, 401, 'Invalid username or password.');
  const now = Date.now();
  ensureLoginTrackingDefaults(user);
  const rateLimitState = updateLoginRateLimit(user, now);
  if (rateLimitState.limited) {
    appendAudit(db, null, 'AUTH', user.id, 'LOGIN_RATE_LIMITED', `Rate limited login for ${user.username}`, {
      username: user.username,
      rateLimitWindowStartedAt: user.loginWindowStartedAt,
      rateLimitAttemptCount: user.loginAttemptCount,
      ...rateLimitState.details
    });
    await store.save();
    throw new AppError(429, 'Too many login attempts. Please wait a few minutes and try again.', rateLimitState.details);
  }
  ensureAccountNotLocked(user, now);

  const passwordCheck = await verifyPassword(password, user.password);
  if (!passwordCheck.matches) {
    registerFailedLogin(user, now);
    appendAudit(db, null, 'AUTH', user.id, 'LOGIN_FAILED', `Failed login for ${user.username}`, {
      username: user.username,
      failedLoginAttempts: user.failedLoginAttempts,
      lockoutUntil: user.lockoutUntil,
      rateLimitWindowStartedAt: user.loginWindowStartedAt,
      rateLimitAttemptCount: user.loginAttemptCount
    });
    await store.save();
    assert(false, 401, user.lockoutUntil ? 'Account is temporarily locked due to repeated failed login attempts.' : 'Invalid username or password.');
  }

  assert(user.status === 'ACTIVE', 403, 'Account is inactive.');

  if (passwordCheck.needsMigration) {
    user.password = await hashPassword(password);
  }

  clearLoginFailures(user);

  return issueLoginTokensForUser(store, user, jwtSecret, {
    auditAction: 'LOGIN',
    auditSummary: `User ${user.username} logged in`,
    metadata: {
      passwordMigration: passwordCheck.needsMigration ? 'LEGACY_PLAINTEXT_TO_SCRYPT' : 'NONE',
      rateLimitWindowStartedAt: user.loginWindowStartedAt,
      rateLimitAttemptCount: user.loginAttemptCount
    }
  });
}

export async function refreshAccessToken(store: AppStore, refreshToken: string, jwtSecret: string) {
  const db = store.get();
  revokeExpiredSessions(db);
  const { session, payload } = findRefreshSession(db, refreshToken, jwtSecret);
  const user = db.users.find((item) => item.id === payload.userId);

  assert(user, 401, 'User not found for refresh session.');
  assert(user.status === 'ACTIVE', 403, 'Account is inactive.');

  session.revokedAt = nowIso();
  session.lastUsedAt = session.revokedAt;

  const rotated = createRefreshSession(db, user, jwtSecret);
  const authUser = responseUser(user);

  appendAudit(db, authUser, 'AUTH', user.id, 'REFRESH', `Refreshed access token for ${user.username}`, {
    previousRefreshSessionId: session.id,
    refreshSessionId: rotated.session.id
  });
  await store.save();

  return {
    accessToken: signAccessToken(user, jwtSecret),
    refreshToken: rotated.refreshToken,
    user: authUser,
    refreshSession: sanitizeRefreshSession(rotated.session)
  };
}

export async function logoutRefreshSession(store: AppStore, refreshToken: string, allDevices: boolean, jwtSecret: string, actor?: AuthUser | null) {
  const db = store.get();
  revokeExpiredSessions(db);

  const { session, payload } = findRefreshSession(db, refreshToken, jwtSecret);
  const user = db.users.find((item) => item.id === payload.userId);
  assert(user, 401, 'User not found for refresh session.');

  const revokedAt = nowIso();
  const sessionsToRevoke = allDevices
    ? db.refreshSessions.filter((item) => item.userId === payload.userId && !item.revokedAt)
    : [session];

  for (const item of sessionsToRevoke) {
    item.revokedAt = revokedAt;
    item.lastUsedAt = revokedAt;
  }

  appendAudit(db, actor ?? responseUser(user), 'AUTH', payload.userId, allDevices ? 'LOGOUT_ALL_DEVICES' : 'LOGOUT', allDevices ? `User ${user.username} logged out from all devices` : `User ${user.username} logged out`, {
    refreshSessionId: session.id,
    revokedSessionIds: sessionsToRevoke.map((item) => item.id),
    allDevices,
    revokedSessionCount: sessionsToRevoke.length
  });
  await store.save();

  return {
    success: true,
    allDevices,
    revokedSessionCount: sessionsToRevoke.length
  };
}
