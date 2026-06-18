'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Enbox } from '@enbox/api';
import { NewsClient } from '@dwn-news/core';

/**
 * EnboxProvider — DID session for the whole app.
 *
 * Anonymous by default (the front page works with zero identity via
 * published curator snapshots). "Sign in" unlocks/creates a local DWN
 * vault in the browser and yields a NewsClient bound to the user's DID.
 *
 * All Enbox modules are imported dynamically inside handlers so the
 * Next.js server bundle never evaluates browser-only DWN code.
 */

type Status = 'anonymous' | 'connecting' | 'connected';

interface EnboxContextValue {
  status: Status;
  did?: string;
  enbox?: Enbox;
  client?: NewsClient;
  error?: string;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

const EnboxContext = createContext<EnboxContextValue>({
  status: 'anonymous',
  connect: async () => {},
  disconnect: async () => {},
});

const RECONNECT_KEY = 'dwn-news:auto-reconnect';

export function EnboxProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('anonymous');
  const [did, setDid] = useState<string>();
  const [enbox, setEnbox] = useState<Enbox>();
  const [client, setClient] = useState<NewsClient>();
  const [error, setError] = useState<string>();
  const connecting = useRef(false);

  const connect = useCallback(async () => {
    if (connecting.current) return;
    connecting.current = true;
    setStatus('connecting');
    setError(undefined);
    try {
      const { Enbox: EnboxApi } = await import('@enbox/api');
      const { enbox: instance, session } = await EnboxApi.connect({
        password       : 'dwn-news-local-vault',
        createIdentity : true,
        sync           : '30s',
        metadata       : { name: 'DWN News' },
      });
      const newsClient = new NewsClient(instance, session.did);
      await newsClient.configure();
      setEnbox(instance);
      setDid(session.did);
      setClient(newsClient);
      setStatus('connected');
      localStorage.setItem(RECONNECT_KEY, '1');
    } catch (err) {
      setError((err as Error).message);
      setStatus('anonymous');
    } finally {
      connecting.current = false;
    }
  }, []);

  const disconnect = useCallback(async () => {
    localStorage.removeItem(RECONNECT_KEY);
    await enbox?.disconnect().catch(() => {});
    setEnbox(undefined);
    setDid(undefined);
    setClient(undefined);
    setStatus('anonymous');
  }, [enbox]);

  // Silent session restore on revisit.
  useEffect(() => {
    if (localStorage.getItem(RECONNECT_KEY) === '1') void connect();
  }, [connect]);

  return (
    <EnboxContext.Provider value={{ status, did, enbox, client, error, connect, disconnect }}>
      {children}
    </EnboxContext.Provider>
  );
}

export function useEnbox(): EnboxContextValue {
  return useContext(EnboxContext);
}

// ── Anonymous DWN reader (shared, lazy) ──────────────────────────────────────

let anonymousDwn: Promise<{ records: { query: (req: any) => Promise<any> } }> | undefined;

export function getAnonymousDwn() {
  anonymousDwn ??= import('@enbox/api').then(({ Enbox: EnboxApi }) => EnboxApi.anonymous().dwn);
  return anonymousDwn;
}
