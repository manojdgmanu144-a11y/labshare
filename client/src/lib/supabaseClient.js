/**
 * This file is intentionally empty.
 *
 * The client no longer calls Supabase directly.
 * All auth and data calls go through the Express API (/api/*) using relative URLs.
 * See client/src/context/AuthContext.jsx and client/src/hooks/useApi.js.
 *
 * The @supabase/supabase-js package has been removed from client/package.json.
 * No VITE_SUPABASE_* environment variables are needed at build time.
 */
