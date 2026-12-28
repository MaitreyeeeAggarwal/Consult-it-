import { classifyPersistenceError, isSupabaseConfigured } from '../config/db.js';

export class PersistenceError extends Error {
  constructor(message, { code = 'SUPABASE_ERROR', retryable = false, status = 500, cause } = {}) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
    this.persistence_status = 'FAILED';
    if (cause) this.cause = cause;
  }

  toJSON() {
    return {
      persistence_status: 'FAILED',
      code: this.code,
      retryable: this.retryable,
      error: this.message,
    };
  }
}

export function assertSupabaseConfigured(clientConfigured = isSupabaseConfigured) {
  if (!clientConfigured) {
    throw new PersistenceError(
      'Supabase is not configured. Operation was not saved.',
      { code: 'SUPABASE_NOT_CONFIGURED', retryable: false, status: 503 }
    );
  }
}

export function wrapPersistenceError(error, operation = 'Database operation') {
  if (error instanceof PersistenceError) return error;
  const info = classifyPersistenceError(error);
  const status = info.retryable || info.code === 'SUPABASE_DNS_ERROR' ? 503 : 500;
  return new PersistenceError(`${operation} failed: ${info.userMessage}`, {
    code: info.code,
    retryable: info.retryable,
    status,
    cause: error,
  });
}

export async function runDbQuery(operation, fn, { configured = isSupabaseConfigured } = {}) {
  assertSupabaseConfigured(configured);
  try {
    const result = await fn();
    if (result?.error) {
      throw wrapPersistenceError(result.error, operation);
    }
    return result;
  } catch (err) {
    throw wrapPersistenceError(err, operation);
  }
}
