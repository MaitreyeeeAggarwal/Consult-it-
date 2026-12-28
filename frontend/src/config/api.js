const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim();

/**
 * Configurable backend base URL for deployed environments (e.g. Vercel -> Render).
 * Empty string locally so Vite's `/api` dev proxy keeps working seamlessly.
 */
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

export function apiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export default API_BASE_URL;
