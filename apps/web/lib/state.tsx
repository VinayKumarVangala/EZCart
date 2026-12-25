'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api, type StoreRef, type User } from './api';

export interface Place {
  label: string;
  lat: number;
  lng: number;
}
export const PLACES: Place[] = [
  { label: 'Madhapur', lat: 17.4483, lng: 78.3915 },
  { label: 'Banjara Hills', lat: 17.4156, lng: 78.4347 },
  { label: 'Jubilee Hills', lat: 17.4326, lng: 78.4071 },
  { label: 'Gachibowli', lat: 17.4401, lng: 78.3489 },
  { label: 'Kukatpally', lat: 17.4948, lng: 78.3996 },
  { label: 'Ameerpet', lat: 17.4375, lng: 78.4483 },
  { label: 'Secunderabad', lat: 17.4399, lng: 78.4983 },
  { label: 'Charminar', lat: 17.3616, lng: 78.4747 },
  { label: 'Dilsukhnagar', lat: 17.3688, lng: 78.5247 },
];
export interface CartLine {
  offerId: string;
  productId: string;
  name: string;
  category: string;
  pricePaise: number;
  stock: number;
  quantity: number;
}
export interface Cart {
  store: Pick<StoreRef, 'id' | 'name' | 'area'> | null;
  lines: CartLine[];
}
const EMPTY: Cart = { store: null, lines: [] };

interface AppState {
  ready: boolean;
  user: User | null;
  devPanel: boolean;
  setSession(s: { user: User | null; devPanel: boolean }): void;
  place: Place;
  setPlace(p: Place): void;
  cart: Cart;
  /** Returns false when the cart holds another store's items; pass replace to start over. */
  add(store: StoreRef, line: Omit<CartLine, 'quantity'>, replace?: boolean): boolean;
  setQuantity(offerId: string, quantity: number): void;
  setCart(c: Cart): void;
  toast(message: string): void;
}
const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

function load<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<{ user: User | null; devPanel: boolean }>({ user: null, devPanel: false });
  const [place, setPlaceState] = useState<Place>(PLACES[0]!);
  const [cart, setCartState] = useState<Cart>(EMPTY);
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setPlaceState(load('ezcart.place', PLACES[0]!));
    setCartState(load('ezcart.cart', EMPTY));
    api<{ user: User | null; devPanel: boolean }>('/auth/me')
      .then(setSession, () => {})
      .finally(() => setReady(true));
  }, []);

  const setPlace = useCallback((p: Place) => {
    setPlaceState(p);
    localStorage.setItem('ezcart.place', JSON.stringify(p));
  }, []);
  const setCart = useCallback((c: Cart) => {
    const next = c.lines.length === 0 ? EMPTY : c;
    setCartState(next);
    localStorage.setItem('ezcart.cart', JSON.stringify(next));
  }, []);
  const toast = useCallback((m: string) => {
    setNote(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), 3500);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      ready,
      ...session,
      setSession,
      place,
      setPlace,
      cart,
      setCart,
      toast,
      add(store, line, replace = false) {
        if (cart.store && cart.store.id !== store.id && !replace) return false;
        const lines = cart.store?.id === store.id ? cart.lines : [];
        const existing = lines.find((l) => l.offerId === line.offerId);
        const quantity = Math.min((existing?.quantity ?? 0) + 1, line.stock, 20);
        setCart({
          store: { id: store.id, name: store.name, area: store.area },
          lines: existing ? lines.map((l) => (l === existing ? { ...line, quantity } : l)) : [...lines, { ...line, quantity }],
        });
        return true;
      },
      setQuantity(offerId, quantity) {
        setCart({
          ...cart,
          lines: cart.lines.flatMap((l) => (l.offerId !== offerId ? [l] : quantity < 1 ? [] : [{ ...l, quantity: Math.min(quantity, l.stock, 20) }])),
        });
      },
    }),
    [ready, session, place, setPlace, cart, setCart, toast],
  );

  return (
    <Ctx value={value}>
      {children}
      <div className="toast" role="status" aria-live="polite" data-show={note !== null}>
        {note}
      </div>
    </Ctx>
  );
}

/** Loads data for `path` (null = wait). Stale responses are aborted, and old data stays visible on reload. */
export function useApi<T>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const last = useRef(path);
  useEffect(() => {
    if (path === null) return;
    if (last.current !== path) setData(undefined);
    last.current = path;
    const abort = new AbortController();
    setLoading(true);
    api<T>(path, { signal: abort.signal }).then(
      (d) => {
        setData(d);
        setError(undefined);
        setLoading(false);
      },
      (e: ApiError) => {
        if (e.name !== 'AbortError') {
          setError(e);
          setLoading(false);
        }
      },
    );
    return () => abort.abort();
  }, [path, tick]);
  useEffect(() => {
    if (!pollMs) return;
    const t = setInterval(() => {
      if (!document.hidden) setTick((n) => n + 1);
    }, pollMs);
    return () => clearInterval(t);
  }, [pollMs]);
  return { data, error, loading, reload: useCallback(() => setTick((n) => n + 1), []) };
}
