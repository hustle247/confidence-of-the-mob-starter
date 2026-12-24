import { useState } from 'react';

export default function AdminLoginGate({ authMeta, onAuthenticated }) {
  const [email, setEmail] = useState(authMeta?.defaultDevEmail || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/archive/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Sign-in failed.');
      } else {
        onAuthenticated(data.user);
      }
    } catch {
      setError('Unable to reach authentication service.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="max-w-lg mx-auto px-4 py-20">
      <div className="bg-ink-2 border border-rule rounded-[6px] p-8 shadow-[0_25px_60px_-15px_#000e]">
        <span className="stamp text-[0.72rem] mb-4">Restricted · Archive Administration</span>
        <h1 className="font-display font-black text-3xl text-text mt-2">
          Ask Fred Archive Desk
        </h1>
        <p className="text-text-dim text-sm mt-2 leading-relaxed">
          Sign in to upload, review, redact, and publish documents from Fred G. Pastore&apos;s historical archive.
        </p>

        {authMeta?.isLocalDevFallback && (
          <div className="mt-5 p-3.5 rounded bg-ink border border-paper-dim/30 text-xs font-type text-paper-dim leading-relaxed">
            <strong className="text-paper block mb-1">LOCAL DEV / MOCK MODE ACTIVE</strong>
            No external credentials or paid cloud APIs are active. Default dev login:{' '}
            <code className="text-text">{authMeta.defaultDevEmail}</code> /{' '}
            <code className="text-text">dev-archive-local-only</code>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="admin-email" className="block font-type text-xs uppercase tracking-[0.14em] text-text-dim mb-1.5">
              Administrator Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-text text-sm focus:border-stamp focus:outline-none"
              placeholder="admin@confidenceofthemob.com"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block font-type text-xs uppercase tracking-[0.14em] text-text-dim mb-1.5">
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-text text-sm focus:border-stamp focus:outline-none"
            />
          </div>

          {error && (
            <div role="alert" className="p-3 rounded bg-stamp/15 border border-stamp text-sm text-text">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary w-full disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Verifying Clearance…' : 'Sign In to Archive'}
          </button>
        </form>
      </div>
    </main>
  );
}
