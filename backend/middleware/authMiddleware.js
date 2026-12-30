import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';

/**
 * Extracts Bearer access token from Authorization header.
 */
export function extractBearerToken(req) {
  const header = String(req?.headers?.authorization || '').trim();
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/**
 * Factory for Supabase Auth verification middleware.
 * IMPORTANT: The backend uses SUPABASE_SERVICE_ROLE_KEY which BYPASSES Postgres RLS.
 * Therefore, every protected endpoint MUST verify the caller's access token here
 * and derive user identity strictly from req.user.id — NEVER from req.body or req.query.
 */
export function createRequireAuth({
  verifyToken = async (token) => {
    if (!defaultConfigured) {
      const err = new Error('Supabase Auth is not configured on the server.');
      err.status = 503;
      err.code = 'AUTH_NOT_CONFIGURED';
      throw err;
    }
    const { data, error } = await defaultSupabase.auth.getUser(token);
    if (error || !data?.user?.id) {
      return null;
    }
    return {
      id: data.user.id,
      email: data.user.email || null,
    };
  },
} = {}) {
  return async function requireAuth(req, res, next) {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({
        error: 'Authentication required. Provide a valid Authorization: Bearer <token> header.',
        code: 'AUTH_REQUIRED',
      });
    }

    try {
      const user = await verifyToken(token);
      if (!user?.id) {
        return res.status(401).json({
          error: 'Invalid or expired access token.',
          code: 'AUTH_INVALID_TOKEN',
        });
      }
      req.user = user;
      return next();
    } catch (err) {
      const status = err?.status || 503;
      return res.status(status).json({
        error: err?.message || 'Authentication verification failed.',
        code: err?.code || 'AUTH_ERROR',
      });
    }
  };
}

export const requireAuth = createRequireAuth();
