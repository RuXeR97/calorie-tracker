import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { KalorieApi } from './api';
import { type ConnectionSettings, EMPTY_SETTINGS, loadSettings, saveSettings } from './settings';

interface ConnectionContextValue {
  ready: boolean;
  settings: ConnectionSettings;
  api: KalorieApi;
  update: (settings: ConnectionSettings) => Promise<void>;
  /** Licznik zmian danych — ekrany odświeżają się, gdy rośnie. */
  revision: number;
  bump: () => void;
}

const ConnectionContext = createContext<ConnectionContextValue | null>(null);

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<ConnectionSettings>(EMPTY_SETTINGS);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    loadSettings().then((loaded) => {
      setSettings(loaded);
      setReady(true);
    });
  }, []);

  const api = useMemo(() => new KalorieApi(settings), [settings]);

  const update = useCallback(async (next: ConnectionSettings) => {
    await saveSettings(next);
    setSettings(next);
  }, []);

  const bump = useCallback(() => setRevision((r) => r + 1), []);

  const value = useMemo(
    () => ({ ready, settings, api, update, revision, bump }),
    [ready, settings, api, update, revision, bump],
  );
  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection(): ConnectionContextValue {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error('useConnection poza ConnectionProvider');
  return ctx;
}
