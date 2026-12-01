import { createClient } from '@supabase/supabase-js';

const supabaseUrl  = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnon = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl) {
  throw new Error(
    '[LabShare] Missing VITE_SUPABASE_URL. ' +
    'Set it as a build-time environment variable (Render: Environment tab, ' +
    'then "Clear build cache & deploy").'
  );
}
if (!supabaseAnon) {
  throw new Error(
    '[LabShare] Missing VITE_SUPABASE_ANON_KEY. ' +
    'Set it as a build-time environment variable (Render: Environment tab, ' +
    'then "Clear build cache & deploy").'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnon);
