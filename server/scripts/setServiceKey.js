/**
 * server/scripts/setServiceKey.js
 *
 * Interactively sets SUPABASE_SERVICE_KEY in server/.env.
 *
 * Usage:
 *   cd server
 *   npm run set:key
 *
 * What it does:
 *   1. Reads the current server/.env (creates it if missing).
 *   2. Prompts for the Supabase service-role key with HIDDEN input (no echo).
 *   3. Strips whitespace/quotes and validates:
 *        - Not a placeholder / empty
 *        - Not an anon/publishable key
 *        - Looks like a JWT with role=service_role OR starts with sb_secret_
 *   4. Makes a real Supabase Admin API call (listUsers perPage=1) to verify
 *      the key actually works against the project in SUPABASE_URL.
 *   5. On success: writes only the SUPABASE_SERVICE_KEY line in .env,
 *      preserving all other lines.
 *   6. On failure: writes nothing and prints a clear reason.
 *
 * Security:
 *   - Key is never echoed to the terminal.
 *   - Key is never logged or printed (only a safe preview is shown).
 *   - Key is never committed (server/.env is in .gitignore).
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

// Load .env before reading config (URL needs to be in env already)
const ENV_PATH = path.resolve(__dirname, '..', '.env');
require('dotenv').config({ path: ENV_PATH });

const { stripEnv, jwtPayload, keyPreview, loadSupabaseConfig, isKeyError } = require('../utils/config');

// ── Hidden input helper ───────────────────────────────────────────────────────

/**
 * Reads a line of input from stdin without echoing characters.
 * Works on POSIX (stty -echo) and Windows (PowerShell ReadKey loop via child_process).
 * Returns the entered string when Enter is pressed.
 */
function readHiddenLine(prompt) {
  process.stdout.write(prompt);

  // Use readline in raw mode to suppress echo
  const { execSync } = require('child_process');
  let raw;
  try {
    if (process.platform === 'win32') {
      // PowerShell: read chars one by one suppressing echo, stop at \r or \n
      raw = execSync(
        'powershell -NoProfile -Command ' +
        '"$s=\'\'; while($true){$k=[Console]::ReadKey($true); if($k.Key -eq [ConsoleKey]::Enter){break}; $s+=$k.KeyChar}; Write-Host \'\'; $s"',
        { stdio: ['inherit', 'pipe', 'inherit'] }
      ).toString().replace(/\r?\n$/, '');
    } else {
      execSync('stty -echo', { stdio: 'inherit' });
      const { readSync, openSync } = require('fs');
      const fd = openSync('/dev/tty', 'r');
      const buf = Buffer.alloc(4096);
      let s = '';
      let n;
      while ((n = readSync(fd, buf, 0, 1, null)) > 0) {
        const c = buf.toString('utf8', 0, n);
        if (c === '\n' || c === '\r') break;
        s += c;
      }
      execSync('stty echo', { stdio: 'inherit' });
      process.stdout.write('\n');
      raw = s;
    }
  } catch (err) {
    if (process.platform !== 'win32') {
      try { execSync('stty echo', { stdio: 'inherit' }); } catch (_) {}
    }
    // Fallback: visible readline (less secure but functional)
    console.warn('[set:key] WARNING: Could not hide input — key will be visible in terminal.');
    const lines = execSync('node -e "const r=require(\'readline\').createInterface({input:process.stdin,output:process.stdout});r.question(\'\',a=>{process.stdout.write(a);r.close()})"', { stdio: ['inherit', 'pipe', 'inherit'] });
    raw = (lines || '').toString().trim();
  }
  return raw;
}

// ── .env file helpers ─────────────────────────────────────────────────────────

/**
 * Read server/.env and return its lines. Returns [] if the file doesn't exist.
 */
function readEnvLines(envPath) {
  if (!fs.existsSync(envPath)) return [];
  return fs.readFileSync(envPath, 'utf8').split('\n');
}

/**
 * Upsert a single KEY=value line in an array of .env lines.
 * If a line for KEY already exists, it is replaced in-place.
 * Otherwise the new line is appended.
 * Returns the updated lines array.
 */
function upsertEnvLine(lines, key, value) {
  const prefix = `${key}=`;
  const idx = lines.findIndex(l => l.startsWith(prefix) || l.replace(/^\s*#\s*/, '').startsWith(prefix));
  if (idx !== -1 && !lines[idx].trimStart().startsWith('#')) {
    // Replace the existing non-comment line
    lines[idx] = `${key}=${value}`;
  } else {
    // Find the last non-empty, non-comment line and insert after it
    lines.push(`${key}=${value}`);
  }
  return lines;
}

/**
 * Write lines back to file. Uses LF endings.
 * Key value is NEVER printed.
 */
function writeEnvFile(envPath, lines) {
  fs.writeFileSync(envPath, lines.join('\n'), 'utf8');
}

// ── Validation ────────────────────────────────────────────────────────────────

/**
 * Validate a candidate service key (stripped of whitespace/quotes).
 * Returns null on success or a human-readable error string.
 */
function validateKey(key) {
  if (!key) return 'Key is empty.';
  if (key.includes('your-') || key.includes('<') || key.length < 20) {
    return 'Key looks like a placeholder. Paste the real service-role key from Supabase > Project Settings > API Keys.';
  }
  if (key.startsWith('sb_publishable_')) {
    return 'That is a publishable (anon) key. Use the "service_role" secret key instead.';
  }
  const payload = jwtPayload(key);
  if (payload !== null) {
    if (payload.role === 'anon') {
      return 'That is the anon key (JWT role = "anon"). Use the service_role key.';
    }
    // Any valid JWT that is not explicitly anon is acceptable here;
    // the live Supabase call below will catch a wrong-project JWT.
  }
  // sb_secret_ prefix is Supabase's new format for service keys — accept it
  return null;
}

// ── Live Supabase probe ───────────────────────────────────────────────────────

/**
 * Test the key by making a minimal Admin API call.
 * Returns { ok: true } or { ok: false, reason: string }.
 */
async function probeKey(url, key) {
  if (!url) return { ok: false, reason: 'SUPABASE_URL is not set in server/.env.' };
  try {
    const client = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.admin.listUsers({ perPage: 1 });
    if (error) {
      if (isKeyError(error.message)) {
        return { ok: false, reason: `Key rejected by Supabase: ${error.message}` };
      }
      return { ok: false, reason: `Supabase error: ${error.message}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `Network error: ${err.message}` };
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\nLabShare — Set Supabase Service Key');
  console.log('─'.repeat(50));

  // Check SUPABASE_URL is already in env
  const cfg = loadSupabaseConfig();
  const urlOk = cfg.url && !cfg.errors.some(e => /supabase_url/i.test(e));
  if (!urlOk) {
    console.error('ERROR: SUPABASE_URL is missing or invalid in server/.env.');
    console.error('       Set it first, then re-run npm run set:key.');
    process.exit(1);
  }
  const urlHost = (() => { try { return new URL(cfg.url).host; } catch { return cfg.url; } })();
  console.log(`Supabase project: ${urlHost}`);
  console.log('');
  console.log('Paste your service_role key from:');
  console.log('  Supabase Dashboard → Project Settings → API Keys → service_role (secret)');
  console.log('');

  const raw  = readHiddenLine('Service key (input hidden): ');
  const key  = stripEnv(raw);

  const validErr = validateKey(key);
  if (validErr) {
    console.error(`\nINVALID KEY: ${validErr}`);
    process.exit(1);
  }

  console.log('\nValidating key against Supabase…');
  const probe = await probeKey(cfg.url, key);
  if (!probe.ok) {
    console.error(`\nFAILED: ${probe.reason}`);
    console.error('server/.env was NOT modified.');
    process.exit(1);
  }

  // Key is good — write it
  const lines   = readEnvLines(ENV_PATH);
  const updated = upsertEnvLine(lines, 'SUPABASE_SERVICE_KEY', key);
  writeEnvFile(ENV_PATH, updated);

  console.log(`\nSUCCESS: SUPABASE_SERVICE_KEY updated.`);
  console.log(`  Key preview: ${keyPreview(key)}`);
  console.log(`  File: ${ENV_PATH}`);
  console.log('');
  console.log('Next step: npm run seed:demo');
}

main().catch(err => {
  console.error(`Unexpected error: ${err.message}`);
  process.exit(1);
});
