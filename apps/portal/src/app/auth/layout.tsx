import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'KirayLink Portal — Authentication',
  description: 'Secure sign-in to the KirayLink management portal',
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex bg-[#0a0a0f]">
      {/* ── Left brand panel ─────────────────────────────────────────── */}
      <div className="hidden lg:flex lg:w-[52%] relative overflow-hidden">
        {/* Gradient mesh background */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 60% at 20% 40%, hsl(248 80% 18% / 0.9) 0%, transparent 70%), radial-gradient(ellipse 60% 80% at 80% 60%, hsl(220 70% 12% / 0.8) 0%, transparent 60%), linear-gradient(135deg, #0d0d1a 0%, #111128 50%, #0a0a18 100%)',
          }}
        />

        {/* Animated orbs */}
        <div
          className="absolute -top-32 -left-32 w-96 h-96 rounded-full opacity-20"
          style={{
            background: 'radial-gradient(circle, hsl(258 80% 55%) 0%, transparent 70%)',
            animation: 'float1 8s ease-in-out infinite',
          }}
        />
        <div
          className="absolute bottom-0 right-0 w-80 h-80 rounded-full opacity-15"
          style={{
            background: 'radial-gradient(circle, hsl(220 80% 60%) 0%, transparent 70%)',
            animation: 'float2 11s ease-in-out infinite',
          }}
        />

        {/* Grid overlay */}
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              'linear-gradient(hsl(0 0% 100%) 1px, transparent 1px), linear-gradient(90deg, hsl(0 0% 100%) 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
        />

        {/* Content */}
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center"
              style={{
                background: 'linear-gradient(135deg, hsl(258 80% 60%), hsl(220 80% 55%))',
                boxShadow: '0 0 24px hsl(258 80% 60% / 0.4)',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" className="text-white">
                <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="9,22 9,12 15,12 15,22" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <span
              className="text-lg font-semibold tracking-tight"
              style={{
                background: 'linear-gradient(90deg, #e2e8f0, #a5b4fc)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              KirayLink
            </span>
            <span className="text-xs font-medium text-slate-500 ml-1 mt-0.5">Portal</span>
          </div>

          {/* Hero content — centred both axes */}
          <div className="flex flex-col items-center text-center">
            <div className="mb-6">
              <span
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border"
                style={{
                  background: 'hsl(258 80% 55% / 0.12)',
                  borderColor: 'hsl(258 80% 60% / 0.25)',
                  color: 'hsl(258 60% 75%)',
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80 animate-pulse" />
                Internal Management Platform
              </span>
            </div>

            <h1
              className="text-4xl font-bold leading-tight mb-5"
              style={{
                background: 'linear-gradient(135deg, #f8fafc 0%, #cbd5e1 60%, #94a3b8 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              Manage properties
              <br />
              with precision.
            </h1>

            <p className="text-slate-400 text-sm leading-relaxed max-w-xs">
              Full-stack administration for listings, leases, brokers, and compliance — built for KirayLink operations teams.
            </p>

            {/* Stats */}
            <div className="mt-8 grid grid-cols-3 gap-4 w-full max-w-sm">
              {[
                { label: 'Active Listings', value: '2.4K+' },
                { label: 'Verified Brokers', value: '380+' },
                { label: 'Cities Covered', value: '12' },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className="rounded-xl p-3 border"
                  style={{
                    background: 'hsl(0 0% 100% / 0.04)',
                    borderColor: 'hsl(0 0% 100% / 0.08)',
                  }}
                >
                  <div className="text-xl font-bold text-slate-100">{value}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{label}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Footer */}
          <p className="text-xs text-slate-600 text-center">
            © {new Date().getFullYear()} KirayLink. Restricted access — authorised personnel only.
          </p>
        </div>

      </div>

      {/* ── Right auth panel ─────────────────────────────────────────── */}
      <div className="flex flex-1 items-center justify-center p-6 lg:p-12 relative">
        {/* Subtle background */}
        <div
          className="absolute inset-0 opacity-30"
          style={{
            background:
              'radial-gradient(ellipse 50% 50% at 50% 0%, hsl(248 60% 15% / 0.5) 0%, transparent 100%)',
          }}
        />
        <div className="relative z-10 w-full max-w-md">{children}</div>
      </div>

      {/* Global keyframes (inlined via style) */}
      <style>{`
        @keyframes float1 {
          0%, 100% { transform: translate(0, 0) scale(1); }
          33% { transform: translate(20px, -30px) scale(1.05); }
          66% { transform: translate(-15px, 15px) scale(0.97); }
        }
        @keyframes float2 {
          0%, 100% { transform: translate(0, 0) scale(1); }
          40% { transform: translate(-25px, -20px) scale(1.03); }
          70% { transform: translate(10px, 25px) scale(0.98); }
        }
      `}</style>
    </div>
  );
}
