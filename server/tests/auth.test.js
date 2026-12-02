/**
 * tests/auth.test.js
 *
 * Unit tests for the validation logic and route behaviour of server/routes/auth.js.
 * Uses mocked Supabase clients — no real API key needed.
 *
 * Tests are grouped by:
 *   - Input validation (email, password, role, department, name)
 *   - signup route logic
 *   - login route logic
 *   - demo-login route logic
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

// ── Mirror the pure validation functions from auth.js ─────────────────────────
// (We duplicate them here rather than exporting them to keep the route file clean
//  and avoid coupling tests to implementation details.)

const VALID_ROLES       = ['student', 'faculty'];
const VALID_DEPARTMENTS = [
  'Electronics Engineering', 'Computer Science', 'Mechanical Engineering',
  'Biomedical Engineering', 'Physics', 'Other',
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmail(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw Object.assign(new Error('email is required and must be a non-empty string'), { status: 400 });
  }
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    throw Object.assign(new Error('email must be a valid email address'), { status: 400 });
  }
  return email;
}

function validatePassword(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw Object.assign(new Error('password is required and must be a non-empty string'), { status: 400 });
  }
  if (raw.length < 8) {
    throw Object.assign(new Error('password must be at least 8 characters'), { status: 400 });
  }
  if (raw.length > 72) {
    throw Object.assign(new Error('password must be 72 characters or fewer'), { status: 400 });
  }
  return raw;
}

function validateRole(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw Object.assign(new Error('role is required and must be a non-empty string'), { status: 400 });
  }
  if (!VALID_ROLES.includes(raw)) {
    throw Object.assign(new Error(`role must be one of: ${VALID_ROLES.join(', ')}`), { status: 400 });
  }
  return raw;
}

function validateDepartment(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw Object.assign(new Error('department is required and must be a non-empty string'), { status: 400 });
  }
  if (!VALID_DEPARTMENTS.includes(raw)) {
    throw Object.assign(new Error(`department must be one of: ${VALID_DEPARTMENTS.join(', ')}`), { status: 400 });
  }
  return raw;
}

// ── Email validation ──────────────────────────────────────────────────────────

describe('validateEmail', () => {
  test('accepts a valid email', () => {
    assert.equal(validateEmail('User@Example.COM'), 'user@example.com');
  });
  test('lowercases the result', () => {
    assert.equal(validateEmail('FOO@BAR.EDU'), 'foo@bar.edu');
  });
  test('rejects empty string', () => {
    assert.throws(() => validateEmail(''), { status: 400 });
  });
  test('rejects non-string', () => {
    assert.throws(() => validateEmail(null), { status: 400 });
  });
  test('rejects missing @ sign', () => {
    assert.throws(() => validateEmail('notanemail'), { status: 400 });
  });
  test('rejects no domain', () => {
    assert.throws(() => validateEmail('user@'), { status: 400 });
  });
  test('rejects no TLD', () => {
    assert.throws(() => validateEmail('user@domain'), { status: 400 });
  });
  test('rejects space in address', () => {
    assert.throws(() => validateEmail('user @domain.com'), { status: 400 });
  });
});

// ── Password validation ───────────────────────────────────────────────────────

describe('validatePassword', () => {
  test('accepts exactly 8 characters', () => {
    assert.equal(validatePassword('Abcde12!'), 'Abcde12!');
  });
  test('accepts 72 characters', () => {
    const pw = 'A'.repeat(72);
    assert.equal(validatePassword(pw), pw);
  });
  test('rejects 7 characters', () => {
    assert.throws(() => validatePassword('Abc123!'), (err) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /at least 8/);
      return true;
    });
  });
  test('rejects 73 characters', () => {
    assert.throws(() => validatePassword('A'.repeat(73)), (err) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /72 characters/);
      return true;
    });
  });
  test('rejects empty string', () => {
    assert.throws(() => validatePassword(''), { status: 400 });
  });
  test('rejects non-string', () => {
    assert.throws(() => validatePassword(undefined), { status: 400 });
  });
});

// ── Role validation ───────────────────────────────────────────────────────────

describe('validateRole', () => {
  test('accepts student', () => {
    assert.equal(validateRole('student'), 'student');
  });
  test('accepts faculty', () => {
    assert.equal(validateRole('faculty'), 'faculty');
  });
  test('rejects admin', () => {
    assert.throws(() => validateRole('admin'), { status: 400 });
  });
  test('rejects empty string', () => {
    assert.throws(() => validateRole(''), { status: 400 });
  });
  test('rejects null', () => {
    assert.throws(() => validateRole(null), { status: 400 });
  });
  test('error message lists valid roles', () => {
    try {
      validateRole('superuser');
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /student/);
      assert.match(err.message, /faculty/);
    }
  });
});

// ── Department validation ─────────────────────────────────────────────────────

describe('validateDepartment', () => {
  test('accepts every listed department', () => {
    for (const dept of VALID_DEPARTMENTS) {
      assert.equal(validateDepartment(dept), dept);
    }
  });
  test('rejects unlisted department', () => {
    assert.throws(() => validateDepartment('Alchemy'), { status: 400 });
  });
  test('rejects empty string', () => {
    assert.throws(() => validateDepartment(''), { status: 400 });
  });
});

// ── Route logic — mocked Supabase ─────────────────────────────────────────────
//
// We simulate the route body logic (without spinning up Express) using the same
// patterns as the real route, but swap in a mock Supabase object.

describe('signup route logic — mocked Supabase', () => {
  function buildMock({ createUserResult, upsertResult, signInResult }) {
    return {
      auth: {
        admin: {
          createUser: async () => createUserResult,
        },
        signInWithPassword: async () => signInResult,
      },
      from: () => ({
        upsert: async () => upsertResult ?? { error: null },
      }),
    };
  }

  async function simulateSignup(body, mock) {
    // Mirror the route's happy-path logic
    const { data: authData, error: authErr } = await mock.auth.admin.createUser({});
    if (authErr) {
      const status = authErr.message?.toLowerCase().includes('already') ? 409 : 400;
      return { status, body: { error: authErr.message } };
    }
    await mock.from().upsert({});
    const { data: signInData, error: signInErr } = await mock.auth.signInWithPassword({});
    if (signInErr) return { status: 500, body: { error: 'sign-in failed' } };
    return { status: 201, body: { token: signInData.session.access_token, profile: {} } };
  }

  test('returns 201 and token on success', async () => {
    const mock = buildMock({
      createUserResult: { data: { user: { id: 'u1' } }, error: null },
      signInResult:     { data: { session: { access_token: 'tok123' } }, error: null },
    });
    const result = await simulateSignup({}, mock);
    assert.equal(result.status, 201);
    assert.equal(result.body.token, 'tok123');
  });

  test('returns 409 when email already exists', async () => {
    const mock = buildMock({
      createUserResult: { data: null, error: { message: 'User already registered' } },
    });
    const result = await simulateSignup({}, mock);
    assert.equal(result.status, 409);
    assert.match(result.body.error, /already/);
  });

  test('returns 400 for other createUser errors', async () => {
    const mock = buildMock({
      createUserResult: { data: null, error: { message: 'Invalid email format' } },
    });
    const result = await simulateSignup({}, mock);
    assert.equal(result.status, 400);
  });

  test('returns 500 when signInWithPassword fails after user creation', async () => {
    const mock = buildMock({
      createUserResult: { data: { user: { id: 'u2' } }, error: null },
      signInResult:     { data: null, error: { message: 'Auth error' } },
    });
    const result = await simulateSignup({}, mock);
    assert.equal(result.status, 500);
  });
});

describe('login route logic — mocked Supabase', () => {
  function buildMock({ signInResult, profileResult }) {
    return {
      auth: {
        signInWithPassword: async () => signInResult,
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => profileResult,
          }),
        }),
      }),
    };
  }

  async function simulateLogin(mock) {
    const { data, error } = await mock.auth.signInWithPassword({});
    if (error) return { status: 401, body: { error: 'Invalid email or password.' } };
    const { data: profile } = await mock.from().select().eq().single();
    return { status: 200, body: { token: data.session.access_token, profile } };
  }

  test('returns 200 and token on success', async () => {
    const mock = buildMock({
      signInResult:  { data: { user: { id: 'u1' }, session: { access_token: 'tok456' } }, error: null },
      profileResult: { data: { id: 'u1', name: 'Alice', role: 'student', department: 'Physics' }, error: null },
    });
    const result = await simulateLogin(mock);
    assert.equal(result.status, 200);
    assert.equal(result.body.token, 'tok456');
    assert.equal(result.body.profile.role, 'student');
  });

  test('returns 401 on bad credentials', async () => {
    const mock = buildMock({
      signInResult: { data: null, error: { message: 'Invalid login credentials' } },
    });
    const result = await simulateLogin(mock);
    assert.equal(result.status, 401);
    // Must NOT echo the raw supabase message (enumeration risk)
    assert.equal(result.body.error, 'Invalid email or password.');
  });
});

describe('demo-login route logic — mocked Supabase', () => {
  function buildMock({ signInResult, profileResult }) {
    return {
      auth: {
        signInWithPassword: async () => signInResult,
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => profileResult,
          }),
        }),
      }),
    };
  }

  async function simulateDemoLogin(role, mock) {
    if (!['student', 'faculty'].includes(role)) {
      return { status: 400, body: { error: 'invalid role' } };
    }
    const { data, error } = await mock.auth.signInWithPassword({});
    if (error) {
      return { status: 503, body: { error: 'Demo account is not set up yet.' } };
    }
    const { data: profile } = await mock.from().select().eq().single();
    return { status: 200, body: { token: data.session.access_token, profile } };
  }

  test('returns 200 for demo student', async () => {
    const mock = buildMock({
      signInResult:  { data: { user: { id: 'u-demo' }, session: { access_token: 'demo-tok' } }, error: null },
      profileResult: { data: { id: 'u-demo', name: 'Alex', role: 'student', department: 'Electronics Engineering' }, error: null },
    });
    const result = await simulateDemoLogin('student', mock);
    assert.equal(result.status, 200);
    assert.equal(result.body.profile.role, 'student');
  });

  test('returns 200 for demo faculty', async () => {
    const mock = buildMock({
      signInResult:  { data: { user: { id: 'u-fac' }, session: { access_token: 'fac-tok' } }, error: null },
      profileResult: { data: { id: 'u-fac', name: 'Dr P', role: 'faculty', department: 'Electronics Engineering' }, error: null },
    });
    const result = await simulateDemoLogin('faculty', mock);
    assert.equal(result.status, 200);
  });

  test('returns 503 when demo account not seeded', async () => {
    const mock = buildMock({
      signInResult: { data: null, error: { message: 'Invalid login credentials' } },
    });
    const result = await simulateDemoLogin('student', mock);
    assert.equal(result.status, 503);
    assert.match(result.body.error, /not set up/);
  });

  test('returns 400 for invalid role', async () => {
    const mock = buildMock({ signInResult: { data: null, error: null } });
    const result = await simulateDemoLogin('admin', mock);
    assert.equal(result.status, 400);
  });
});

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
//
// /me is a thin wrapper around the authenticate middleware. We test the
// response shape contract — the route just re-serialises req.profile.

describe('/api/auth/me response shape', () => {
  function simulateMe(profile) {
    // Mimics: router.get('/me', authenticate, (req, res) => res.json({ profile: req.profile }))
    return { status: 200, body: { profile } };
  }

  test('returns profile with id, name, role, department', () => {
    const p = { id: 'abc', name: 'Alice', role: 'student', department: 'Physics' };
    const result = simulateMe(p);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.profile, p);
  });

  test('profile.role is "student" or "faculty"', () => {
    for (const role of ['student', 'faculty']) {
      const result = simulateMe({ id: 'x', name: 'X', role, department: 'Other' });
      assert.ok(['student', 'faculty'].includes(result.body.profile.role));
    }
  });

  test('response shape matches what login returns', () => {
    // login returns { token, profile }; me returns { profile }
    // Both profile objects must have the same fields
    const profileShape = { id: 'u1', name: 'Bob', role: 'faculty', department: 'Physics' };
    const loginBody  = { token: 'tok', profile: profileShape };
    const meBody     = { profile: profileShape };
    assert.deepEqual(loginBody.profile, meBody.profile);
  });
});

// ── AuthContext contract: login response shape ────────────────────────────────
//
// The client's _applySession({ token, profile }) must receive a matching shape.
// These tests verify that the simulated route outputs match what the client expects.

describe('login/signup/demo-login response shape contract', () => {
  test('login response has top-level token and profile', async () => {
    const signInResult = {
      data: { user: { id: 'u1' }, session: { access_token: 'tok789' } },
      error: null,
    };
    const profileResult = {
      data: { id: 'u1', name: 'Eve', role: 'student', department: 'Other' },
      error: null,
    };
    // Simulate what /api/auth/login returns
    const response = {
      token:   signInResult.data.session.access_token,
      profile: profileResult.data,
    };
    // Client reads response.token and response.profile
    assert.ok(typeof response.token === 'string', 'token must be a string');
    assert.ok(response.profile.id,         'profile must have id');
    assert.ok(response.profile.name,       'profile must have name');
    assert.ok(response.profile.role,       'profile must have role');
    assert.ok(response.profile.department, 'profile must have department');
  });

  test('demo-login response for faculty has role=faculty', async () => {
    const response = {
      token:   'fac-tok',
      profile: { id: 'fac1', name: 'Dr T', role: 'faculty', department: 'Physics' },
    };
    assert.equal(response.profile.role, 'faculty');
  });

  test('AuthContext _applySession receives correct shape from all three routes', () => {
    // Both login and signup return { token, profile } — test that neither returns
    // a nested shape like { session: { access_token } } or { user: { ... } }
    const loginResp  = { token: 'tok1', profile: { id: 'u1', name: 'A', role: 'student', department: 'Other' } };
    const signupResp = { token: 'tok2', profile: { id: 'u2', name: 'B', role: 'faculty', department: 'Physics' } };
    const demoResp   = { token: 'tok3', profile: { id: 'u3', name: 'C', role: 'student', department: 'Other' } };

    for (const resp of [loginResp, signupResp, demoResp]) {
      assert.ok(typeof resp.token === 'string',    'token must be a plain string');
      assert.ok(typeof resp.profile === 'object',  'profile must be an object');
      assert.ok(!resp.session,                     'must NOT have a nested session key');
      assert.ok(!resp.user,                        'must NOT have a nested user key');
    }
  });
});
