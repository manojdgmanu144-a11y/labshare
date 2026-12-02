/**
 * tests/config.test.js
 *
 * Unit tests for server/utils/config.js
 * Tests run with node:test — no external test framework needed.
 */

'use strict';

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  stripEnv,
  jwtPayload,
  keyPreview,
  loadSupabaseConfig,
  isKeyError,
} = require('../utils/config');

// ── stripEnv ──────────────────────────────────────────────────────────────────

describe('stripEnv', () => {
  test('returns empty string for non-string input', () => {
    assert.equal(stripEnv(undefined), '');
    assert.equal(stripEnv(null), '');
    assert.equal(stripEnv(42), '');
  });

  test('trims surrounding whitespace', () => {
    assert.equal(stripEnv('  hello  '), 'hello');
    assert.equal(stripEnv('\thello\n'), 'hello');
  });

  test('strips surrounding single quotes', () => {
    assert.equal(stripEnv("'my-key'"), 'my-key');
  });

  test('strips surrounding double quotes', () => {
    assert.equal(stripEnv('"my-key"'), 'my-key');
  });

  test('strips embedded newlines', () => {
    assert.equal(stripEnv('abc\r\ndef'), 'abcdef');
  });

  test('leaves internal content untouched', () => {
    assert.equal(stripEnv('  eyJhbGciOiJIUzI1NiJ9  '), 'eyJhbGciOiJIUzI1NiJ9');
  });
});

// ── jwtPayload ────────────────────────────────────────────────────────────────

// A minimal JWT with payload {"role":"service_role"} (header.payload.sig)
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

describe('jwtPayload', () => {
  test('decodes a valid service_role JWT', () => {
    const payload = jwtPayload(SERVICE_JWT);
    assert.equal(payload?.role, 'service_role');
  });

  test('decodes a valid anon JWT', () => {
    const payload = jwtPayload(ANON_JWT);
    assert.equal(payload?.role, 'anon');
  });

  test('returns null for a non-JWT string', () => {
    assert.equal(jwtPayload('not-a-jwt'), null);
  });

  test('returns null for empty string', () => {
    assert.equal(jwtPayload(''), null);
  });

  test('returns null for a two-part string (not three parts)', () => {
    assert.equal(jwtPayload('part1.part2'), null);
  });

  test('returns null for a JWT with invalid base64 payload', () => {
    assert.equal(jwtPayload('header.!!!.sig'), null);
  });
});

// ── keyPreview ────────────────────────────────────────────────────────────────

describe('keyPreview', () => {
  test('returns "(empty)" for falsy input', () => {
    assert.equal(keyPreview(''), '(empty)');
    assert.equal(keyPreview(null), '(empty)');
    assert.equal(keyPreview(undefined), '(empty)');
  });

  test('shows first 6 chars and total length', () => {
    const preview = keyPreview('abcdefghij');
    assert.ok(preview.includes('abcdef'));
    assert.ok(preview.includes('10 chars'));
  });

  test('works for a key shorter than 6 chars', () => {
    const preview = keyPreview('abc');
    assert.ok(preview.includes('abc'));
    assert.ok(preview.includes('3 chars'));
  });
});

// ── loadSupabaseConfig ────────────────────────────────────────────────────────

describe('loadSupabaseConfig', () => {
  // Save and restore env vars around each test
  let saved;
  beforeEach(() => {
    saved = {
      SUPABASE_URL:              process.env.SUPABASE_URL,
      SUPABASE_SERVICE_KEY:      process.env.SUPABASE_SERVICE_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('reports errors when both URL and key are missing', () => {
    const { errors } = loadSupabaseConfig();
    assert.ok(errors.some(e => /SUPABASE_URL/i.test(e)));
    assert.ok(errors.some(e => /neither/i.test(e) || /SUPABASE_SERVICE/i.test(e)));
  });

  test('detects placeholder URL', () => {
    process.env.SUPABASE_URL         = 'https://your-project.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = SERVICE_JWT;
    const { errors } = loadSupabaseConfig();
    assert.ok(errors.some(e => /placeholder/i.test(e)));
  });

  test('trims trailing slash from URL', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co/';
    process.env.SUPABASE_SERVICE_KEY = SERVICE_JWT;
    const { url, warnings } = loadSupabaseConfig();
    assert.equal(url, 'https://abc.supabase.co');
    assert.ok(warnings.some(w => /trailing slash/i.test(w)));
  });

  test('detects anon key (JWT role = "anon")', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = ANON_JWT;
    const { errors } = loadSupabaseConfig();
    assert.ok(errors.some(e => /anon/i.test(e)));
  });

  test('accepts service_role JWT key with no errors', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = SERVICE_JWT;
    const { errors } = loadSupabaseConfig();
    assert.equal(errors.length, 0);
  });

  test('accepts new sb_secret_ format key with no errors or warnings', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'sb_secret_' + 'x'.repeat(31);
    const { errors, warnings } = loadSupabaseConfig();
    assert.equal(errors.length, 0);
    assert.equal(warnings.length, 0);
  });

  test('falls back to SUPABASE_SERVICE_ROLE_KEY when primary is absent', () => {
    process.env.SUPABASE_URL              = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_JWT;
    const { key, keyName, errors } = loadSupabaseConfig();
    assert.equal(key, SERVICE_JWT);
    assert.equal(keyName, 'SUPABASE_SERVICE_ROLE_KEY');
    assert.equal(errors.length, 0);
  });

  test('SUPABASE_SERVICE_KEY takes precedence over SUPABASE_SERVICE_ROLE_KEY', () => {
    process.env.SUPABASE_URL              = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY      = SERVICE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = ANON_JWT; // wrong key — should be ignored
    const { key, keyName, errors } = loadSupabaseConfig();
    assert.equal(key, SERVICE_JWT);
    assert.equal(keyName, 'SUPABASE_SERVICE_KEY');
    assert.equal(errors.length, 0);
  });

  test('detects publishable key prefix', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'sb_publishable_abc123';
    const { errors } = loadSupabaseConfig();
    assert.ok(errors.some(e => /publishable/i.test(e)));
  });

  test('strips quotes from key value', () => {
    process.env.SUPABASE_URL         = 'https://abc.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = `"${SERVICE_JWT}"`;
    const { key, errors } = loadSupabaseConfig();
    assert.equal(key, SERVICE_JWT);
    assert.equal(errors.length, 0);
  });
});

// ── isKeyError ────────────────────────────────────────────────────────────────

describe('isKeyError', () => {
  test('returns false for falsy input', () => {
    assert.ok(!isKeyError(''));
    assert.ok(!isKeyError(null));
    assert.ok(!isKeyError(undefined));
  });

  test('matches Supabase "Invalid API key" message', () => {
    assert.ok(isKeyError('Invalid API key'));
    assert.ok(isKeyError('invalid api key'));   // case-insensitive
  });

  test('matches "invalid key" variant', () => {
    assert.ok(isKeyError('invalid key provided'));
  });

  test('matches JWT invalid/expired/malformed messages', () => {
    assert.ok(isKeyError('JWT invalid'));
    assert.ok(isKeyError('JWT expired'));
    assert.ok(isKeyError('JWT malformed'));
  });

  test('does NOT match wrong-password errors', () => {
    assert.ok(!isKeyError('Invalid login credentials'));
    assert.ok(!isKeyError('Email not confirmed'));
  });
});
