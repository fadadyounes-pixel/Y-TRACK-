import Link from 'next/link';
import Logo from '../components/Logo';
import Icon, { type IconName } from '../components/Icon';

const ROLES: { label: string; accent: string; accentSoft: string; icon: IconName; title: string; desc: string }[] = [
  {
    label: 'Candidate',
    accent: '#2563eb',
    accentSoft: '#eff6ff',
    icon: 'graduation-cap',
    title: 'Build your CV, find your match',
    desc: 'Upload your CV, get an instant match score against open positions, and track every application in one place.',
  },
  {
    label: 'Coordinator',
    accent: '#047857',
    accentSoft: '#ecfdf5',
    icon: 'briefcase',
    title: 'Post jobs, screen with an HR Expert',
    desc: 'Manage job offers, review incoming CVs, and let HR Expert-assisted matching surface your strongest candidates first.',
  },
  {
    label: 'Admin',
    accent: '#c2552e',
    accentSoft: '#fbe8dd',
    icon: 'settings',
    title: 'Oversee the whole pipeline',
    desc: 'Manage coordinator accounts, monitor platform-wide stats, and keep the recruitment pipeline running smoothly.',
  },
];

const STATS = [
  { icon: 'sparkles' as IconName, label: 'HR Expert-assisted matching' },
  { icon: 'file-text' as IconName, label: '100+ CV templates' },
  { icon: 'shield-check' as IconName, label: 'Built for the Moroccan market' },
];

/** Low-opacity 8-point zellige star, used as a watermark — not a cliché blurred gradient blob. */
function ZelligeStar({ size = 420, opacity = 0.07, color = '#ffffff' }: { size?: number; opacity?: number; color?: string }) {
  const pts = Array.from({ length: 8 }, (_, i) => {
    const a1 = (Math.PI / 4) * i;
    const a2 = a1 + Math.PI / 8;
    return `${50 + 50 * Math.cos(a1)},${50 + 50 * Math.sin(a1)} ${50 + 21 * Math.cos(a2)},${50 + 21 * Math.sin(a2)}`;
  }).join(' ');
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} style={{ display: 'block' }} aria-hidden="true">
      <polygon points={pts} fill="none" stroke={color} strokeWidth="0.6" opacity={opacity} />
      <polygon points={pts} fill="none" stroke={color} strokeWidth="0.6" opacity={opacity} transform="rotate(22.5 50 50)" />
    </svg>
  );
}

/** Talent network graphic — a hub node (the TalentMap pin) linked to candidate
 *  nodes, one carrying a match score. Deliberately not a "floating dashboard
 *  screenshot" mockup — the pattern that makes every AI-generated SaaS hero
 *  look the same. */
function HeroGraphic() {
  const nodes = [
    { x: 300, y: 55, r: 15 },
    { x: 345, y: 150, r: 11 },
    { x: 330, y: 250, r: 13 },
    { x: 255, y: 290, r: 10 },
    { x: 95, y: 270, r: 12 },
    { x: 60, y: 165, r: 10 },
    { x: 110, y: 70, r: 11 },
  ];
  const hub = { x: 200, y: 165 };
  return (
    <svg viewBox="0 0 400 340" width="100%" height="100%" style={{ maxWidth: '440px', display: 'block' }} aria-hidden="true">
      <defs>
        <radialGradient id="hubGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={hub.x} cy={hub.y} r="78" fill="url(#hubGlow)" />
      {nodes.map((n, i) => (
        <line key={i} x1={hub.x} y1={hub.y} x2={n.x} y2={n.y} stroke="rgba(255,255,255,0.22)" strokeWidth="1.4" strokeDasharray={i % 2 ? '1 5' : 'none'} />
      ))}
      {nodes.map((n, i) => (
        <circle key={i} cx={n.x} cy={n.y} r={n.r} fill={i === 0 ? '#c2552e' : '#ffffff'} opacity={i === 0 ? 1 : 0.92} />
      ))}
      {/* Match badge on the featured candidate node */}
      <g>
        <circle cx={nodes[0].x} cy={nodes[0].y} r="26" fill="none" stroke="#ffffff" strokeWidth="1.5" opacity="0.5" />
        <text x={nodes[0].x} y={nodes[0].y + 42} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="Arial,sans-serif" letterSpacing="0.3">
          96% match
        </text>
      </g>
      {/* Hub — the TalentMap pin */}
      <circle cx={hub.x} cy={hub.y} r="34" fill="#0a1f5c" stroke="#38bdf8" strokeWidth="2" />
      <path
        d={`M${hub.x} ${hub.y - 15}c-5.5 0-10 4.3-10 9.6c0 6.9 10 15.4 10 15.4s10-8.5 10-15.4c0-5.3-4.5-9.6-10-9.6z`}
        fill="#ffffff"
      />
      <circle cx={hub.x} cy={hub.y - 5.4} r="3.4" fill="#0a1f5c" />
    </svg>
  );
}

export default function Home() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--sand-50)' }}>
      {/* ── Hero ── */}
      <div style={{
        background: 'linear-gradient(160deg, #0a1f5c 0%, #0e2a73 55%, #1a3a8f 100%)',
        position: 'relative',
        overflow: 'hidden',
      }}>
        {/* Zellige watermark, top-right — replaces the generic radial-glow blob */}
        <div style={{ position: 'absolute', top: '-90px', right: '-70px', pointerEvents: 'none' }}>
          <ZelligeStar size={360} opacity={0.08} />
        </div>
        <div style={{ position: 'absolute', bottom: '-120px', left: '6%', pointerEvents: 'none' }}>
          <ZelligeStar size={220} opacity={0.05} color="#38bdf8" />
        </div>

        {/* Top nav */}
        <div className="container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1.25rem 1.5rem', position: 'relative', zIndex: 2 }}>
          <Logo size="md" variant="light" />
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem', flexShrink: 0 }}>
            <Link href="/about" className="nav-secondary" style={{ fontSize: '0.85rem', fontWeight: 600, color: 'rgba(255,255,255,0.7)', whiteSpace: 'nowrap' }}>
              Project details
            </Link>
            <Link href="/login" className="btn-white" style={{ padding: '0.55rem 1.3rem', fontSize: '0.85rem', whiteSpace: 'nowrap', flexShrink: 0 }}>
              Sign in
            </Link>
          </div>
        </div>

        <div className="container hero-grid" style={{ display: 'flex', alignItems: 'center', gap: '3rem', position: 'relative', zIndex: 1, padding: '2.5rem 1.5rem 4.5rem' }}>
          <div className="hero-copy" style={{ display: 'flex', flexDirection: 'column', gap: '1.6rem', flex: '1 1 460px', minWidth: 0 }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.4rem', alignSelf: 'flex-start',
              fontSize: '0.72rem', fontWeight: 700, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: '0.12em',
              padding: '0.35rem 0.75rem', borderRadius: '999px', border: '1px solid rgba(147,197,253,0.35)',
            }}>
              <Icon name="sparkles" size={13} color="#93c5fd" />
              HR Expert-powered recruitment
            </span>
            <h1 className="font-display" style={{
              fontSize: 'clamp(2.1rem, 4.5vw, 3.1rem)',
              fontWeight: 600,
              color: '#ffffff',
              letterSpacing: '-0.01em',
              maxWidth: '620px',
              margin: 0,
              lineHeight: 1.12,
            }}>
              Matching Moroccan talent to <em style={{ fontStyle: 'italic', color: '#f3a683' }}>opportunity</em>, not just keywords
            </h1>
            <p style={{
              fontSize: '1rem',
              color: 'rgba(255,255,255,0.72)',
              maxWidth: '480px',
              margin: 0,
              lineHeight: 1.65,
            }}>
              CV analysis, HR Expert-assisted candidate matching, and a full recruitment pipeline — built for candidates, coordinators, and admins alike.
            </p>
            <div>
              <Link href="/login" className="btn-white">
                Sign in to get started →
              </Link>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem', marginTop: '0.25rem' }}>
              {STATS.map(s => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Icon name={s.icon} size={16} color="#93c5fd" />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'rgba(255,255,255,0.75)' }}>{s.label}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="hero-graphic" style={{ flex: '0 0 auto', display: 'flex', justifyContent: 'center', width: '100%', maxWidth: '440px' }}>
            <HeroGraphic />
          </div>
        </div>
      </div>

      {/* ── Role explainer — editorial numbered list, not three identical cards ── */}
      <div className="container" style={{ padding: '4rem 1.5rem 4.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '2.75rem' }}>
          <h2 className="font-display" style={{
            fontSize: 'clamp(1.5rem, 2.8vw, 2rem)',
            fontWeight: 600,
            color: '#111827',
            letterSpacing: '-0.01em',
            margin: 0,
          }}>
            Three roles, one platform
          </h2>
          <p style={{ fontSize: '0.85rem', color: '#9ca3af', margin: 0, maxWidth: '320px' }}>
            Built for every step of the hiring journey — from first upload to final offer.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {ROLES.map((r, i) => (
            <div key={r.label} className="role-row" style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '1.75rem',
              padding: '2rem 0',
              borderTop: i === 0 ? '1px solid #e5e7eb' : undefined,
              borderBottom: '1px solid #e5e7eb',
            }}>
              <span className="font-display" style={{
                fontSize: '2.75rem',
                fontWeight: 600,
                color: r.accentSoft,
                WebkitTextStroke: `1.5px ${r.accent}33`,
                lineHeight: 1,
                flexShrink: 0,
                width: '72px',
              }}>
                0{i + 1}
              </span>
              <div style={{
                width: '46px', height: '46px', borderRadius: '13px', flexShrink: 0,
                background: r.accentSoft, display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginTop: '0.1rem',
              }}>
                <Icon name={r.icon} size={22} color={r.accent} />
              </div>
              <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                <span style={{
                  display: 'inline-block', fontSize: '0.72rem', fontWeight: 700, color: r.accent,
                  textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: '0.35rem',
                }}>
                  {r.label}
                </span>
                <h3 className="font-display" style={{ fontSize: '1.25rem', fontWeight: 600, color: '#111827', margin: '0 0 0.4rem' }}>
                  {r.title}
                </h3>
                <p style={{ fontSize: '0.9rem', color: '#6b7280', margin: 0, lineHeight: 1.65, maxWidth: '520px' }}>
                  {r.desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div style={{ textAlign: 'center', marginTop: '3rem' }}>
          <Link href="/login" className="btn-primary">
            Sign in →
          </Link>
        </div>
      </div>

      {/* ── Footer ── */}
      <div style={{ borderTop: '1px solid #e5e7eb', padding: '1.5rem', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '0.5rem', alignItems: 'center' }}>
        <Link href="/about" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#1d4ed8', textDecoration: 'none' }}>
          Project details →
        </Link>
        <p style={{ fontSize: '0.75rem', color: '#9ca3af', margin: 0 }}>
          © 2026 TalentMap
        </p>
      </div>

      <style>{`
        @media (max-width: 860px) {
          .hero-grid { flex-direction: column; }
          .hero-graphic { max-width: 280px !important; }
        }
        @media (max-width: 640px) {
          .role-row { flex-wrap: wrap; }
        }
        @media (max-width: 420px) {
          .nav-secondary { display: none; }
        }
      `}</style>
    </div>
  );
}
