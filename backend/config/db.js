import { createClient } from '@supabase/supabase-js';
import dns from 'node:dns/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const supabaseKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

const activeUrlVar = process.env.SUPABASE_URL
  ? 'SUPABASE_URL'
  : process.env.NEXT_PUBLIC_SUPABASE_URL
  ? 'NEXT_PUBLIC_SUPABASE_URL'
  : null;
const activeKeyVar = process.env.SUPABASE_SERVICE_ROLE_KEY
  ? 'SUPABASE_SERVICE_ROLE_KEY'
  : process.env.SUPABASE_KEY
  ? 'SUPABASE_KEY'
  : process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ? 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'
  : null;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
  supabaseKey &&
  /^https?:\/\//i.test(supabaseUrl) &&
  !supabaseUrl.includes('placeholder') &&
  !supabaseKey.includes('placeholder')
);

if (!isSupabaseConfigured) {
  console.warn('[DB] Missing or invalid Supabase credentials in .env file!');
} else {
  console.log(`[DB] Supabase configured using ${activeUrlVar} and ${activeKeyVar}.`);
}

export const supabase = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? supabaseKey : 'placeholder'
);

export function classifyPersistenceError(error) {
  const msg = String(error?.message || error?.details || error || '').toLowerCase();
  const code = String(error?.code || error?.cause?.code || '').toUpperCase();

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    msg.includes('enotfound') ||
    msg.includes('getaddrinfo') ||
    msg.includes('dns')
  ) {
    return {
      code: 'SUPABASE_DNS_ERROR',
      retryable: false,
      userMessage: 'Supabase host could not be resolved (DNS error). Check SUPABASE_URL in backend/.env.',
    };
  }

  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || msg.includes('timeout') || msg.includes('fetch failed')) {
    return {
      code: 'SUPABASE_UNREACHABLE',
      retryable: true,
      userMessage: 'Supabase is temporarily unreachable. The report is preserved locally and can be retried.',
    };
  }

  return {
    code: code || 'SUPABASE_ERROR',
    retryable: false,
    userMessage: error?.message || 'Database operation failed.',
  };
}

/**
 * Checks Supabase env config, DNS resolution, and table reachability.
 */
export async function checkSupabaseHealth() {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      status: 'NOT_CONFIGURED',
      host: null,
      error: 'SUPABASE_URL or SUPABASE_KEY is missing or invalid.',
    };
  }

  let host = '';
  try {
    host = new URL(supabaseUrl).hostname;
  } catch {
    return {
      ok: false,
      status: 'INVALID_URL',
      host: supabaseUrl,
      error: `Invalid SUPABASE_URL format: ${supabaseUrl}`,
    };
  }

  try {
    await dns.lookup(host);
  } catch (dnsErr) {
    return {
      ok: false,
      status: 'DNS_FAILED',
      host,
      code: dnsErr.code || 'ENOTFOUND',
      error: `DNS lookup failed for ${host} (${dnsErr.code || dnsErr.message}).`,
    };
  }

  try {
    const { error } = await supabase.from('reports').select('id').limit(1);
    if (error) {
      const isMissingTable = error.code === 'PGRST205' || String(error.message || '').includes('schema cache');
      return {
        ok: false,
        status: isMissingTable ? 'MISSING_SCHEMA' : 'QUERY_FAILED',
        host,
        code: error.code || 'DB_ERROR',
        error: isMissingTable
          ? "Table 'public.reports' does not exist in this Supabase project yet. Run backend/supabase/schema.sql in the Supabase SQL Editor."
          : error.message,
      };
    }
    return { ok: true, status: 'HEALTHY', host };
  } catch (err) {
    const info = classifyPersistenceError(err);
    return { ok: false, status: info.code, host, error: info.userMessage };
  }
}
