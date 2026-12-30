import React, { useState } from 'react';
import { supabase, isSupabaseAuthConfigured } from '../config/supabase';

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export default function AuthView({ onAuthenticated, onBack }) {
  const [mode, setMode] = useState('signin'); // signin | signup | reset
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [keepSignedIn, setKeepSignedIn] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!isSupabaseAuthConfigured || !supabase) {
      setError('Supabase Auth is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in your frontend environment.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'reset') {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (resetErr) throw resetErr;
        setNotice('Password reset email sent. Check your inbox to continue.');
        return;
      }

      if (mode === 'signup') {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (signUpErr) throw signUpErr;
        if (data?.session) {
          onAuthenticated?.(data.session);
        } else {
          setNotice('Workspace account created! Please verify your email before signing in.');
          setMode('signin');
        }
        return;
      }

      const { data, error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) throw signInErr;
      if (data?.session) {
        onAuthenticated?.(data.session);
      }
    } catch (err) {
      setError(err?.message || 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    if (!isSupabaseAuthConfigured || !supabase) {
      setError('Supabase Auth is not configured in this environment.');
      return;
    }
    setLoading(true);
    try {
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      setError(err?.message || 'Google sign-in could not be started.');
      setLoading(false);
    }
  };

  const handleWorkSso = () => {
    setError('');
    setNotice('Enterprise SAML SSO is enabled per workspace. Sign in with your work email below or contact your workspace admin to configure SSO.');
  };

  const titleNode =
    mode === 'signup' ? (
      <>
        Create your{' '}
        <span className="italic text-[#9c7b2c] font-normal">workspace</span>
      </>
    ) : mode === 'reset' ? (
      <>
        Reset your{' '}
        <span className="italic text-[#9c7b2c] font-normal">password</span>
      </>
    ) : (
      <>
        Sign in to your{' '}
        <span className="italic text-[#9c7b2c] font-normal">workspace</span>
      </>
    );

  return (
    <div className="min-h-screen bg-[#fbfaf8] text-[#0b253a] flex flex-col">
      {/* Top Bar */}
      <header className="w-full px-6 md:px-10 py-6 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="font-serif text-2xl font-bold tracking-tight text-[#8f6f23] hover:opacity-80 transition-opacity cursor-pointer"
        >
          ConsultIt.
        </button>
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#405264]">
          Research Workspace
        </span>
      </header>

      {/* Centered Card */}
      <main className="flex-1 flex items-center justify-center px-4 pb-16">
        <div className="w-full max-w-[440px] bg-white border border-gray-200/90 rounded-2xl p-7 sm:p-9 shadow-[0_8px_30px_rgba(11,37,58,0.04)]">
          <div className="mb-6">
            <h1 className="font-serif text-[28px] leading-tight font-semibold text-[#0b253a] tracking-tight">
              {titleNode}
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-[#52606d]">
              {mode === 'reset'
                ? 'Enter your work email and we will send a password reset link.'
                : 'Access your active research briefs, interview guides, and decision dossiers.'}
            </p>
          </div>

          {!isSupabaseAuthConfigured && (
            <div className="mb-5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-amber-800">
              Auth environment variables (<code className="font-mono text-[11px]">VITE_SUPABASE_URL</code>,{' '}
              <code className="font-mono text-[11px]">VITE_SUPABASE_PUBLISHABLE_KEY</code>) are not configured yet.
            </div>
          )}

          {mode !== 'reset' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="h-11 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center gap-2 text-[13px] font-semibold text-[#0b253a] transition-colors disabled:opacity-60"
                >
                  <GoogleIcon />
                  <span>Google</span>
                </button>
                <button
                  type="button"
                  onClick={handleWorkSso}
                  disabled={loading}
                  className="h-11 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center gap-2 text-[13px] font-semibold text-[#0b253a] transition-colors disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[17px] text-[#334e68]">domain</span>
                  <span>Work SSO</span>
                </button>
              </div>

              <div className="my-6 flex items-center gap-3">
                <div className="h-px flex-1 bg-gray-200/80" />
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#627d98]">
                  Or continue with email
                </span>
                <div className="h-px flex-1 bg-gray-200/80" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-[10px] font-bold uppercase tracking-[0.12em] text-[#334e68] mb-1.5"
              >
                Work Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full h-11 px-3.5 rounded-lg bg-[#f3f5f8] border border-gray-200/80 text-[13px] text-[#0b253a] placeholder:text-gray-400 outline-none focus:bg-white focus:border-[#c8a84b] focus:ring-2 focus:ring-[#c8a84b]/20 transition-all"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-[10px] font-bold uppercase tracking-[0.12em] text-[#334e68]"
                  >
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setNotice('');
                        setMode('reset');
                      }}
                      className="text-[12px] font-semibold text-[#9c7b2c] hover:text-[#7a5f1f] transition-colors"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full h-11 pl-3.5 pr-10 rounded-lg bg-[#f3f5f8] border border-gray-200/80 text-[13px] text-[#0b253a] placeholder:text-gray-400 outline-none focus:bg-white focus:border-[#c8a84b] focus:ring-2 focus:ring-[#c8a84b]/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-[#0b253a] transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {mode === 'signin' && (
              <label className="flex items-center gap-2.5 pt-0.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={keepSignedIn}
                  onChange={(e) => setKeepSignedIn(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 accent-[#0b253a] cursor-pointer"
                />
                <span className="text-[12.5px] text-[#405264]">Keep me signed in for 30 days</span>
              </label>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-[12px] text-red-700">
                {error}
              </div>
            )}

            {notice && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] text-emerald-800">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 mt-2 rounded-lg bg-[#0b192c] hover:bg-[#132944] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-xs disabled:opacity-60"
            >
              <span>
                {loading
                  ? 'Please wait...'
                  : mode === 'signup'
                  ? 'Create Workspace'
                  : mode === 'reset'
                  ? 'Send Reset Link'
                  : 'Sign In to Workspace'}
              </span>
              {!loading && <span aria-hidden="true">→</span>}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-gray-100 text-center text-[12.5px] text-[#52606d]">
            {mode === 'signin' ? (
              <>
                New to ConsultIt?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setNotice('');
                    setMode('signup');
                  }}
                  className="font-semibold text-[#9c7b2c] hover:text-[#7a5f1f] transition-colors"
                >
                  Create a workspace
                </button>
              </>
            ) : (
              <>
                Already have a workspace?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setNotice('');
                    setMode('signin');
                  }}
                  className="font-semibold text-[#9c7b2c] hover:text-[#7a5f1f] transition-colors"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
