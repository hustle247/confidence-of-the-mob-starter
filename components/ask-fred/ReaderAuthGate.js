import { useState } from 'react';
import { READER_INTEREST_REASONS } from '../../lib/ask-fred/constants';

export default function ReaderAuthGate({ onAuthenticated }) {
  const [mode, setMode] = useState('signup'); // 'signup' | 'signin' | 'magic_link'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('love_the_story');
  const [reasonNote, setReasonNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');

    try {
      const res = await fetch('/api/ask-fred/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: mode,
          name: name.trim(),
          email: email.trim(),
          password,
          reason,
          reasonNote: reasonNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to sign in right now.');
      }

      if (data.magicLinkSent || data.requiresEmailConfirmation) {
        setNotice(data.message || 'Check your email for your sign-in link.');
        return;
      }

      if (data.authenticated && data.user) {
        onAuthenticated?.(data.user);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Free archive account sign-up and sign-in"
      className="bg-ink-2 border border-rule rounded-[6px] p-6 sm:p-8 max-w-xl mx-auto space-y-5 shadow-xl"
    >
      <div className="space-y-1.5">
        <span className="font-type text-[0.68rem] uppercase tracking-[0.16em] text-stamp">
          Free Archive Pass
        </span>
        <h2 className="font-display font-bold text-2xl text-text">
          {mode === 'signup'
            ? 'Create a Free Account to Ask Fred'
            : mode === 'magic_link'
            ? 'Sign In with an Email Magic Link'
            : 'Sign In to Your Archive Account'}
        </h2>
        <p className="text-sm text-text-dim leading-relaxed">
          Sign up free to query Fred G. Pastore&apos;s archival records with AI-verified source citations.
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-3 gap-1.5 bg-ink p-1 rounded border border-rule" role="tablist">
        {[
          { id: 'signup', label: 'Create Free Account' },
          { id: 'signin', label: 'Sign In' },
          { id: 'magic_link', label: 'Magic Link' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={mode === tab.id}
            onClick={() => {
              setMode(tab.id);
              setError('');
              setNotice('');
            }}
            className={`px-2 py-2 rounded font-type text-[0.66rem] uppercase tracking-[0.08em] transition cursor-pointer ${
              mode === tab.id
                ? 'bg-stamp text-white font-bold'
                : 'text-text-dim hover:text-text'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-xs font-type text-stamp bg-stamp/10 border border-stamp/50 rounded p-3">
          {error}
        </p>
      )}

      {notice && (
        <p role="status" className="text-xs font-type text-emerald-300 bg-emerald-950/40 border border-emerald-700/60 rounded p-3">
          {notice}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {(mode === 'signup' || mode === 'magic_link') && (
          <div>
            <label htmlFor="reader-name" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
              Your Name {mode === 'signup' ? '*' : '(Optional for returning users)'}
            </label>
            <input
              id="reader-name"
              type="text"
              required={mode === 'signup'}
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Jane Doe"
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor="reader-email" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
            Email Address *
          </label>
          <input
            id="reader-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
          />
        </div>

        {(mode === 'signup' || mode === 'signin') && (
          <div>
            <label htmlFor="reader-password" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
              Password {mode === 'signup' ? '(min 8 characters) *' : '*'}
            </label>
            <input
              id="reader-password"
              type="password"
              required
              minLength={mode === 'signup' ? 8 : 1}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
            />
          </div>
        )}

        {(mode === 'signup' || mode === 'magic_link') && (
          <div className="space-y-2.5">
            <div>
              <label htmlFor="reader-reason" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
                What brings you to Fred&apos;s archive? *
              </label>
              <select
                id="reader-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
              >
                {READER_INTEREST_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            {(reason === 'knew_fred' || reason === 'other' || reason === 'researcher' || reason === 'journalist') && (
              <div>
                <label htmlFor="reader-note" className="block font-type text-[0.66rem] uppercase text-text-dim mb-1">
                  Optional note (e.g. affiliation or connection to Fred)
                </label>
                <input
                  id="reader-note"
                  type="text"
                  maxLength={300}
                  value={reasonNote}
                  onChange={(e) => setReasonNote(e.target.value)}
                  placeholder="Optional…"
                  className="w-full bg-ink border border-rule rounded px-3.5 py-2 text-xs text-text focus:border-stamp focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full btn btn-primary py-3 text-xs font-type uppercase tracking-[0.14em] disabled:opacity-50 cursor-pointer"
        >
          {busy
            ? 'Please wait…'
            : mode === 'signup'
            ? 'Create Free Archive Account'
            : mode === 'magic_link'
            ? 'Send Magic Sign-In Link'
            : 'Sign In'}
        </button>
      </form>
    </section>
  );
}
