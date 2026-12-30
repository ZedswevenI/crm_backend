import jwt from 'jsonwebtoken';
import crypto from 'crypto';

import { ACCESS_SECRET, REFRESH_SECRET } from '../config/secrets.js';

// Lean identity token — authorization data (isAdmin/permissions) lives server-side in the permission
// cache, keyed by CRN (userId), not in the token itself. See src/services/permissionCache.service.js.
export const signAccessToken = (user) =>
  jwt.sign(
    {
      userId: user._id,
      CRN: user.userId,
      email: user.email,
      tenantId: user.tenantId,
      roleLevel: user.roleLevel,
      staffId: user.staffId,
      name: user.name
    },
    ACCESS_SECRET,
    { expiresIn: '1d' }
  );

export const signRefreshToken = (user) =>
  jwt.sign(
    {
      userId: user._id,
      CRN: user.userId,
      email: user.email,
      roleLevel: user.roleLevel,
      staffId: user.staffId,
      name: user.name
    },
    REFRESH_SECRET,
    { expiresIn: '7d' }
  );

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const verifyAccessToken = (token) => jwt.verify(token, ACCESS_SECRET);

export const verifyRefreshToken = (token) => jwt.verify(token, REFRESH_SECRET);
