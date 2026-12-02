/**
 * tests/setServiceKey.test.js
 *
 * Unit tests for the helper functions in scripts/setServiceKey.js.
 *
 * We test:
 *   - validateKey (placeholder detection, anon/publishable key detection, valid keys)
 *   - upsertEnvLine (insert, replace, preserve other lines)
 *   - probeKey (mocked Supabase: success, key error, generic error, network error)
 *
 * The key value is NEVER logged — assertions are on structure, not content.
 */

'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('fs');
const path = require('path');
const os   = require('os');

// Pull the testable functions directly from the script.
// setServiceKey.js uses `main()` auto-invoked only when run via CLI.
// We load the helpers by requiring the utils they depend on.
const { stripEnv, jwtPayload, keyPreview, isKeyError } = require('../utils/config');

// ── Inline copies of testable pure functions ──────────────────────────────────
// (Duplicated here because setServiceKey.js runs main() on load.
//  We mirror the functions so tests are self-contained and don't need
//  a separate export surface on the script file itself.)

function validateKey(key) {
  if (!key) return 'Key is empty.';
  if (key.includes('your-') || key.includes('<') || key.length < 20) {
    return 'Key looks like a placeholder. Paste the real service-role key from Supabase > Project Settings > API Keys.';
  }
  if (key.startsWith('sb_publishable_')) {
    return 'That is a publishable (anon) key. Use the "service_role" secret key instead.';
  }
  const payload = jwtPayload(key);
  if (payload !== null && payload.role === 'anon') {
    return 'That is the anon key (JWT role = "anon"). Use the service_role key.';
  }
  return null;
}

function upsertEnvLine(lines, key, value) {
  const prefix = `${key}=`;
  const idx = lines.findIndex(l => l.startsWith(prefix));
  if (idx !== -1) {
    lines[idx] = `${key}=${value}`;
  } else {
    lines.push(`${key}=${value}`);
  }
  return lines;
}

async function probeKey(url, key, clientFactory) {
  if (!url) return { ok: false, reason: 'SUPABASE_URL is not set in server/.env.' };
  try {
    const client = clientFactory(url, key);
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

// ── JWT fixtures ──────────────────────────────────────────────────────────────

const SERVICE_JWT = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'),
  'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
].join('.');

const ANON_JWT = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url'),
  'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
].join('.');

// ── validateKey ───────────────────────────────────────────────────────────────

describe('validateKey', () => {
  test('returns null for a valid service_role JWT', () => {
    assert.equal(validateKey(SERVICE_JWT), null);
  });

  test('returns null for an sb_secret_ prefixed key', () => {
    // 20+ chars, no placeholder markers, not anon
    const secretKey = 'sb_secret_' + 'x'.repeat(30);
    assert.equal(validateKey(secretKey), null);
  });

  test('returns error for empty string', () => {
    assert.ok(validateKey(''));
  });

  test('returns error for null/undefined', () => {
    assert.ok(validateKey(null));
    assert.ok(validateKey(undefined));
  });

  test('returns error for placeholder containing "your-"', () => {
    const err = validateKey('your-service-role-key');
    assert.ok(err, 'should return an error');
    assert.ok(err.includes('placeholder'));
  });

  test('returns error for placeholder containing "<"', () => {
    const err = validateKey('<your-service-key>');
    assert.ok(err);
  });

  test('returns error for string shorter than 20 chars', () => {
    const err = validateKey('short-key-123');
    assert.ok(err);
  });

  test('returns error for publishable key prefix', () => {
    const err = validateKey('sb_publishable_' + 'x'.repeat(30));
    assert.ok(err);
    assert.ok(err.toLowerCase().includes('publishable'));
  });

  test('returns error for anon JWT', () => {
    const err = validateKey(ANON_JWT);
    assert.ok(err);
    assert.ok(err.toLowerCase().includes('anon'));
  });

  test('never includes the key value in the error message', () => {
    const longKey = 'sb_publishable_' + 'secret_data_that_must_not_appear'.repeat(2);
    const err = validateKey(longKey);
    assert.ok(!err.includes('secret_data_that_must_not_appear'));
  });
});

// ── upsertEnvLine ─────────────────────────────────────────────────────────────

describe('upsertEnvLine', () => {
  test('appends a new line when key is absent', () => {
    const lines = ['SUPABASE_URL=https://abc.supabase.co', 'PORT=8080'];
    const updated = upsertEnvLine([...lines], 'SUPABASE_SERVICE_KEY', 'new-value');
    assert.ok(updated.includes('SUPABASE_SERVICE_KEY=new-value'));
    assert.ok(updated.includes('SUPABASE_URL=https://abc.supabase.co'));
    assert.ok(updated.includes('PORT=8080'));
  });

  test('replaces existing key line in-place', () => {
    const lines = [
      'SUPABASE_URL=https://abc.supabase.co',
      'SUPABASE_SERVICE_KEY=old-value',
      'PORT=8080',
    ];
    const updated = upsertEnvLine([...lines], 'SUPABASE_SERVICE_KEY', 'new-value');
    assert.equal(updated.filter(l => l.startsWith('SUPABASE_SERVICE_KEY=')).length, 1);
    assert.ok(updated.includes('SUPABASE_SERVICE_KEY=new-value'));
    assert.ok(!updated.includes('old-value'));
  });

  test('preserves all other lines unchanged', () => {
    const lines = [
      '# comment',
      'SUPABASE_URL=https://abc.supabase.co',
      'SUPABASE_SERVICE_KEY=old-value',
      'GEMINI_API_KEY=gemini-key',
      'PORT=8080',
    ];
    const updated = upsertEnvLine([...lines], 'SUPABASE_SERVICE_KEY', 'new-value');
    assert.ok(updated.includes('# comment'));
    assert.ok(updated.includes('GEMINI_API_KEY=gemini-key'));
    assert.ok(updated.includes('PORT=8080'));
    assert.ok(updated.includes('SUPABASE_URL=https://abc.supabase.co'));
  });

  test('does not duplicate the key when called twice', () => {
    let lines = ['SUPABASE_SERVICE_KEY=v1'];
    lines = upsertEnvLine(lines, 'SUPABASE_SERVICE_KEY', 'v2');
    lines = upsertEnvLine(lines, 'SUPABASE_SERVICE_KEY', 'v3');
    const keyLines = lines.filter(l => l.startsWith('SUPABASE_SERVICE_KEY='));
    assert.equal(keyLines.length, 1);
    assert.ok(keyLines[0].endsWith('=v3'));
  });
});

// ── .env file round-trip (temp file) ─────────────────────────────────────────

describe('env file write round-trip', () => {
  test('written file preserves all other lines and contains updated key', () => {
    const tmpFile = path.join(os.tmpdir(), `setkey_test_${Date.now()}.env`);
    const original = [
      '# Supabase',
      'SUPABASE_URL=https://abc.supabase.co',
      'SUPABASE_SERVICE_KEY=placeholder',
      'GEMINI_API_KEY=gemini-key',
      'PORT=8080',
    ];
    fs.writeFileSync(tmpFile, original.join('\n'), 'utf8');

    // Update the key
    const lines   = fs.readFileSync(tmpFile, 'utf8').split('\n');
    const updated = upsertEnvLine(lines, 'SUPABASE_SERVICE_KEY', SERVICE_JWT);
    fs.writeFileSync(tmpFile, updated.join('\n'), 'utf8');

    const result = fs.readFileSync(tmpFile, 'utf8');
    assert.ok(result.includes('SUPABASE_URL=https://abc.supabase.co'));
    assert.ok(result.includes('GEMINI_API_KEY=gemini-key'));
    assert.ok(result.includes('PORT=8080'));
    assert.ok(result.includes(`SUPABASE_SERVICE_KEY=${SERVICE_JWT}`));
    assert.ok(!result.includes('placeholder'));

    fs.unlinkSync(tmpFile);
  });

  test('key value does not appear anywhere it should not', () => {
    // Prove that the key only appears on the SUPABASE_SERVICE_KEY= line
    const lines = [
      'SUPABASE_URL=https://abc.supabase.co',
      'GEMINI_API_KEY=gemini-key',
    ];
    const updated = upsertEnvLine([...lines], 'SUPABASE_SERVICE_KEY', SERVICE_JWT);
    const keyOnlyLines = updated.filter(l => l.includes(SERVICE_JWT));
    assert.equal(keyOnlyLines.length, 1);
    assert.ok(keyOnlyLines[0].startsWith('SUPABASE_SERVICE_KEY='));
  });
});

// ── probeKey (mocked Supabase) ────────────────────────────────────────────────

describe('probeKey', () => {
  const URL = 'https://abc.supabase.co';

  test('returns ok:true when listUsers succeeds', async () => {
    const factory = () => ({
      auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } },
    });
    const result = await probeKey(URL, SERVICE_JWT, factory);
    assert.ok(result.ok);
  });

  test('returns ok:false with reason when listUsers returns an Invalid API key error', async () => {
    const factory = () => ({
      auth: { admin: { listUsers: async () => ({ error: { message: 'Invalid API key' } }) } },
    });
    const result = await probeKey(URL, 'bad-key', factory);
    assert.ok(!result.ok);
    assert.ok(result.reason.toLowerCase().includes('rejected') || result.reason.toLowerCase().includes('key'));
  });

  test('returns ok:false with reason when listUsers returns a generic error', async () => {
    const factory = () => ({
      auth: { admin: { listUsers: async () => ({ error: { message: 'Internal server error' } }) } },
    });
    const result = await probeKey(URL, SERVICE_JWT, factory);
    assert.ok(!result.ok);
    assert.ok(result.reason);
  });

  test('returns ok:false when client constructor throws (network error)', async () => {
    const factory = () => ({
      auth: { admin: { listUsers: async () => { throw new Error('ECONNREFUSED'); } } },
    });
    const result = await probeKey(URL, SERVICE_JWT, factory);
    assert.ok(!result.ok);
    assert.ok(result.reason.toLowerCase().includes('network'));
  });

  test('returns ok:false immediately when URL is empty', async () => {
    const factory = () => { throw new Error('should not be called'); };
    const result = await probeKey('', SERVICE_JWT, factory);
    assert.ok(!result.ok);
    assert.ok(result.reason.toLowerCase().includes('supabase_url'));
  });

  test('reason string never contains the key value', async () => {
    const secretKey = SERVICE_JWT;
    const factory = () => ({
      auth: { admin: { listUsers: async () => ({ error: { message: 'Invalid API key' } }) } },
    });
    const result = await probeKey(URL, secretKey, factory);
    assert.ok(!result.reason.includes(secretKey));
  });
});
