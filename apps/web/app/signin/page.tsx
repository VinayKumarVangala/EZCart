'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { fieldErrors } from '@/components/ui';
import { api, type User } from '@/lib/api';
import { useApp } from '@/lib/state';

export default function Page() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
const LANDING = { customer: '/', merchant: '/merchant', partner: '/delivery', admin: '/admin' };

function SignIn() {
  const params = useSearchParams();
  const router = useRouter();
  const { setSession } = useApp();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await api<{ user: User; devPanel: boolean }>(creating ? '/auth/register' : '/auth/login', {
        method: 'POST',
        body: Object.fromEntries(new FormData(e.currentTarget)),
      });
      setSession(s);
      const next = params.get('next');
      // Same-site paths only, so a crafted link cannot send people elsewhere after signing in.
      router.push(next && /^\/[a-z]/i.test(next) ? next : LANDING[s.user.role]);
    } catch (err) {
      setError(fieldErrors(err));
      setBusy(false);
    }
  };
  return (
    <form className="card stack narrow" onSubmit={submit}>
      <h1>{creating ? 'Create your account' : 'Sign in'}</h1>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      {creating && (
        <label className="field">
          Name
          <input name="name" required maxLength={80} autoComplete="name" />
        </label>
      )}
      <label className="field">
        Email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      <label className="field">
        Password
        <input name="password" type="password" required minLength={creating ? 10 : 1} autoComplete={creating ? 'new-password' : 'current-password'} />
        {creating && <small>At least 10 characters</small>}
      </label>
      {creating && (
        <label className="field">
          I want to
          <select name="role">
            <option value="customer">Shop</option>
            <option value="merchant">Sell from my store</option>
            <option value="partner">Deliver orders</option>
          </select>
        </label>
      )}
      <button className="btn" disabled={busy}>
        {busy ? 'Please wait…' : creating ? 'Create account' : 'Sign in'}
      </button>
      <p className="muted">
        {creating ? 'Already have an account?' : 'New to EZ Cart?'}{' '}
        <button
          type="button"
          className="link"
          onClick={() => {
            setCreating(!creating);
            setError(undefined);
          }}
        >
          {creating ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </form>
  );
}
