import { Logo } from './brand/logo';
import { inputClass } from './ui';

/** The centred card used by setup and sign-in. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-clip p-6">
      {/* A soft ember glow behind the card. It is wider than a phone, so the page
          clips it: overflow-hidden would still let focus scroll sideways. */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[-20%] h-[520px] w-[720px] -translate-x-1/2 rounded-full bg-accent-400/20 blur-3xl dark:bg-accent-600/10"
      />
      <div className="relative w-full max-w-sm animate-rise-in">
        <div className="mb-8">
          <Logo size="lg" />
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-lift dark:border-neutral-800 dark:bg-neutral-900">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-2 text-sm text-neutral-500">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}

export function Field({
  label,
  name,
  type = 'text',
  autoComplete,
  hint,
  defaultValue,
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  hint?: string;
  defaultValue?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <input
        name={name}
        type={type}
        autoComplete={autoComplete}
        required
        defaultValue={defaultValue}
        className={`mt-1 ${inputClass}`}
      />
      {hint ? <span className="mt-1 block text-xs text-neutral-500">{hint}</span> : null}
    </label>
  );
}
