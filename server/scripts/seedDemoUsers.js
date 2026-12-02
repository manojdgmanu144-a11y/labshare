/**
 * server/scripts/seedDemoUsers.js
 *
 * Creates (or repairs) the two throwaway demo accounts in Supabase Auth and
 * ensures matching rows exist in public.profiles.
 *
 * Usage:
 *   cd server
 *   npm run seed:demo
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_KEY in server/.env (or in the
 * shell environment).  Never prints the service key.
 */

'use strict';

const path = require('path');
// Load server/.env relative to this file's location (scripts/ → server/)
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { createClient } = require('@supabase/supabase-js');

// ── Config validation ────────────────────────────────────────────────────────

const SUPABASE_URL         = process.env.SUPABASE_URL         || '';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

if (!SUPABASE_URL) {
  console.error('ERROR: SUPABASE_URL is not set. Add it to server/.env.');
  process.exit(1);
}
if (SUPABASE_URL.includes('your-project')) {
  console.error('ERROR: SUPABASE_URL still contains the placeholder "your-project". Set the real URL.');
  process.exit(1);
}
if (SUPABASE_URL.endsWith('/')) {
  console.error('ERROR: SUPABASE_URL must not have a trailing slash. Remove it and retry.');
  process.exit(1);
}
if (!SUPABASE_SERVICE_KEY) {
  console.error('ERROR: SUPABASE_SERVICE_KEY is not set. Add it to server/.env.');
  process.exit(1);
}

// ── Supabase admin client ────────────────────────────────────────────────────

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession:   false,
  },
});

// ── Demo user definitions ────────────────────────────────────────────────────

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Demo1234!';

const DEMO_USERS = [
  {
    email:      process.env.DEMO_STUDENT_EMAIL || 'student@demo.edu',
    password:   DEMO_PASSWORD,
    name:       'Demo Student',
    role:       'student',
    department: 'Electronics Engineering',
  },
  {
    email:      process.env.DEMO_FACULTY_EMAIL || 'faculty@demo.edu',
    password:   DEMO_PASSWORD,
    name:       'Demo Faculty',
    role:       'faculty',
    department: 'Electronics Engineering',
  },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Finds an existing auth user by email using listUsers (paginated).
 * Returns the user object or null.
 */
async function findUserByEmail(email) {
  const { data, error } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(`listUsers failed: ${error.message}`);
  return data.users.find(u => u.email === email) ?? null;
}

/**
 * Creates or repairs one demo user, then upserts their profile row.
 */
async function seedUser(def) {
  const { email, password, name, role, department } = def;
  let userId;

  // ── 1. Create or update auth user ──────────────────────────
  const existing = await findUserByEmail(email);

  if (existing) {
    // Update password and ensure email is confirmed
    const { data, error } = await supabase.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
    });
    if (error) throw new Error(`updateUserById(${email}): ${error.message}`);
    userId = data.user.id;
    console.log(`  [updated]  ${email}  (id: ${userId})`);
  } else {
    // Create brand-new user
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name, role, department },
    });
    if (error) throw new Error(`createUser(${email}): ${error.message}`);
    userId = data.user.id;
    console.log(`  [created]  ${email}  (id: ${userId})`);
  }

  // ── 2. Upsert the profile row ───────────────────────────────
  // The signup trigger may have already created a stub; this overwrites it
  // with the correct name/role/department regardless.
  const { error: profileErr } = await supabase
    .from('profiles')
    .upsert({ id: userId, name, role, department }, { onConflict: 'id' });

  if (profileErr) throw new Error(`profile upsert(${email}): ${profileErr.message}`);
  console.log(`  [profile]  ${name} / ${role} / ${department}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\nLabShare — Seeding demo users');
  console.log(`Supabase URL: ${SUPABASE_URL}`);
  console.log('─'.repeat(50));

  let failed = false;

  for (const user of DEMO_USERS) {
    console.log(`\n→ ${user.email}`);
    try {
      await seedUser(user);
      console.log(`  ✓ Done`);
    } catch (err) {
      console.error(`  ✗ FAILED: ${err.message}`);
      failed = true;
    }
  }

  console.log('\n' + '─'.repeat(50));
  if (failed) {
    console.error('One or more users could not be seeded. See errors above.');
    process.exit(1);
  } else {
    console.log('All demo users seeded successfully.\n');
  }
}

main();
