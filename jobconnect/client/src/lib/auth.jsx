import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, refreshSession, setAccessToken, setAuthLostHandler } from './api.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => { setUser(await api('/auth/me')); }, []);

  useEffect(() => {
    setAuthLostHandler(() => setUser(null));
    (async () => {
      const s = await refreshSession(); // restores the session from the HttpOnly refresh cookie
      if (s) { try { await loadMe(); } catch { setUser(null); } }
      setReady(true);
    })();
  }, [loadMe]);

  const value = useMemo(() => {
    const login = async (email, password) => {
      const d = await api('/auth/login', { method: 'POST', body: { email, password }, auth: false });
      setAccessToken(d.accessToken);
      await loadMe();
      return d.user;
    };
    return {
    user, ready, reload: loadMe, login,
    async register(form) {
      await api('/auth/register', { method: 'POST', body: form, auth: false });
      return login(form.email, form.password);
    },
    async logout() {
      try { await api('/auth/logout', { method: 'POST' }); } finally { setAccessToken(null); setUser(null); }
    },
    };
  }, [user, ready, loadMe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
