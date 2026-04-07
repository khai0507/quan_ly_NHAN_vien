import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import { AppError, assert } from './errors';
import { AuthUser, Role } from './types';

export type AuthenticatedRequest = Request & { user?: AuthUser };

export function signToken(
  user: { id: number; username: string; role: Role; fullName: string; employeeId?: number },
  jwtSecret: string
): string {
  return jwt.sign(
    {
      userId: user.id,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
      employeeId: user.employeeId
    },
    jwtSecret,
    { expiresIn: '8h' }
  );
}

export function authGuard(jwtSecret: string, allowedRoles?: Role[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new AppError(401, 'Missing bearer token.'));
      return;
    }

    try {
      const token = header.slice('Bearer '.length);
      const payload = jwt.verify(token, jwtSecret) as AuthUser;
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
