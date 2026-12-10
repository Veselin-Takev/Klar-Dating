import type { NextFunction, Request, Response } from 'express';

export enum UserRole {
  USER = 'user',
  MODERATOR = 'moderator',
  ADMIN = 'admin',
  SUPER_ADMIN = 'super_admin',
}

export function rbacGuard(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as Request & { user?: { role?: string; roles?: string[] } }).user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const assigned = new Set<string>([
      ...(user.role ? [user.role] : []),
      ...(Array.isArray(user.roles) ? user.roles : []),
      UserRole.USER,
    ]);
    if (allowedRoles.some((role) => assigned.has(role))) {
      next();
      return;
    }
    res.status(403).json({ error: 'Forbidden' });
  };
}
