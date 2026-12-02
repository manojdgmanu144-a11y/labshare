const supabase = require('../services/supabase');

/**
 * Verifies the Bearer JWT, then loads the user's profile (name, role,
 * department) in a single query and attaches both to the request.
 *
 * If the profile row is missing (e.g. demo users created in the Supabase
 * dashboard without user_metadata, before the trigger ran), it is auto-created
 * from auth.user metadata so the user is never stuck at a 403.
 *
 * After this middleware:
 *   req.user        — Supabase auth user object
 *   req.profile     — { id, name, role, department }
 *   req.token       — the raw JWT (passed to downstream calls if needed)
 */
async function authenticate(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Missing authentication token' });
  }

  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data?.user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  const user = data.user;

  // Load role + profile in one query so requireRole() pays no extra DB cost.
  let { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .select('id, name, role, department')
    .eq('id', user.id)
    .single();

  // Auto-heal: if profile row is missing, create it from auth user metadata.
  // This handles demo users created in the Supabase dashboard (no trigger),
  // or any user whose signup trigger failed silently.
  if (profileErr || !profile) {
    const meta = user.user_metadata ?? {};
    const name       = meta.name       || user.email?.split('@')[0] || 'User';
    const role       = meta.role       || 'student';
    const department = meta.department || 'Other';

    const { data: created, error: createErr } = await supabase
      .from('profiles')
      .upsert({ id: user.id, name, role, department }, { onConflict: 'id' })
      .select('id, name, role, department')
      .single();

    if (createErr || !created) {
      return res.status(403).json({
        error: 'User profile could not be found or created. Please contact support.',
      });
    }
    profile = created;
  }

  req.user    = user;
  req.profile = profile;
  req.token   = token;
  next();
}

module.exports = { authenticate };
