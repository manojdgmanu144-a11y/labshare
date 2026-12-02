/**
 * server/routes/auth.js
 *
 * Authentication routes — mounted at /api/auth.
 * Uses the Supabase service-role client server-side only.
 * Never sends SUPABASE_SERVICE_KEY or any secret to the client.
 *
 * POST /api/auth/signup      { name, role, department, email, password }
 * POST /api/auth/login       { email, password }
 * POST /api/auth/demo-login  { role: 'student' | 'faculty' }
 */
const express   = require('express');
const router    = express.Router();
const rateLimit = require('express-rate-limit');
const supabase  = require('../services/supabase');
const { requireString, requireMaxLength, sanitiseError } = require('../utils/validate');
const { isKeyError } = require('../utils/config');
const { authenticate } = require('../middleware/auth');

// ── Shared constants ─────────────────────────────────────────

const VALID_ROLES = ['student', 'faculty'];

const VALID_DEPARTMENTS = [
  'Electronics Engineering',
  'Computer Science',
  'Mechanical Engineering',
  'Biomedical Engineering',
  'Physics',
  'Other',
];

// Email regex — RFC 5322 simplified; rejects obvious non-emails.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Auth-specific rate limiter ───────────────────────────────
// Tight limit: 10 attempts per IP per 15 min.
const authLimiter = rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             10,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { error: 'Too many auth attempts, please try again later.' },
});

// ── Shared input validation helpers ─────────────────────────

/**
 * Validate and normalise auth inputs.
 * Throws a 400 error on the first invalid field.
 */
function validateEmail(raw) {
  const email = requireString(raw, 'email').toLowerCase();
  if (!EMAIL_RE.test(email)) {
    throw Object.assign(new Error('email must be a valid email address'), { status: 400 });
  }
  return email;
}

function validatePassword(raw) {
  const pw = requireString(raw, 'password');
  if (pw.length < 8) {
    throw Object.assign(new Error('password must be at least 8 characters'), { status: 400 });
  }
  if (pw.length > 72) {
    // bcrypt silently truncates at 72 bytes; reject rather than mislead.
    throw Object.assign(new Error('password must be 72 characters or fewer'), { status: 400 });
  }
  return pw;
}

function validateRole(raw) {
  const role = requireString(raw, 'role');
  if (!VALID_ROLES.includes(role)) {
    throw Object.assign(new Error(`role must be one of: ${VALID_ROLES.join(', ')}`), { status: 400 });
  }
  return role;
}

function validateDepartment(raw) {
  const dept = requireString(raw, 'department');
  if (!VALID_DEPARTMENTS.includes(dept)) {
    throw Object.assign(
      new Error(`department must be one of: ${VALID_DEPARTMENTS.join(', ')}`),
      { status: 400 }
    );
  }
  return dept;
}

// ── POST /api/auth/signup ────────────────────────────────────

router.post('/signup', authLimiter, async (req, res) => {
  try {
    const name       = requireMaxLength(requireString(req.body.name, 'name'), 'name', 80);
    const role       = validateRole(req.body.role);
    const department = validateDepartment(req.body.department);
    const email      = validateEmail(req.body.email);
    const password   = validatePassword(req.body.password);

    // Create the auth user; email_confirm: true skips the confirmation email.
    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name, role, department },
    });

    if (authErr) {
      if (isKeyError(authErr.message)) {
        return res.status(500).json({ error: 'Server configuration error — please contact the administrator.' });
      }
      // Duplicate email → 409; everything else → 400
      const status = authErr.message?.toLowerCase().includes('already') ? 409 : 400;
      return res.status(status).json({ error: authErr.message });
    }

    const userId = authData.user.id;

    // Upsert the profile row (may already exist if trigger ran).
    await supabase.from('profiles').upsert({
      id: userId, name, role, department,
    }, { onConflict: 'id' });

    // Sign in immediately so the client gets a usable token.
    const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
      email, password,
    });
    if (signInErr) {
      return res.status(500).json({ error: 'Account created but sign-in failed — please log in manually.' });
    }

    res.status(201).json({
      token:   signInData.session.access_token,
      profile: { id: userId, name, role, department },
    });
  } catch (err) {
    const { status, message } = sanitiseError(err);
    res.status(status).json({ error: message });
  }
});

// ── POST /api/auth/login ─────────────────────────────────────

router.post('/login', authLimiter, async (req, res) => {
  try {
    const email    = validateEmail(req.body.email);
    const password = validatePassword(req.body.password);

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      // Don't distinguish "wrong email" from "wrong password" (enumeration risk).
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, name, role, department')
      .eq('id', data.user.id)
      .single();

    res.json({
      token:   data.session.access_token,
      profile: profile ?? { id: data.user.id, name: data.user.email, role: 'student', department: 'Other' },
    });
  } catch (err) {
    const { status, message } = sanitiseError(err);
    res.status(status).json({ error: message });
  }
});

// ── POST /api/auth/demo-login ────────────────────────────────

router.post('/demo-login', authLimiter, async (req, res) => {
  try {
    const role = validateRole(req.body.role);

    const email    = role === 'faculty'
      ? (process.env.DEMO_FACULTY_EMAIL || 'faculty@demo.edu')
      : (process.env.DEMO_STUDENT_EMAIL || 'student@demo.edu');
    const password = process.env.DEMO_PASSWORD || 'Demo1234!';

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      if (isKeyError(error.message)) {
        return res.status(500).json({ error: 'Server configuration error — please contact the administrator.' });
      }
      return res.status(503).json({
        error: 'Demo account is not set up yet. Ask the admin to run the seed script.',
      });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, name, role, department')
      .eq('id', data.user.id)
      .single();

    res.json({
      token:   data.session.access_token,
      profile: profile ?? { id: data.user.id, name: email, role, department: 'Other' },
    });
  } catch (err) {
    const { status, message } = sanitiseError(err);
    res.status(status).json({ error: message });
  }
});

// ── GET /api/auth/me ─────────────────────────────────────────
// Verifies the current token and returns the user's profile.
// Used by AuthContext on startup to validate a saved session token.
// Returns 401 if the token is missing/expired/invalid.

router.get('/me', authenticate, (req, res) => {
  res.json({ profile: req.profile });
});

module.exports = router;
