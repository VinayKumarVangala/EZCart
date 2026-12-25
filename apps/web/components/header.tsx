'use client';
import { LocateFixed, LogOut, MapPin, Search, ShoppingCart, User } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useId, useState } from 'react';
import { api } from '@/lib/api';
import { PLACES, useApp } from '@/lib/state';

const HOME = {
  customer: ['/orders', 'Orders'],
  merchant: ['/merchant', 'My store'],
  partner: ['/delivery', 'Deliveries'],
  admin: ['/admin', 'Admin'],
} as const;

export function Header() {
  const { user, cart, place, setPlace, setSession, setCart, toast, ready } = useApp();
  const router = useRouter();
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);
  const known = PLACES.some((p) => p.label === place.label);
  const locate = () =>
    navigator.geolocation?.getCurrentPosition(
      (g) => setPlace({ label: 'Current location', lat: g.coords.latitude, lng: g.coords.longitude }),
      () => toast('We could not get your location. Pick an area instead.'),
      { timeout: 8000 },
    );
  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setSession({ user: null, devPanel: false });
    setCart({ store: null, lines: [] });
    router.push('/');
  };
  return (
    <header className="header">
      <div className="header-in">
        <Link href="/" className="logo" aria-label="EZ Cart home">
          EZ <b>Cart</b>
        </Link>
        <div className="place">
          <MapPin size={17} aria-hidden />
          <select aria-label="Delivery area" value={place.label} onChange={(e) => setPlace(PLACES.find((p) => p.label === e.target.value)!)}>
            {!known && <option>{place.label}</option>}
            {PLACES.map((p) => (
              <option key={p.label}>{p.label}</option>
            ))}
          </select>
          <button className="link" style={{ color: '#fff', display: 'grid' }} onClick={locate} aria-label="Use my current location">
            <LocateFixed size={17} />
          </button>
        </div>
        <Suspense fallback={<div className="search" style={{ height: 42 }} />}>
          <SearchBox />
        </Suspense>
        <nav className="nav" aria-label="Account">
          {!ready ? null : user ? (
            <>
              <Link href={HOME[user.role][0]}>{HOME[user.role][1]}</Link>
              <button onClick={signOut} title={`Signed in as ${user.name}`}>
                <LogOut size={18} aria-hidden />
                <span className="label">Sign out</span>
              </button>
            </>
          ) : (
            <Link href="/signin">
              <User size={18} aria-hidden />
              <span className="label">Sign in</span>
            </Link>
          )}
          {(!user || user.role === 'customer') && (
            <Link href="/cart" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
              <ShoppingCart size={19} aria-hidden />
              {count > 0 && <span className="count num">{count}</span>}
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

/** Accessible combobox. Suggestions wait for a 150 ms pause, and superseded requests are aborted. */
function SearchBox() {
  const params = useSearchParams();
  const router = useRouter();
  const current = params.get('q') ?? '';
  const [text, setText] = useState(current);
  const [items, setItems] = useState<{ text: string; category: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useId();
  useEffect(() => setText(current), [current]);
  useEffect(() => {
    if (!open || text.trim().length < 2) {
      setItems([]);
      return;
    }
    const abort = new AbortController();
    const t = setTimeout(() => {
      api<{ suggestions: typeof items }>(`/suggest?q=${encodeURIComponent(text)}`, { signal: abort.signal }).then(
        (r) => {
          setItems(r.suggestions);
          setActive(-1);
        },
        () => {},
      );
    }, 150);
    return () => {
      clearTimeout(t);
      abort.abort();
    };
  }, [text, open]);
  const go = (q: string) => {
    setOpen(false);
    setText(q);
    if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`);
  };
  const shown = open && items.length > 0;
  return (
    <div
      className="search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go(active >= 0 ? items[active]!.text : text);
        }}
      >
        <input
          value={text}
          maxLength={80}
          placeholder="Search products and brands"
          aria-label="Search products and brands"
          autoComplete="off"
          role="combobox"
          aria-expanded={shown}
          aria-controls={list}
          aria-activedescendant={active >= 0 ? `${list}-${active}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
            if (!shown || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
            e.preventDefault();
            setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % items.length : (a <= 0 ? items.length : a) - 1));
          }}
        />
        <button aria-label="Search">
          <Search size={19} />
        </button>
      </form>
      {shown && (
        <ul className="suggest" id={list} role="listbox">
          {items.map((s, i) => (
            <li
              key={s.text}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                go(s.text);
              }}
            >
              <span>{s.text}</span>
              <span className="small muted">{s.category}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
