import { createContext, useContext, useEffect, useState, useCallback } from 'react';

/**
 * Authentication context.
 *
 * All auth calls go to our own Express API (/api/auth/*) with relative URLs.
 * The client never calls Supabase directly — no VITE_SUPABASE_* env vars needed.
 *
 * Session token is kept in:
 *   - React state (for the current tab)
 *   - sessionStorage (survives page refresh within the same tab, cleared on close)
 *
 * On first mount, if a token exists in sessionStorage, it is verified with
 * GET /api/auth/me before showing any protected content. This prevents
 * stale/expired tokens from being silently accepted.
 *
 * profile = { id, name, role, department }
 * loading  = true while verifying an existing session on startup
 */

const AuthContext = createContext(null);

const SESSION_KEY = 'labshare_token';
const PROFILE_KEY = 'labshare_profile';

/** Wraps fetch for the /api/auth routes. Never throws for network errors — always returns {ok, data, error}. */
async function authFetch(path, body) {
  try {
    const res = await fetch(path, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || `Request failed (${res.status})` };
    }
    return { ok: true, data };
  } catch (_networkErr) {
    return { ok: false, error: "Can't reach the server — please check your connection and try again." };
  }
}

export function AuthProvider({ children }) {
  // Restore from sessionStorage on first render (survives F5, cleared on tab close)
  const [token,   setToken]   = useState(() => sessionStorage.getItem(SESSION_KEY) ?? null);
  const [profile, setProfile] = useState(() => {
    try {
      const raw = sessionStorage.getItem(PROFILE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  // loading=true while we verify an existing token from sessionStorage on startup.
  // ProtectedRoute renders nothing until this resolves, preventing redirect flicker.
  const [loading, setLoading] = useState(() => !!sessionStorage.getItem(SESSION_KEY));

  // On mount, verify any saved token with the server.
  // If the token is expired or invalid, clear the session so the user is sent
  // to /auth instead of silently failing on every protected API call.
  useEffect(() => {
    const savedToken = sessionStorage.getItem(SESSION_KEY);
    if (!savedToken) {
      setLoading(false);
      return;
    }

    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${savedToken}` },
    })
      .then(res => {
        if (!res.ok) throw new Error('session invalid');
        return res.json();
      })
      .then(({ profile: serverProfile }) => {
        setToken(savedToken);
        setProfile(serverProfile);
      })
      .catch(() => {
        // Token is expired or invalid — clear everything
        setToken(null);
        setProfile(null);
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(PROFILE_KEY);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // runs once on mount only

  // Persist token + profile to sessionStorage whenever they change
  useEffect(() => {
    if (token)   sessionStorage.setItem(SESSION_KEY,  token);
    else         sessionStorage.removeItem(SESSION_KEY);
  }, [token]);

  useEffect(() => {
    if (profile) sessionStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    else         sessionStorage.removeItem(PROFILE_KEY);
  }, [profile]);

  function _applySession({ token: tok, profile: prof }) {
    setToken(tok);
    setProfile(prof);
  }

  function _clearSession() {
    setToken(null);
    setProfile(null);
  }

  async function signUp({ email, password, name, role, department }) {
    const { ok, data, error } = await authFetch('/api/auth/signup', {
      email, password, name, role, department,
    });
    if (!ok) throw new Error(error);
    _applySession(data);
  }

  async function signIn({ email, password }) {
    const { ok, data, error } = await authFetch('/api/auth/login', { email, password });
    if (!ok) throw new Error(error);
    _applySession(data);
  }

  async function demoLogin(role) {
    const { ok, data, error } = await authFetch('/api/auth/demo-login', { role });
    if (!ok) throw new Error(error);
    _applySession(data);
  }

  function signOut() {
    _clearSession();
  }

  /** Returns the JWT access token for protected API calls. */
  const getToken = useCallback(() => token, [token]);

  return (
    <AuthContext.Provider value={{ token, profile, loading, signUp, signIn, demoLogin, signOut, getToken }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
