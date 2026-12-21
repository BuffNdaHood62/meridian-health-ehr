import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { ShieldCheck, Lock, UserPlus, Check } from "lucide-react";
import { useAuth } from "../auth";
import { ROLE_ROUTES, type Role } from "../users";
import { DEMO_MODE } from "../config";
import { PasswordInput } from "../components/ui/PasswordInput";
import { WwwLogo } from "../components/ui/WwwLogo";

const ROLES: Role[] = ["doctor", "nurse", "reception", "lab", "admin"];

export default function Signup() {
  const navigate = useNavigate();
  const { signup } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("doctor");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const pwOk = password.length >= 10;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    const result = await signup({ name: name.trim(), email: email.trim(), role, password });
    setBusy(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.message) {
      setNotice(result.message);
      return;
    }
    navigate("/", { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <WwwLogo />
          <div>
            <p className="text-base font-semibold text-slate-900">Create your account</p>
            <p className="text-xs text-brand-600">Wellness with Writingale EMR</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" data-testid="signup-form">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Full name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Jane Doe"
              data-testid="signup-name"
              className="w-full rounded-xl border border-field bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Work email</label>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@clinic.org"
              data-testid="signup-email"
              className="w-full rounded-xl border border-field bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              data-testid="signup-role"
              className="w-full rounded-xl border border-field bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r[0].toUpperCase() + r.slice(1)}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-muted">
              Grants access to {ROLE_ROUTES[role].filter((r) => r !== "/").map((r) => r.slice(1)).join(", ") || "dashboard"}.
              {role === "admin" ? " Testing signup: admin is granted immediately." : ""}
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Password</label>
            <PasswordInput
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 10 characters"
              data-testid="signup-password"
              className="w-full rounded-xl border border-field bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500"
            />
            <p className={`mt-1 flex items-center gap-1 text-xs ${pwOk ? "text-emerald-700" : "text-muted"}`}>
              {pwOk && <Check className="h-3 w-3" />} At least 10 characters
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Confirm password</label>
            <PasswordInput
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter password"
              data-testid="signup-confirm"
              className="w-full rounded-xl border border-field bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {error && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700" data-testid="signup-error">
              {error}
            </p>
          )}

          {notice && (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200" data-testid="signup-success">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            data-testid="signup-submit"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white shadow-sm shadow-brand-200 transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
          >
            <UserPlus className="h-4 w-4" /> Create account
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-muted">
          Already have an account?{" "}
          <Link to="/login" data-testid="signup-to-login" className="font-semibold text-brand-600 hover:text-brand-700">
            Sign in
          </Link>
        </p>

        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-muted">
          <Lock className="h-3 w-3" /> <ShieldCheck className="h-3 w-3" />
          {DEMO_MODE
            ? "Demo workspace · this account is stored in your browser only"
            : "Testing access · new accounts activate automatically"}
        </p>
      </div>
    </div>
  );
}
