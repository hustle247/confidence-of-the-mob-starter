import { useEffect, useState } from 'react';
import { READER_INTEREST_REASONS } from '../../lib/ask-fred/constants';

const RESEND_COOLDOWN_SECONDS = 60;

export default function ReaderAuthGate({
  onAuthenticated,
  recoveryToken = null,
  onClearRecovery = null,
  expiredLinkNotice = null,
  onClearExpiredNotice = null,
}) {
  const [mode, setMode] = useState('signup'); // 'signup' | 'signin' | 'magic_link' | 'forgot_password'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [reason, setReason] = useState('love_the_story');
  const [reasonNote, setReasonNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setNotice('');
    onClearExpiredNotice?.();
  };

  const handlePasswordUpdate = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (password.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/ask-fred/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_password',
          accessToken: recoveryToken,
          newPassword: password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.expiredLink) {
          onClearRecovery?.({ expired: true, message: data.error });
          return;
        }
        throw new Error(data.error || 'Unable to update password.');
      }
      onClearRecovery?.({ expired: false });
      onAuthenticated?.(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const isEmailLinkAction = mode === 'magic_link' || mode === 'forgot_password';
    if (isEmailLinkAction && cooldown > 0) return;

    setBusy(true);
    setError('');
    setNotice('');

    try {
      const actionMap = {
        signup: 'signup',
        signin: 'signin',
        magic_link: 'magic_link',
        forgot_password: 'reset_password',
      };

      const res = await fetch('/api/ask-fred/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: actionMap[mode] || 'signin',
          name: name.trim(),
          email: email.trim(),
          password,
          reason,
          reasonNote: reasonNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.rateLimited) {
          setCooldown(RESEND_COOLDOWN_SECONDS);
        }
        throw new Error(data.error || 'Unable to sign in right now.');
      }

      if (data.magicLinkSent || data.resetEmailSent || data.requiresEmailConfirmation) {
        setNotice(
          data.message ||
            'Check your email — if an account matches that address, we sent a link to continue.'
        );
        setCooldown(RESEND_COOLDOWN_SECONDS);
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

  // Dedicated "Set a New Password" screen after clicking a recovery email link
  if (recoveryToken) {
    return (
      <section
        aria-label="Set a new password"
        className="bg-ink-2 border border-rule rounded-[6px] p-6 sm:p-8 max-w-xl mx-auto space-y-5 shadow-xl"
      >
        <div className="space-y-1.5">
          <span className="font-type text-[0.68rem] uppercase tracking-[0.16em] text-stamp">
            Password Recovery
          </span>
          <h2 className="font-display font-bold text-2xl text-text">Set a New Password</h2>
          <p className="text-sm text-text-dim leading-relaxed">
            Choose a new password for your Ask Fred archive account. Once saved, you will be signed in automatically.
          </p>
        </div>

        {error && (
          <p role="alert" className="text-xs font-type text-stamp bg-stamp/10 border border-stamp/50 rounded p-3">
            {error}
          </p>
        )}

        <form onSubmit={handlePasswordUpdate} className="space-y-4">
          <div>
            <label htmlFor="new-password" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
              New Password (min 8 characters) *
            </label>
            <input
              id="new-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="confirm-password" className="block font-type text-[0.68rem] uppercase text-paper-dim mb-1">
              Confirm New Password *
            </label>
            <input
              id="confirm-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text focus:border-stamp focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 btn btn-primary py-3 text-xs font-type uppercase tracking-[0.14em] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Updating password…' : 'Save New Password & Sign In'}
            </button>
            <button
              type="button"
              onClick={() => onClearRecovery?.({ expired: false })}
              className="px-4 py-3 text-xs font-type uppercase border border-rule rounded text-text-dim hover:text-text cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section
      aria-label="Free archive account sign-up and sign-in"
      className="bg-ink-2 border border-rule rounded-[6px] p-6 sm:p-8 max-w-xl mx-auto space-y-5 shadow-xl"
    >
      {/* Expired / Already-Used Link Banner */}
      {expiredLinkNotice && (
        <div
          role="alert"
          className="bg-stamp/15 border border-stamp rounded-[6px] p-4 space-y-3"
        >
          <div className="space-y-1">
            <p className="font-type text-xs uppercase tracking-[0.12em] text-stamp font-bold">
              Link Expired or Already Used
            </p>
            <p className="text-xs text-text leading-relaxed">
              {expiredLinkNotice}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => switchMode('magic_link')}
              className="px-3 py-1.5 rounded bg-stamp text-white font-type text-[0.68rem] uppercase tracking-[0.1em] hover:bg-stamp-hover cursor-pointer"
            >
              Send a New Sign-In Link
            </button>
            <button
              type="button"
              onClick={() => switchMode('forgot_password')}
              className="px-3 py-1.5 rounded bg-ink border border-rule text-paper-dim hover:text-text font-type text-[0.68rem] uppercase tracking-[0.1em] cursor-pointer"
            >
              Send a New Password Reset Link
            </button>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <span className="font-type text-[0.68rem] uppercase tracking-[0.16em] text-stamp">
          Free Archive Pass
        </span>
        <h2 className="font-display font-bold text-2xl text-text">
          {mode === 'signup'
            ? 'Create a Free Account to Ask Fred'
            : mode === 'magic_link'
            ? 'Email Me a Sign-In Link'
            : mode === 'forgot_password'
            ? 'Reset Your Password'
            : 'Sign In to Your Archive Account'}
        </h2>
        <p className="text-sm text-text-dim leading-relaxed">
          {mode === 'forgot_password'
            ? 'Enter your email address and we will send you a link to set a new password.'
            : mode === 'magic_link'
            ? 'Enter your email and we will send a one-click sign-in link directly to your inbox.'
            : 'Sign up free to query Fred G. Pastore\u2019s archival records with AI-verified source citations.'}
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-3 gap-1.5 bg-ink p-1 rounded border border-rule" role="tablist">
        {[
          { id: 'signup', label: 'Create Free Account' },
          { id: 'signin', label: 'Sign In' },
          { id: 'magic_link', label: 'Sign-In Link' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={mode === tab.id}
            onClick={() => switchMode(tab.id)}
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
        <div role="status" className="text-xs font-type text-emerald-300 bg-emerald-950/40 border border-emerald-700/60 rounded p-3 space-y-1">
          <p>{notice}</p>
          {cooldown > 0 && (
            <p className="text-paper-dim">
              You can request another email in {cooldown}s.
            </p>
          )}
        </div>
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
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="reader-password" className="block font-type text-[0.68rem] uppercase text-paper-dim">
                Password {mode === 'signup' ? '(min 8 characters) *' : '*'}
              </label>
              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => switchMode('forgot_password')}
                  className="font-type text-[0.66rem] text-paper-dim hover:text-stamp underline cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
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
          disabled={
            busy ||
            ((mode === 'magic_link' || mode === 'forgot_password') && cooldown > 0)
          }
          className="w-full btn btn-primary py-3 text-xs font-type uppercase tracking-[0.14em] disabled:opacity-50 cursor-pointer"
        >
          {busy
            ? 'Please wait…'
            : (mode === 'magic_link' || mode === 'forgot_password') && cooldown > 0
            ? `Resend available in ${cooldown}s`
            : mode === 'signup'
            ? 'Create Free Archive Account'
            : mode === 'magic_link'
            ? 'Email Me a Sign-In Link'
            : mode === 'forgot_password'
            ? 'Send Password Reset Link'
            : 'Sign In'}
        </button>

        {mode === 'signin' && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => switchMode('magic_link')}
              className="font-type text-xs text-paper-dim hover:text-paper underline cursor-pointer"
            >
              Or email me a sign-in link (no password needed)
            </button>
          </div>
        )}

        {mode === 'forgot_password' && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className="font-type text-xs text-paper-dim hover:text-paper underline cursor-pointer"
            >
              ← Back to Sign In
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
