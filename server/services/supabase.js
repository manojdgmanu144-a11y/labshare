const { createClient } = require('@supabase/supabase-js');
const { loadSupabaseConfig, logConfigDiagnostics } = require('../utils/config');

const cfg = loadSupabaseConfig();
logConfigDiagnostics(cfg);

if (cfg.errors.length > 0) {
  // Log clearly but don't throw — lets the server start so /api/health works.
  console.error('[LabShare] Supabase client created with invalid config; requests will fail.');
}

// Service-role client — bypasses RLS; used only server-side.
// If the config is bad, the client is still created so the process
// doesn't crash — individual route handlers will surface the errors.
const supabase = createClient(
  cfg.url || 'http://invalid.supabase.co',
  cfg.key || 'invalid-key'
);

module.exports = supabase;
