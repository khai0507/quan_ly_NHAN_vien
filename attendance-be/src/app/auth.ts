import crypto from 'node:crypto';

import { NextFunction, Request, Response } from 'express';
import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';

import { AppError, assert } from './errors';
import { AuthUser, Role } from './types';

export type AuthenticatedRequest = Request & { user?: AuthUser };

type TokenType = 'access' | 'refresh';

type TokenUser = { id: number; username: string; role: Role; fullName: string; employeeId?: number };

type AccessTokenPayload = AuthUser & JwtPayload & { type: 'access' };
type RefreshTokenPayload = JwtPayload & { type: 'refresh'; userId: number; sessionId: number };

function baseUserPayload(user: TokenUser): AuthUser {
  return {
    userId: user.id,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    employeeId: user.employeeId
  };
}

function signTypedToken(payload: object, jwtSecret: string, expiresIn: SignOptions['expiresIn']): string {
  return jwt.sign(payload, jwtSecret, { expiresIn });
}

export function signAccessToken(user: TokenUser, jwtSecret: string): string {
  return signTypedToken({ ...baseUserPayload(user), type: 'access' }, jwtSecret, (process.env.JWT_ACCESS_EXPIRES_IN || '15m') as SignOptions['expiresIn']);
}

export function signRefreshToken(userId: number, sessionId: number, jwtSecret: string): string {
  return signTypedToken({ type: 'refresh', userId, sessionId }, jwtSecret, (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as SignOptions['expiresIn']);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function verifyAccessToken(token: string, jwtSecret: string): AuthUser {
  const payload = jwt.verify(token, jwtSecret) as AccessTokenPayload;
  assert(payload.type === 'access', 401, 'Invalid access token.');
  return {
    userId: payload.userId,
    username: payload.username,
    role: payload.role,
    fullName: payload.fullName,
    employeeId: payload.employeeId
  };
}

export function verifyRefreshToken(token: string, jwtSecret: string): { userId: number; sessionId: number } {
  const payload = jwt.verify(token, jwtSecret) as RefreshTokenPayload;
  assert(payload.type === 'refresh', 401, 'Invalid refresh token.');
  return { userId: payload.userId, sessionId: payload.sessionId };
}

export function parseBearerToken(header: string | undefined): string {
  assert(header && header.startsWith('Bearer '), 401, 'Missing bearer token.');
  return header.slice('Bearer '.length);
}

export function authGuard(jwtSecret: string, allowedRoles?: Role[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const token = parseBearerToken(req.headers.authorization);
      const payload = verifyAccessToken(token, jwtSecret);
      req.user = payload;
      if (allowedRoles && !allowedRoles.includes(payload.role)) {
        next(new AppError(403, 'You do not have permission for this action.'));
        return;
      }
      next();
    } catch {
      next(new AppError(401, 'Invalid or expired token.'));
    }
  };
}

export function requireUser(req: AuthenticatedRequest): AuthUser {
  assert(req.user, 401, 'Authentication required.');
  return req.user;
}
