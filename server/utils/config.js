/**
 * server/utils/config.js
 *
 * Single source of truth for reading, normalising, and validating the
 * Supabase environment variables.
 *
 * Rules:
 *  - Accepts both SUPABASE_SERVICE_KEY and SUPABASE_SERVICE_ROLE_KEY
 *    (the latter is Supabase's own default name in their dashboard copy).
 *    SUPABASE_SERVICE_KEY takes precedence when both are set.
 *  - Strips surrounding whitespace, newlines, and accidental quote chars.
 *  - Removes a trailing slash from SUPABASE_URL.
 *  - Detects placeholders and anon/publishable keys.
 *  - Logs the first 6 characters + length of the key for diagnostics;
 *    never logs the full key.
 */

'use strict';

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Remove surrounding whitespace, newlines, and stray quote characters. */
function stripEnv(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').replace(/[\r\n]/g, '');
}

/** Decode the payload of a JWT without verifying the signature. */
function jwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    // Node ≥ 16 has atob via globalThis; use Buffer as the universal fallback.
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Safe key preview: first 6 chars + total length. */
function keyPreview(key) {
  if (!key) return '(empty)';
  return `${key.slice(0, 6)}… (${key.length} chars)`;
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Read, normalise, and validate Supabase config from process.env.
 * Returns a result object — never throws.
 *
 * @returns {{
 *   url:     string,
 *   key:     string,
 *   keyName: string,          // which env var the key came from
 *   errors:  string[],        // fatal problems (server should not start / seed)
 *   warnings: string[],       // non-fatal but suspicious
 * }}
 */
function loadSupabaseConfig() {
  // Prefer SUPABASE_SERVICE_KEY; fall back to SUPABASE_SERVICE_ROLE_KEY.
  const rawUrl  = process.env.SUPABASE_URL             || '';
  const rawKey1 = process.env.SUPABASE_SERVICE_KEY     || '';
  const rawKey2 = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  const keyName = rawKey1 ? 'SUPABASE_SERVICE_KEY' : 'SUPABASE_SERVICE_ROLE_KEY';
  const rawKey  = rawKey1 || rawKey2;

  let url = stripEnv(rawUrl);
  let key = stripEnv(rawKey);

  const errors   = [];
  const warnings = [];

  // ── URL checks ──────────────────────────────────────────────
  if (!url) {
    errors.push('SUPABASE_URL is not set.');
  } else {
    // Remove trailing slash (common copy-paste mistake)
    if (url.endsWith('/')) {
      warnings.push('SUPABASE_URL had a trailing slash — it has been trimmed.');
      url = url.slice(0, -1);
    }
    if (url.includes('your-project') || url.includes('your-') || url.includes('xxx')) {
      errors.push(`SUPABASE_URL looks like a placeholder: ${url}`);
    }
    if (!url.startsWith('https://')) {
      warnings.push('SUPABASE_URL does not start with https://');
    }
  }

  // ── Key checks ───────────────────────────────────────────────
  if (!key) {
    if (rawKey1 || rawKey2) {
      // Set but blank after stripping (e.g. empty string with whitespace)
      errors.push(`${keyName} is set but resolved to an empty string after stripping whitespace/quotes.`);
    } else {
      errors.push('Neither SUPABASE_SERVICE_KEY nor SUPABASE_SERVICE_ROLE_KEY is set.');
    }
  } else {
    // Detect publishable/anon key masquerading as service key
    if (key.startsWith('sb_publishable_')) {
      errors.push(
        `${keyName} looks like a publishable (anon) key — it starts with "sb_publishable_". ` +
        'Use the service_role JWT from Supabase > Settings > API > Service role key.'
      );
    } else {
        // Supabase now issues service keys in two formats:
        //   1. JWT (legacy)   — decodeable; payload.role === 'service_role'
        //   2. sb_secret_...  (new format) — not a JWT, starts with 'sb_secret_'
        if (key.startsWith('sb_secret_')) {
          // New Supabase secret key format — valid, no warning needed
        } else {
          const payload = jwtPayload(key);
          if (payload && payload.role === 'anon') {
            errors.push(
              `${keyName} is the anon key (JWT role = "anon"). ` +
              'Use the service_role key from Supabase > Settings > API Keys.'
            );
          }
          if (payload === null) {
            warnings.push(
              `${keyName} does not look like a known Supabase key format (key preview: ${keyPreview(key)}). ` +
              'Expected a JWT (legacy) or a key starting with sb_secret_ (new format).'
            );
          }
        }
      }
  }

  return { url, key, keyName, errors, warnings };
}

/**
 * Emit startup log lines for config warnings and errors.
 * Never prints the key value.
 */
function logConfigDiagnostics({ url, key, keyName, errors, warnings }) {
  for (const w of warnings) {
    console.warn(`[LabShare] WARN  ${w}`);
  }
  for (const e of errors) {
    console.error(`[LabShare] ERROR ${e}`);
  }
  if (errors.length === 0 && key) {
    const payload = jwtPayload(key);
    const role    = payload?.role ?? 'unknown';
    console.log(
      `[LabShare] Supabase configured: ${url}  |  ${keyName} preview: ${keyPreview(key)}  |  JWT role: ${role}`
    );
  }
}

/**
 * Returns true when a Supabase error message indicates a bad API key
 * (server misconfiguration), not a wrong user password.
 *
 * Supabase returns "Invalid API key" (or variants) when the service-role
 * JWT does not match the project, is malformed, or is expired.
 */
function isKeyError(msg) {
  if (!msg) return false;
  const lc = msg.toLowerCase();
  return (
    lc.includes('invalid api key') ||
    lc.includes('invalid key') ||
    lc.includes('apikey') ||
    lc.includes('jwt') && (lc.includes('invalid') || lc.includes('expired') || lc.includes('malformed'))
  );
}

module.exports = { loadSupabaseConfig, logConfigDiagnostics, isKeyError, stripEnv, jwtPayload, keyPreview };
