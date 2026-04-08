import { AppError, assert } from './errors';
import { appendAudit, nextId } from './logic';
import { AppStore, AuthUser, Database, RefreshSession, User } from './types';
import { hashToken, signAccessToken, signRefreshToken, verifyRefreshToken } from './auth';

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
  const payload = verifyRefreshToken(refreshToken, jwtSecret);
  const session = db.refreshSessions.find((item) => item.id === payload.sessionId && item.userId === payload.userId);
  assert(session, 401, 'Refresh token không hợp lệ.');
  assert(!session.revokedAt, 401, 'Phiên đăng nhập đã được đăng xuất.');
  assert(!isExpired(session.expiresAt), 401, 'Refresh token đã hết hạn.');
  assert(session.tokenHash === hashToken(refreshToken), 401, 'Refresh token không hợp lệ.');
  return { payload, session };
}

export async function loginWithRefreshToken(store: AppStore, username: string, password: string, jwtSecret: string) {
  const db = store.get();
  revokeExpiredSessions(db);
  const user = db.users.find((item) => item.username === username && item.password === password);

  assert(user, 401, 'Invalid username or password.');
  assert(user.status === 'ACTIVE', 403, 'Account is inactive.');

  const { session, refreshToken } = createRefreshSession(db, user, jwtSecret);
  const authUser = responseUser(user);

  appendAudit(db, authUser, 'AUTH', user.id, 'LOGIN', `User ${user.username} logged in`, {
    username: user.username,
    refreshSessionId: session.id,
    activeRefreshSessions: activeRefreshSessions(db, user.id).length
  });
  await store.save();

  return {
    accessToken: signAccessToken(user, jwtSecret),
    refreshToken,
    user: authUser,
    refreshSession: sanitizeRefreshSession(session),
    demoAccounts: db.users.map((item) => ({ username: item.username, role: item.role, password: item.password, status: item.status }))
  };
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

export async function logoutRefreshSession(store: AppStore, refreshToken: string, jwtSecret: string, actor?: AuthUser | null) {
  const db = store.get();
  revokeExpiredSessions(db);

  try {
    const { session, payload } = findRefreshSession(db, refreshToken, jwtSecret);
    const user = db.users.find((item) => item.id === payload.userId);
    session.revokedAt = nowIso();
    session.lastUsedAt = session.revokedAt;

    appendAudit(db, actor ?? (user ? responseUser(user) : null), 'AUTH', payload.userId, 'LOGOUT', `User ${user?.username ?? payload.userId} logged out`, {
      refreshSessionId: session.id
    });
    await store.save();
    return { success: true };
  } catch (error) {
    if (error instanceof AppError && error.status === 401) {
      return { success: true };
    }
    throw error;
  }
}
