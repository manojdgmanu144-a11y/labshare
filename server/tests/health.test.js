/**
 * tests/health.test.js
 *
 * Unit tests for the /api/health response logic.
 * Tests the pure "supabaseConfigured" determination and the
 * "supabaseReachable" probe behaviour with a mocked fetch.
 *
 * We test the logic in isolation without spinning up Express.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// ── Pure helper: mirrors the supabaseConfigured logic in index.js ─────────────

function isConfigured(url) {
  return (
    typeof url === 'string' &&
    url.length > 0 &&
    !url.includes('your-project') &&
    !url.endsWith('/')
  );
}

describe('supabaseConfigured logic', () => {
  test('returns true for a valid Supabase URL', () => {
    assert.ok(isConfigured('https://abc123.supabase.co'));
  });

  test('returns false when URL is empty string', () => {
    assert.ok(!isConfigured(''));
  });

  test('returns false when URL contains "your-project"', () => {
    assert.ok(!isConfigured('https://your-project.supabase.co'));
  });

  test('returns false when URL has a trailing slash', () => {
    assert.ok(!isConfigured('https://abc123.supabase.co/'));
  });

  test('returns false when URL is undefined/null', () => {
    assert.ok(!isConfigured(undefined));
    assert.ok(!isConfigured(null));
  });
});

// ── supabaseReachable + supabaseKeyValid probe logic ─────────────────────────
//
// Mirrors the async probe inside the /api/health handler (index.js).
// We inject a fake Supabase client to avoid any real network call.

/**
 * Mirrors the health handler's probe logic.
 * fakeSupabase.queryResult = { error: null } → reachable=true, keyValid=true
 * fakeSupabase.queryResult = { error: {...} } → reachable=true, keyValid=false
 * fakeSupabase.throws                        → reachable=false, keyValid=false
 */
async function probeHealth(configured, fakeSupabase) {
  let supabaseReachable = false;
  let supabaseKeyValid  = false;
  if (configured) {
    try {
      const { error } = await fakeSupabase();
      supabaseReachable = true;
      supabaseKeyValid  = !error;
    } catch (_) {
      supabaseReachable = false;
      supabaseKeyValid  = false;
    }
  }
  return { supabaseReachable, supabaseKeyValid };
}

describe('supabaseReachable + supabaseKeyValid probe', () => {
  test('both true when query succeeds (no error)', async () => {
    const fake = async () => ({ error: null });
    const { supabaseReachable, supabaseKeyValid } = await probeHealth(true, fake);
    assert.ok(supabaseReachable);
    assert.ok(supabaseKeyValid);
  });

  test('reachable=true, keyValid=false when query returns an error (e.g. invalid key)', async () => {
    const fake = async () => ({ error: { message: 'Invalid API key' } });
    const { supabaseReachable, supabaseKeyValid } = await probeHealth(true, fake);
    assert.ok(supabaseReachable);
    assert.ok(!supabaseKeyValid);
  });

  test('both false when client throws (network error or AbortError)', async () => {
    const fake = async () => { throw new Error('ECONNREFUSED'); };
    const { supabaseReachable, supabaseKeyValid } = await probeHealth(true, fake);
    assert.ok(!supabaseReachable);
    assert.ok(!supabaseKeyValid);
  });

  test('both false when not configured', async () => {
    const fake = async () => { throw new Error('should not be called'); };
    const { supabaseReachable, supabaseKeyValid } = await probeHealth(false, fake);
    assert.ok(!supabaseReachable);
    assert.ok(!supabaseKeyValid);
  });
});

// ── seedDemoUsers config validation logic ─────────────────────────────────────
//
// Mirrors the startup checks in server/scripts/seedDemoUsers.js without
// running the script (which would need real env vars and network).

function validateSeedConfig({ url, key }) {
  if (!url)                          return 'SUPABASE_URL is not set';
  if (url.includes('your-project'))  return 'SUPABASE_URL contains placeholder';
  if (url.endsWith('/'))             return 'SUPABASE_URL must not have trailing slash';
  if (!key)                          return 'SUPABASE_SERVICE_KEY is not set';
  return null; // valid
}

describe('seedDemoUsers config validation', () => {
  test('valid config returns null', () => {
    assert.equal(validateSeedConfig({ url: 'https://abc.supabase.co', key: 'secret' }), null);
  });

  test('missing URL returns error', () => {
    assert.match(validateSeedConfig({ url: '', key: 'secret' }), /not set/);
  });

  test('placeholder URL returns error', () => {
    assert.match(validateSeedConfig({ url: 'https://your-project.supabase.co', key: 'secret' }), /placeholder/);
  });

  test('trailing slash returns error', () => {
    assert.match(validateSeedConfig({ url: 'https://abc.supabase.co/', key: 'secret' }), /trailing slash/);
  });

  test('missing service key returns error', () => {
    assert.match(validateSeedConfig({ url: 'https://abc.supabase.co', key: '' }), /not set/);
  });
});
