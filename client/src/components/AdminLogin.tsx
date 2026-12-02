import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Mail,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';
import { User } from '../types';

interface AdminLoginProps {
  onSuccess: (user: User) => void;
  onExit: () => void;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({ onSuccess, onExit }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    performLogin(email.trim(), password);
  };

  const performLogin = async (loginEmail: string, loginPass: string) => {
    setError(null);
    if (!loginEmail || !loginPass) {
      setError('Please enter administrative credentials.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.adminLogin(loginEmail, loginPass);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err.message || 'Access denied: invalid credentials or insufficient permissions.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="relative isolate flex min-h-[100dvh] items-center justify-center overflow-x-hidden bg-[#eff7ff] px-4 py-6 font-sans text-slate-900 sm:px-6 sm:py-10">
      <div aria-hidden="true" className="absolute -left-24 top-[-8rem] -z-10 h-72 w-72 rounded-full bg-sky-200/70 sm:h-96 sm:w-96" />
      <div aria-hidden="true" className="absolute -right-32 bottom-[-10rem] -z-10 h-80 w-80 rotate-12 rounded-[42%] bg-blue-200/60 sm:h-[30rem] sm:w-[30rem]" />
      <div aria-hidden="true" className="absolute left-[8%] top-[18%] -z-10 h-24 w-[70%] rounded-full border-[18px] border-sky-100/90 sm:left-[12%] sm:w-[44rem]" />

      <section className="w-full max-w-[480px]">
        <div className="overflow-hidden rounded-[26px] border border-white/90 bg-white shadow-[0_22px_55px_-26px_rgba(15,47,92,0.38)]">
          <header className="bg-[#111B35] px-5 py-5 text-white sm:px-7 sm:py-6">
            <div className="flex items-center gap-3.5">
              <img
                src="/logo.jpg"
                alt="All in One CBT Station"
                className="h-12 w-12 shrink-0 rounded-xl border border-white/20 bg-white object-contain p-1 shadow-sm sm:h-14 sm:w-14"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sky-200">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em]">All in One CBT Station</span>
                </div>
                <h1 className="mt-1 !text-white text-xl font-bold tracking-tight sm:text-2xl">Control Center</h1>
                <p className="mt-0.5 text-sm text-slate-300">Administration &amp; Content Management</p>
              </div>
            </div>
          </header>

          <div className="px-5 py-6 sm:px-7 sm:py-7">
            <p className="mb-6 text-center text-sm font-medium text-slate-600">Sign in to manage your CBT platform</p>

            {error && (
              <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label htmlFor="admin-email" className="mb-2 block text-sm font-semibold text-slate-700">Admin Email</label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    id="admin-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="username"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your admin email address"
                    className="h-12 w-full rounded-xl border border-slate-300 bg-slate-50 pl-12 pr-4 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-[#245aa8] focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin-password" className="mb-2 block text-sm font-semibold text-slate-700">Password</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    id="admin-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={1}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="h-12 w-full rounded-xl border border-slate-300 bg-slate-50 pl-12 pr-12 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-[#245aa8] focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((visible) => !visible)}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200 hover:text-[#111B35] focus:outline-none focus:ring-2 focus:ring-blue-400"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#111B35] px-4 text-base font-semibold text-white shadow-sm transition hover:bg-[#1a2a52] focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white" aria-hidden="true" /> Authenticating…</>
                ) : (
                  <><LogIn className="h-5 w-5" aria-hidden="true" /> Sign in to Control Center</>
                )}
              </button>
            </form>

            <div className="my-6 flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-slate-200" />
              <span className="text-xs font-semibold tracking-wide text-slate-400">OR</span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              onClick={onExit}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-[#1d4f91] transition hover:border-blue-300 hover:bg-blue-100 focus:outline-none focus:ring-4 focus:ring-blue-100"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Return to Public Student Portal
            </button>
          </div>

          <aside aria-label="Control Center capabilities" className="border-t border-slate-100 bg-slate-50/80 px-5 py-4 sm:px-7">
            <div className="grid grid-cols-1 gap-3 text-center min-[450px]:grid-cols-3 min-[450px]:gap-2">
              <div className="rounded-lg px-2 py-1.5">
                <ShieldCheck className="mx-auto mb-1 h-4 w-4 text-[#245aa8]" aria-hidden="true" />
                <p className="text-xs font-semibold text-slate-700">Secure Access</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Role-based control</p>
              </div>
              <div className="rounded-lg px-2 py-1.5">
                <Settings2 className="mx-auto mb-1 h-4 w-4 text-[#245aa8]" aria-hidden="true" />
                <p className="text-xs font-semibold text-slate-700">Platform Management</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Exams • Content • Users</p>
              </div>
              <div className="rounded-lg px-2 py-1.5">
                <BarChart3 className="mx-auto mb-1 h-4 w-4 text-[#245aa8]" aria-hidden="true" />
                <p className="text-xs font-semibold text-slate-700">Reports &amp; Insights</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Usage • Performance</p>
              </div>
            </div>
          </aside>
        </div>

        <footer className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs font-medium text-slate-500">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>All in One CBT Station | Secure Administration Portal</span>
        </footer>
      </section>
    </main>
  );
};
