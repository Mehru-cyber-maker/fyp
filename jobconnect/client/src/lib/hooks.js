import { useCallback, useEffect, useState } from 'react';

// Loads data and exposes loading/error/reload. Re-runs when `deps` change.
export function useFetch(fn, deps = []) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const run = useCallback(async () => {
    set((s) => ({ ...s, loading: true, error: null }));
    try { set({ data: await fn(), error: null, loading: false }); }
    catch (e) { set({ data: null, error: e, loading: false }); }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    (async () => {
      set((s) => ({ ...s, loading: true, error: null }));
      try { const d = await fn(); if (live) set({ data: d, error: null, loading: false }); }
      catch (e) { if (live) set({ data: null, error: e, loading: false }); }
    })();
    return () => { live = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: run };
}
