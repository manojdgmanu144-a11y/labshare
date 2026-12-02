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

// ── supabaseReachable probe logic ─────────────────────────────────────────────
//
// Mirrors the async probe inside the /api/health handler.
// We inject a fake fetch to avoid any real network call.

async function probeReachable(url, fakeFetch) {
  if (!isConfigured(url)) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const r = await fakeFetch(`${url}/rest/v1/`, {
      method: 'HEAD',
      headers: { apikey: 'fake-key' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    return r.status < 500;
  } catch (_) {
    return false;
  }
}

describe('supabaseReachable probe', () => {
  const VALID_URL = 'https://abc123.supabase.co';

  test('returns true when probe returns 200', async () => {
    const fakeFetch = async () => ({ status: 200 });
    assert.ok(await probeReachable(VALID_URL, fakeFetch));
  });

  test('returns true when probe returns 401 (misconfigured key but server is up)', async () => {
    const fakeFetch = async () => ({ status: 401 });
    assert.ok(await probeReachable(VALID_URL, fakeFetch));
  });

  test('returns false when probe returns 500', async () => {
    const fakeFetch = async () => ({ status: 500 });
    assert.ok(!await probeReachable(VALID_URL, fakeFetch));
  });

  test('returns false when fetch throws (network error)', async () => {
    const fakeFetch = async () => { throw new Error('ECONNREFUSED'); };
    assert.ok(!await probeReachable(VALID_URL, fakeFetch));
  });

  test('returns false when fetch times out (AbortError)', async () => {
    const fakeFetch = async (_url, { signal }) => {
      await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        setTimeout(() => {/* never resolves naturally */}, 10_000);
      });
    };
    // Use a 20ms timeout in the test to avoid slowing down the suite
    async function probeWithShortTimeout(url, fakeFetch) {
      if (!isConfigured(url)) return false;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 20);
        const r = await fakeFetch(`${url}/rest/v1/`, { method: 'HEAD', headers: {}, signal: ctrl.signal });
        clearTimeout(timer);
        return r.status < 500;
      } catch (_) {
        return false;
      }
    }
    assert.ok(!await probeWithShortTimeout(VALID_URL, fakeFetch));
  });

  test('returns false when URL is not configured', async () => {
    const fakeFetch = async () => { throw new Error('should not be called'); };
    assert.ok(!await probeReachable('', fakeFetch));
    assert.ok(!await probeReachable('https://your-project.supabase.co', fakeFetch));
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
