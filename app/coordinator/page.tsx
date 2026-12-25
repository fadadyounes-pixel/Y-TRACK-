'use client';

import { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import PageHeader from '../../components/PageHeader';
import Icon, { type IconName } from '../../components/Icon';
import { useAuth } from '../../contexts/AuthContext';
import { computeMatch, scoreColor, EXP_ORDER, type MatchBreakdown } from '@/lib/matching';
import { generateCVHtml, type WorkEntry, type Education, type CVStyle } from '@/lib/cvTemplate';
import { regionDisplay } from '@/lib/morocco';

/* ── Card/button styles (TALENTMAP.md spec) ─────────────────────────────
 * Matches globals.css's shared `.card`/`.btn-primary` values, kept as
 * local constants since this file also composes them inline (e.g.
 * ...CARD_STYLE spreads) alongside per-element overrides.
 */
const CARD_STYLE: React.CSSProperties = {
  background: '#ffffff', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.07), 0 4px 16px rgba(0,0,0,0.04)', padding: '1.5rem',
};
const BTN_PRIMARY_STYLE: React.CSSProperties = {
  background: '#1d4ed8', color: '#fff', padding: '0.75rem 1.75rem', borderRadius: 8,
  fontWeight: 600, fontSize: '0.95rem', display: 'inline-flex', alignItems: 'center',
  gap: '0.45rem',
};

/* ── Types ─────────────────────────────────────────── */
interface CV {
  id: string;
  fileName: string;
  fileSize: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  name: string;
  email: string;
  phone: string;
  sector: string;
  experience: string;
  skills: string[];
  summary: string;
  educationLevel?: string;
  languages?: string[];
  languageLevels?: Record<string, string>;
  // Full CV content — persisted by the candidate's CV builder — so the
  // coordinator's downloadable CV matches what the candidate sees, not a
  // stripped-down summary.
  work?: WorkEntry[];
  education?: Education;
  certifications?: string[];
  targetRoles?: string[];
  photo?: string;
  linkedin?: string;
  portfolio?: string;
  github?: string;
  showIdNumber?: boolean;
  address?: string;
  city?: string;
  region?: string;
  prefecture?: string;
  arrondissement?: string;
  idNumber?: string;
  cvStyle?: CVStyle;
  // Legacy top-level education fields written by the profile page before
  // the CV builder's richer `education` object exists for a candidate.
  diploma?: string;
  institution?: string;
  graduationYear?: string;
  error?: string;
}

interface Job {
  id: string;
  title: string;
  company: string;
  sector: string;
  experience: string;
  location: string;
  salary?: string;
  skills: string[];
  description?: string;
  status: string;
  createdAt?: string;
  educationLevel?: string;
  languages?: string[];
}

type MatchResult = MatchBreakdown;

interface Application {
  id: string;
  candidateId: string;
  candidateName: string;
  jobId: string;
  jobTitle: string;
  company: string;
  status: 'Applied' | 'Reviewed' | 'Interview' | 'Hired' | 'Rejected';
  appliedAt: string;
}

const APPLICATION_STAGES: { key: Application['status']; label: string; color: string }[] = [
  { key: 'Applied',   label: 'Candidatures', color: '#6b7280' },
  { key: 'Reviewed',  label: 'En examen',    color: '#38BDF8' },
  { key: 'Interview', label: 'Entretien',    color: '#f59e0b' },
  { key: 'Hired',     label: 'Recruté(e)',   color: '#059669' },
  { key: 'Rejected',  label: 'Non retenu(e)', color: '#991b1b' },
];

function initials(name: string) {
  return name.split(' ').map(n => n[0] || '').join('').toUpperCase().slice(0, 2) || '?';
}

function avatarColor(name: string) {
  const hues = [210, 245, 175, 30, 280, 145, 0, 55];
  const h = hues[(name.charCodeAt(0) || 0) % hues.length];
  return { bg: `hsl(${h},70%,90%)`, color: `hsl(${h},65%,30%)` };
}

/* ── Mini score bar ─────────────────────────────────── */
function ScoreBar({ label, pts, max, color }: { label: string; pts: number; max: number; color: string }) {
  return (
    <div style={{ marginBottom: '4px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', marginBottom: '2px' }}>
        <span style={{ color: '#9ca3af' }}>{label}</span>
        <span style={{ fontWeight: 700, color: '#374151' }}>{pts}/{max}</span>
      </div>
      <div style={{ height: '4px', background: '#e5e7eb', borderRadius: '2px', overflow: 'hidden' }}>
        <div style={{ height: '100%', borderRadius: '2px', background: color, width: `${(pts / max) * 100}%`, transition: 'width 0.4s ease' }} />
      </div>
    </div>
  );
}

/* ── PDF Download ───────────────────────────────────── */
// Renders the SAME professional template the candidate sees in their own CV
// builder, so coordinators never get a stripped-down summary sheet missing
// work experience, education, or certifications.
function downloadCvPDF(cv: CV) {
  // generateCVHtml expects education as an array (a candidate CV may list
  // several diplomas); older/shallow Redis records still store a single
  // object (or the flat diploma/institution/graduationYear fields), so wrap
  // whichever shape is present into a one-item array.
  const education: Education[] = cv.education?.degree
    ? [cv.education]
    : [{ degree: cv.diploma || '', institution: cv.institution || '', year: cv.graduationYear || '' }];

  const html = generateCVHtml({
    name: cv.name || cv.fileName,
    email: cv.email || '',
    phone: cv.phone || '',
    address: cv.address || cv.city || '',
    idNumber: cv.idNumber || '',
    summary: cv.summary,
    skills: cv.skills,
    languages: cv.languages || [],
    languageLevels: cv.languageLevels,
    experience: cv.experience,
    sector: cv.sector,
    work: cv.work || [],
    education,
    targetRoles: cv.targetRoles,
    certifications: cv.certifications,
    photo: cv.photo,
    linkedin: cv.linkedin,
    portfolio: cv.portfolio,
    github: cv.github,
    showIdNumber: cv.showIdNumber,
  }, cv.cvStyle);

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  iframe.src = url;
  document.body.appendChild(iframe);
  const cleanup = () => {
    if (document.body.contains(iframe)) document.body.removeChild(iframe);
    URL.revokeObjectURL(url);
  };
  iframe.onload = () => {
    try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); } catch { cleanup(); }
    setTimeout(cleanup, 60000);
  };
  setTimeout(() => {
    try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); } catch {}
    setTimeout(cleanup, 60000);
  }, 1500);
}

/* ── CV Panel (slide-in drawer) ─────────────────────── */
function CVPanel({ cv, jobs, onClose }: { cv: CV; jobs: Job[]; onClose: () => void }) {
  const av = avatarColor(cv.name || cv.fileName);
  const topMatches = useMemo(() => {
    return jobs
      .filter(j => j.status === 'Open' || j.status === 'open')
      .map(j => ({ job: j, match: computeMatch(cv, j) }))
      .sort((a, b) => b.match.total - a.match.total)
      .slice(0, 5);
  }, [cv, jobs]);

  return (
    <>
      {/* Backdrop */}
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 40 }} />
      {/* Drawer */}
      <div style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, width: '480px', maxWidth: '100vw',
        background: '#ffffff', boxShadow: '-4px 0 32px rgba(0,0,0,0.15)',
        zIndex: 50, overflowY: 'auto', display: 'flex', flexDirection: 'column',
      }}>
        {/* Header */}
        <div style={{ padding: '1.5rem 1.5rem 1.25rem', borderBottom: '1px solid #e5e7eb', position: 'sticky', top: 0, background: '#ffffff', zIndex: 10 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem' }}>
            <div style={{ width: '52px', height: '52px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem', fontWeight: 800, flexShrink: 0 }}>
              {initials(cv.name || cv.fileName)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#0a1f5c', marginBottom: '0.2rem' }}>{cv.name || cv.fileName}</div>
              <div style={{ fontSize: '0.75rem', color: '#9ca3af', marginBottom: '0.5rem' }}>{cv.fileName} · {cv.fileSize}</div>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                {cv.sector && <span style={{ padding: '0.15rem 0.6rem', borderRadius: '9999px', fontSize: '0.7rem', fontWeight: 700, background: '#eff6ff', color: '#2563eb' }}>{cv.sector}</span>}
                {cv.experience && <span style={{ padding: '0.15rem 0.6rem', borderRadius: '9999px', fontSize: '0.7rem', fontWeight: 700, background: '#d1fae5', color: '#065f46' }}>{cv.experience}</span>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
              <button
                onClick={() => downloadCvPDF(cv)}
                title="Télécharger PDF"
                style={{ background: '#eff6ff', border: '1.5px solid #93c5fd', borderRadius: '8px', padding: '0 12px', height: '32px', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', color: '#2563eb', display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}
              >
                ⬇ PDF
              </button>
              <button onClick={onClose} style={{ background: '#f3f4f6', border: 'none', borderRadius: '50%', width: '32px', height: '32px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280' }}><Icon name="x" size={15}/></button>
            </div>
          </div>
        </div>

        <div style={{ padding: '1.25rem 1.5rem', flex: 1 }}>
          {/* Contact */}
          <section style={{ marginBottom: '1.25rem' }}>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem' }}>Contact</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              <div style={{ padding: '0.65rem', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                <div style={{ fontSize: '0.68rem', color: '#9ca3af', fontWeight: 700 }}>CIN</div>
                <div style={{ fontSize: '0.82rem', color: '#0a1f5c', fontWeight: 500, marginTop: '2px', fontFamily: 'monospace' }}>{cv.id}</div>
              </div>
              {cv.email && (
                <div style={{ padding: '0.65rem', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                  <div style={{ fontSize: '0.68rem', color: '#9ca3af', fontWeight: 700 }}>Email</div>
                  <div style={{ fontSize: '0.82rem', color: '#0a1f5c', fontWeight: 500, marginTop: '2px', wordBreak: 'break-all' }}>{cv.email}</div>
                </div>
              )}
              {cv.phone && (
                <div style={{ padding: '0.65rem', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                  <div style={{ fontSize: '0.68rem', color: '#9ca3af', fontWeight: 700 }}>Téléphone</div>
                  <div style={{ fontSize: '0.82rem', color: '#0a1f5c', fontWeight: 500, marginTop: '2px' }}>{cv.phone}</div>
                </div>
              )}
              {regionDisplay(cv.region, cv.prefecture, cv.arrondissement) && (
                <div style={{ padding: '0.65rem', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                  <div style={{ fontSize: '0.68rem', color: '#9ca3af', fontWeight: 700 }}>Région</div>
                  <div style={{ fontSize: '0.82rem', color: '#0a1f5c', fontWeight: 500, marginTop: '2px' }}>{regionDisplay(cv.region, cv.prefecture, cv.arrondissement)}</div>
                </div>
              )}
            </div>
          </section>

          {/* Summary */}
          {cv.summary && (
            <section style={{ marginBottom: '1.25rem' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem' }}>Accroche</div>
              <div style={{ fontSize: '0.875rem', color: '#374151', lineHeight: 1.65, fontStyle: 'italic', borderLeft: '3px solid #2563eb', paddingLeft: '0.75rem', background: '#eff6ff', borderRadius: '0 8px 8px 0', padding: '0.75rem 0.75rem 0.75rem 1rem' }}>
                {cv.summary}
              </div>
            </section>
          )}

          {/* Skills */}
          {cv.skills.length > 0 && (
            <section style={{ marginBottom: '1.25rem' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem' }}>Compétences</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {cv.skills.map(s => (
                  <span key={s} style={{ padding: '0.3rem 0.7rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, background: '#dbeafe', color: '#93C5FD' }}>{s}</span>
                ))}
              </div>
            </section>
          )}

          {/* Best matching jobs */}
          <section>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.7rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem' }}>
              <Icon name="target" size={12}/>Meilleures offres ({topMatches.length})
            </div>
            {topMatches.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '1.5rem', color: '#9ca3af', fontSize: '0.85rem' }}>
                Aucune offre ouverte pour le moment
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {topMatches.map(({ job, match }) => {
                  const sc = scoreColor(match.total);
                  return (
                    <div key={job.id} style={{ padding: '0.9rem', background: '#f9fafb', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.875rem', color: '#0a1f5c' }}>{job.title}</div>
                          <div style={{ fontSize: '0.75rem', color: '#6b7280' }}>{job.company} · {job.location}</div>
                        </div>
                        <span style={{ padding: '0.2rem 0.65rem', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: 800, background: sc.bg, color: sc.color, flexShrink: 0, marginLeft: '0.5rem' }}>
                          {match.total}%
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <ScoreBar label="Compétences" pts={match.skillsPts} max={40} color="#2563eb" />
                        <ScoreBar label="Expérience" pts={match.experiencePts} max={30} color="#059669" />
                        <ScoreBar label="Formation" pts={match.educationPts} max={20} color="#38BDF8" />
                        <ScoreBar label="Langues" pts={match.languagePts} max={10} color="#7c3aed" />
                      </div>
                      {match.matchedSkills.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.5rem' }}>
                          {match.matchedSkills.map(s => (
                            <span key={s} style={{ padding: '0.1rem 0.45rem', borderRadius: '4px', fontSize: '0.68rem', fontWeight: 700, background: '#d1fae5', color: '#065f46' }}>{s}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

/* ── Job Match Panel (inline) ───────────────────────── */
function JobMatchPanel({ job, cvs, onSelectCV }: { job: Job; cvs: CV[]; onSelectCV: (cv: CV) => void }) {
  const ranked = useMemo(() => {
    return cvs
      .filter(cv => cv.status === 'done')
      .map(cv => ({ cv, match: computeMatch(cv, job) }))
      .sort((a, b) => b.match.total - a.match.total);
  }, [job, cvs]);

  if (ranked.length === 0) {
    return (
      <div style={{ padding: '1.5rem', textAlign: 'center', color: '#9ca3af', fontSize: '0.85rem' }}>
        Aucun candidat disponible — <Link href="/coordinator/upload" style={{ color: '#2563eb', fontWeight: 600 }}>Importer des CVs</Link>
      </div>
    );
  }

  return (
    <div style={{ padding: '0.75rem 1rem 1rem', borderTop: '1px solid #e5e7eb', background: '#f9fafb' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.6rem' }}>
        <Icon name="target" size={12}/>{ranked.length} candidat{ranked.length !== 1 ? 's' : ''} classés par pertinence
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
        {ranked.map(({ cv, match }, i) => {
          const sc = scoreColor(match.total);
          const av = avatarColor(cv.name || cv.fileName);
          return (
            <div key={cv.id}
              onClick={() => onSelectCV(cv)}
              style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.7rem 0.85rem', background: '#ffffff', borderRadius: '8px', border: `1.5px solid ${i < 3 && match.total >= 50 ? '#93c5fd' : '#e5e7eb'}`, cursor: 'pointer', transition: 'box-shadow 0.15s' }}
            >
              <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.72rem', fontWeight: 800, flexShrink: 0 }}>
                {initials(cv.name || cv.fileName)}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.85rem', color: '#0a1f5c', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cv.name || cv.fileName}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.2rem', marginTop: '0.2rem' }}>
                  {match.matchedSkills.slice(0, 3).map(s => (
                    <span key={s} style={{ padding: '0.05rem 0.4rem', borderRadius: '3px', fontSize: '0.65rem', fontWeight: 700, background: '#d1fae5', color: '#065f46' }}>{s}</span>
                  ))}
                  {cv.skills.filter(s => !match.matchedSkills.includes(s)).slice(0, 2).map(s => (
                    <span key={s} style={{ padding: '0.05rem 0.4rem', borderRadius: '3px', fontSize: '0.65rem', fontWeight: 600, background: '#f3f4f6', color: '#6b7280' }}>{s}</span>
                  ))}
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ padding: '0.2rem 0.6rem', borderRadius: '9999px', fontSize: '0.78rem', fontWeight: 800, background: sc.bg, color: sc.color }}>{match.total}%</div>
                <div style={{ fontSize: '0.65rem', color: '#9ca3af', marginTop: '2px' }}>Voir CV →</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Main Dashboard ─────────────────────────────────── */
export default function CoordinatorDashboard() {
  const { user, initialized } = useAuth();
  const router = useRouter();

  const [tab, setTab] = useState<'overview' | 'candidates' | 'jobs' | 'matching' | 'applications'>('overview');
  const [cvs, setCvs] = useState<CV[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);

  // Candidates tab state
  const [search, setSearch] = useState('');
  const [filterSector, setFilterSector] = useState('All');
  const [filterExp, setFilterExp] = useState('All');

  // CV panel state
  const [selectedCV, setSelectedCV] = useState<CV | null>(null);

  // Jobs tab state
  const [expandedJob, setExpandedJob] = useState<string | null>(null);

  // Matching tab state
  const [matchJob, setMatchJob] = useState<string>('');
  const [aiInsights, setAiInsights] = useState<{ topPick: string; rationale: string; gaps: string[]; questions: string[] } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    if (initialized && (!user || user.role !== 'coordinator')) router.push('/login');
  }, [user, initialized, router]);

  // Load real data from Redis
  useEffect(() => {
    if (!user || user.role !== 'coordinator') return;
    setLoading(true);
    fetch('/api/sheets')
      .then(r => r.json())
      .then(data => {
        if (data.cvs?.length) setCvs(data.cvs.filter((c: CV) => c.status === 'done'));
        if (data.jobs?.length) setJobs(data.jobs);
        if (data.applications?.length) setApplications(data.applications);
        // Fallback to localStorage cache
        if (!data.cvs?.length) {
          try {
            const cached = localStorage.getItem('coordinator_cvs');
            if (cached) setCvs(JSON.parse(cached).filter((c: CV) => c.status === 'done'));
          } catch {}
        }
        if (!data.jobs?.length) {
          try {
            const cached = localStorage.getItem('coordinator_jobs');
            if (cached) setJobs(JSON.parse(cached));
          } catch {}
        }
      })
      .catch(() => {
        try {
          const cv = localStorage.getItem('coordinator_cvs');
          if (cv) setCvs(JSON.parse(cv).filter((c: CV) => c.status === 'done'));
          const jb = localStorage.getItem('coordinator_jobs');
          if (jb) setJobs(JSON.parse(jb));
        } catch {}
      })
      .finally(() => setLoading(false));
  }, [user]);

  /* ── Derived stats ── */
  const stats = useMemo(() => {
    const doneCvs = cvs.filter(c => c.status === 'done');
    const openJobs = jobs.filter(j => j.status === 'Open' || j.status === 'open');
    let totalMatchScore = 0, matchCount = 0;
    doneCvs.forEach(cv => {
      openJobs.forEach(job => {
        const m = computeMatch(cv, job);
        if (m.total >= 50) { totalMatchScore += m.total; matchCount++; }
      });
    });
    const avgScore = matchCount > 0 ? Math.round(totalMatchScore / matchCount) : 0;
    const excellentMatches = (() => {
      let count = 0;
      doneCvs.forEach(cv => {
        const best = openJobs.reduce((max, job) => Math.max(max, computeMatch(cv, job).total), 0);
        if (best >= 70) count++;
      });
      return count;
    })();
    return { totalCvs: doneCvs.length, openJobs: openJobs.length, avgScore, excellentMatches };
  }, [cvs, jobs]);

  /* ── Top matches for overview ── */
  const topMatches = useMemo(() => {
    const openJobs = jobs.filter(j => j.status === 'Open' || j.status === 'open');
    const result: { cv: CV; bestJob: Job; bestMatch: MatchResult; bestScore: number }[] = [];
    cvs.filter(c => c.status === 'done').forEach(cv => {
      let bestScore = 0, bestJob: Job | null = null, bestMatch: MatchResult | null = null;
      openJobs.forEach(job => {
        const m = computeMatch(cv, job);
        if (m.total > bestScore) { bestScore = m.total; bestJob = job; bestMatch = m; }
      });
      if (bestJob && bestMatch) result.push({ cv, bestJob, bestMatch, bestScore });
    });
    return result.sort((a, b) => b.bestScore - a.bestScore).slice(0, 8);
  }, [cvs, jobs]);

  /* ── Candidates filters ── */
  const sectors = useMemo(() => ['All', ...Array.from(new Set(cvs.map(c => c.sector).filter(Boolean)))], [cvs]);
  const filteredCvs = useMemo(() => {
    return cvs.filter(cv => {
      const q = search.toLowerCase();
      const matchQ = !q || (cv.name || '').toLowerCase().includes(q) ||
        cv.skills.some(s => s.toLowerCase().includes(q)) ||
        (cv.sector || '').toLowerCase().includes(q);
      const matchS = filterSector === 'All' || cv.sector === filterSector;
      const matchE = filterExp === 'All' || cv.experience === filterExp;
      return matchQ && matchS && matchE;
    });
  }, [cvs, search, filterSector, filterExp]);

  /* ── Matching tab job ── */
  const activeMatchJob = matchJob ? jobs.find(j => j.id === matchJob) : jobs[0];
  const matchRanked = useMemo(() => {
    if (!activeMatchJob) return [];
    return cvs
      .filter(c => c.status === 'done')
      .map(cv => ({ cv, match: computeMatch(cv, activeMatchJob) }))
      .sort((a, b) => b.match.total - a.match.total);
  }, [cvs, activeMatchJob]);

  // Every hook above must run unconditionally on every render (Rules of
  // Hooks) — this guard used to sit before matchRanked's useMemo, so the
  // first render (before user/initialized load) skipped that hook entirely
  // while a later render reached it, and React crashed on the mismatched
  // hook count.
  if (!initialized || !user || user.role !== 'coordinator') return null;

  /* ── AI Insights generator ── */
  const generateAiInsights = async () => {
    if (!activeMatchJob) return;
    setAiLoading(true);
    setAiInsights(null);
    const top5 = matchRanked.slice(0, 5).map(({ cv, match }) => ({
      name: cv.name || cv.fileName,
      sector: cv.sector,
      experience: cv.experience,
      skills: cv.skills,
      score: match.total,
      matchedSkills: match.matchedSkills,
    }));
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: `Offre: ${activeMatchJob.title} chez ${activeMatchJob.company}\nSecteur: ${activeMatchJob.sector} | Expérience: ${activeMatchJob.experience}\nCompétences requises: ${activeMatchJob.skills.join(', ')}\n\nTop candidats (par score):\n${top5.map((c, i) => `${i + 1}. ${c.name} — ${c.sector} / ${c.experience} — Score: ${c.score}% — Skills correspondantes: ${c.matchedSkills.join(', ') || 'aucune'}`).join('\n')}` }],
          system: 'Tu es un expert en recrutement sur le marché marocain, familier des attentes des employeurs locaux (grandes entreprises et PME) et des réalités du marché de l\'emploi au Maroc. Analyse ces candidats pour ce poste. Réponds UNIQUEMENT avec ce JSON valide sans markdown:\n{"topPick":"nom du meilleur candidat + 1 phrase courte expliquant pourquoi il est le meilleur fit","rationale":"2-3 phrases synthétisant le classement global et les forces communes","gaps":["lacune ou besoin de formation identifié 1","lacune 2","lacune 3"],"questions":["Question entretien ciblée au poste 1","Question 2","Question 3"]}',
          task: 'json',
          max_tokens: 700,
        }),
      });
      const data = await res.json();
      const text = data.content?.[0]?.text || '';
      const m = text.match(/\{[\s\S]*\}/);
      if (m) setAiInsights(JSON.parse(m[0]));
    } catch {}
    setAiLoading(false);
  };

  const excellent = matchRanked.filter(x => x.match.total >= 70);
  const good = matchRanked.filter(x => x.match.total >= 50 && x.match.total < 70);
  const others = matchRanked.filter(x => x.match.total < 50);

  /* ── Application pipeline ── */
  function updateApplicationStatus(app: Application, status: Application['status']) {
    setApplications(p => p.map(a => a.id === app.id ? { ...a, status } : a));
    fetch('/api/sheets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'save_application', application: { ...app, status } }),
    }).catch(() => {});
  }

  /* ── Styles ── */
  const inp: React.CSSProperties = { padding: '0.55rem 0.9rem', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '0.85rem', fontFamily: 'inherit', background: '#ffffff' };
  const tabBtn = (active: boolean): React.CSSProperties => ({
    padding: '0.55rem 1.25rem', fontSize: '0.875rem', fontWeight: 600, cursor: 'pointer', border: 'none',
    background: active ? '#2563eb' : 'white', color: active ? 'white' : '#6b7280', transition: 'all 0.15s',
  });

  /* ── Sidebar nav items ── */
  const NAV: { key: typeof tab; icon: IconName; label: string }[] = [
    { key: 'overview',     icon: 'chart-bar', label: 'Vue d\'ensemble' },
    { key: 'candidates',   icon: 'users',     label: `Candidats${cvs.length > 0 ? ` (${cvs.length})` : ''}` },
    { key: 'jobs',         icon: 'briefcase', label: `Offres${jobs.length > 0 ? ` (${jobs.length})` : ''}` },
    { key: 'matching',     icon: 'sparkles',  label: 'Matching Expert RH' },
    { key: 'applications', icon: 'mail',      label: `Candidatures${applications.length > 0 ? ` (${applications.length})` : ''}` },
  ];

  return (
    <div style={{ minHeight: '100vh', fontFamily: 'Inter, -apple-system, sans-serif' }}>
      <PageHeader label="Coordinator Portal" icon="briefcase" />

      {/* ── Tab bar ── */}
      <div style={{ background: '#ffffff', borderBottom: '1px solid #e5e7eb', padding: '0.875rem 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', position: 'sticky', top: 0, zIndex: 20 }}>
        <div className="container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', padding: 0 }}>
          <div className="tab-group">
            {NAV.map(n => {
              const active = tab === n.key;
              return (
                <button key={n.key} onClick={() => setTab(n.key)} className={`tab-button${active ? ' active-coordinator' : ''}`}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Icon name={n.icon} size={15} />
                  {n.label}
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <span style={{ fontSize: '0.8rem', color: '#6b7280', fontWeight: 600 }}>{user.name || user.id}</span>
            <Link href="/coordinator/upload" style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '0.5rem 0.9rem', borderRadius: '7px', background: '#2563eb', color: '#fff', fontSize: '0.78rem', fontWeight: 700, textDecoration: 'none' }}>
              <Icon name="folder" size={14}/>Importer CVs
            </Link>
            <Link href="/coordinator/jobs" style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '0.5rem 0.9rem', borderRadius: '7px', background: 'transparent', color: '#1d4ed8', fontSize: '0.78rem', fontWeight: 600, textDecoration: 'none', border: '1.5px solid #1d4ed8' }}>
              <Icon name="plus" size={14}/>Nouvelle offre
            </Link>
          </div>
        </div>
      </div>

      <main style={{ background: '#f9fafb' }}>
        {!loading && cvs.length === 0 && (
          <div className="container" style={{ padding: '0.6rem 1.5rem 0' }}>
            <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>Aucun CV — commencez par en importer</span>
          </div>
        )}

        {/* CV Panel */}
        {selectedCV && <CVPanel cv={selectedCV} jobs={jobs} onClose={() => setSelectedCV(null)} />}

        <div className="container" style={{ padding: '1.75rem 1.5rem' }}>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1rem', marginBottom: '1.75rem' }}>
          {([
            { label: 'CVs importés',        value: loading ? '…' : stats.totalCvs,         accent: '#2563eb', icon: 'file-text' },
            { label: 'Offres ouvertes',      value: loading ? '…' : stats.openJobs,         accent: '#38BDF8', icon: 'briefcase' },
            { label: 'Profils excellents',   value: loading ? '…' : stats.excellentMatches, accent: '#059669', icon: 'star' },
            { label: 'Score moy. matching',  value: loading ? '…' : (stats.avgScore > 0 ? stats.avgScore + '%' : '—'), accent: '#7c3aed', icon: 'chart-bar' },
          ] as { label: string; value: string | number; accent: string; icon: IconName }[]).map(s => (
            <div key={s.label} style={{
              background: '#ffffff', borderRadius: '10px',
              border: '1px solid #e5e7eb', padding: '1.25rem 1.5rem',
              boxShadow: '0 1px 3px rgba(0,0,0,.04)',
              borderLeft: `3px solid ${s.accent}`,
              display: 'flex', alignItems: 'center', gap: '1rem',
            }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: `${s.accent}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Icon name={s.icon} size={20} color={s.accent} />
              </div>
              <div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0a1f5c', lineHeight: 1 }}>{s.value}</div>
                <div style={{ fontSize: '0.73rem', color: '#6b7280', marginTop: '0.4rem', fontWeight: 500 }}>{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* ══════════════════════════ OVERVIEW ══════════════════════════ */}
        {tab === 'overview' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 340px', gap: '1.5rem' }}>
            <div style={CARD_STYLE}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#0a1f5c', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Icon name="target" size={18}/>Top profils / offres</h2>
              {topMatches.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#9ca3af' }}>
                  <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 0.75rem' }}>
                    <Icon name="sparkles" size={26} color="#2563eb" />
                  </div>
                  <p style={{ fontWeight: 600, color: '#6b7280', marginBottom: '0.5rem' }}>Le matching Expert RH attend vos données</p>
                  <p style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>Importez des CVs et créez des offres pour voir les matches automatiques.</p>
                  <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                    <Link href="/coordinator/upload" style={{ ...BTN_PRIMARY_STYLE, display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', padding: '0.5rem 1rem', textDecoration: 'none' }}><Icon name="folder" size={14}/>Importer CVs</Link>
                    <Link href="/coordinator/jobs" style={{ ...BTN_PRIMARY_STYLE, background: '#38BDF8', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', padding: '0.5rem 1rem', textDecoration: 'none' }}><Icon name="plus" size={14}/>Créer offre</Link>
                  </div>
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                      {['Candidat', 'Meilleure offre', 'Compétences clés', 'Score'].map(h => (
                        <th key={h} style={{ textAlign: 'left', padding: '0.5rem 0.75rem', fontSize: '0.72rem', color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {topMatches.map(({ cv, bestJob, bestMatch, bestScore }, i) => {
                      const sc = scoreColor(bestScore);
                      const av = avatarColor(cv.name || cv.fileName);
                      return (
                        <tr key={cv.id} onClick={() => setSelectedCV(cv)} style={{ borderBottom: '1px solid #f3f4f6', cursor: 'pointer' }}>
                          <td style={{ padding: '0.7rem 0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <div style={{ width: '30px', height: '30px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.68rem', fontWeight: 800, flexShrink: 0 }}>
                                {initials(cv.name || cv.fileName)}
                              </div>
                              <div>
                                <div style={{ fontWeight: 600, fontSize: '0.85rem', color: '#0a1f5c' }}>{cv.name || cv.fileName}</div>
                                <div style={{ fontSize: '0.7rem', color: '#9ca3af' }}>{cv.experience}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '0.7rem 0.75rem', fontSize: '0.82rem', color: '#6b7280' }}>
                            {bestJob?.title}<br /><span style={{ fontSize: '0.7rem' }}>{bestJob?.company}</span>
                          </td>
                          <td style={{ padding: '0.7rem 0.75rem' }}>
                            <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                              {(bestMatch?.matchedSkills || []).slice(0, 2).map(s => (
                                <span key={s} style={{ background: '#d1fae5', color: '#065f46', borderRadius: '4px', padding: '0.1rem 0.4rem', fontSize: '0.65rem', fontWeight: 700 }}>{s}</span>
                              ))}
                              {cv.skills.filter(s => !(bestMatch?.matchedSkills || []).includes(s)).slice(0, 1).map(s => (
                                <span key={s} style={{ background: '#eff6ff', color: '#2563eb', borderRadius: '4px', padding: '0.1rem 0.4rem', fontSize: '0.65rem', fontWeight: 600 }}>{s}</span>
                              ))}
                            </div>
                          </td>
                          <td style={{ padding: '0.7rem 0.75rem' }}>
                            <span style={{ padding: '0.2rem 0.65rem', borderRadius: '9999px', fontSize: '0.78rem', fontWeight: 800, background: sc.bg, color: sc.color }}>{bestScore}%</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Active jobs sidebar */}
            <div style={CARD_STYLE}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#0a1f5c', display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Icon name="briefcase" size={18}/>Offres actives</h2>
                <Link href="/coordinator/jobs" style={{ fontSize: '0.78rem', color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>Gérer →</Link>
              </div>
              {jobs.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1.5rem', color: '#9ca3af', fontSize: '0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.5rem' }}><Icon name="document" size={26} color="#9ca3af"/></div>
                  <p>Aucune offre — <Link href="/coordinator/jobs" style={{ color: '#2563eb', fontWeight: 600 }}>créer une offre</Link></p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {jobs.map(j => {
                    const isOpen = j.status === 'Open' || j.status === 'open';
                    const matchCount = cvs.filter(cv => computeMatch(cv, j).total >= 50).length;
                    return (
                      <div key={j.id}
                        onClick={() => { setTab('matching'); setMatchJob(j.id); }}
                        style={{ padding: '0.85rem', background: isOpen ? '#e0f2fe' : '#f9fafb', borderRadius: '8px', borderLeft: `3px solid ${isOpen ? '#2563eb' : '#e5e7eb'}`, cursor: 'pointer', transition: 'box-shadow 0.15s' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.875rem', color: '#0a1f5c', marginBottom: '0.2rem' }}>{j.title}</div>
                        <div style={{ fontSize: '0.78rem', color: '#6b7280', marginBottom: '0.4rem' }}>{j.company} · {j.sector}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.75rem', color: '#2563eb', fontWeight: 700 }}>
                            {matchCount} profil{matchCount !== 1 ? 's' : ''} ≥50%
                          </span>
                          <span style={{ fontSize: '0.7rem', padding: '0.15rem 0.55rem', borderRadius: '9999px', background: isOpen ? '#d1fae5' : '#f3f4f6', color: isOpen ? '#065f46' : '#6b7280', fontWeight: 700 }}>{j.status}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══════════════════════════ CANDIDATES ══════════════════════════ */}
        {tab === 'candidates' && (
          <div>
            <div style={{ display: 'flex', gap: '0.65rem', marginBottom: '1.25rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Nom, compétence, secteur…" style={{ ...inp, width: '240px' }} />
              <select value={filterSector} onChange={e => setFilterSector(e.target.value)} style={inp}>
                {sectors.map(s => <option key={s}>{s}</option>)}
              </select>
              <select value={filterExp} onChange={e => setFilterExp(e.target.value)} style={inp}>
                {['All', ...EXP_ORDER].map(e => <option key={e}>{e}</option>)}
              </select>
              <span style={{ fontSize: '0.8rem', color: '#9ca3af' }}>{filteredCvs.length} résultat{filteredCvs.length !== 1 ? 's' : ''}</span>
            </div>

            {loading ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem', color: '#9ca3af' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.5rem' }}><Icon name="clock" size={26} color="#9ca3af"/></div>
                <p>Chargement des candidats…</p>
              </div>
            ) : cvs.length === 0 ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}><Icon name="inbox" size={36} color="#9ca3af"/></div>
                <p style={{ fontWeight: 700, color: '#374151', marginBottom: '0.5rem' }}>Aucun CV importé</p>
                <p style={{ color: '#9ca3af', fontSize: '0.875rem', marginBottom: '1.25rem' }}>
                  Importez des CVs pour les voir apparaître ici avec leurs profils extraits par l'Expert RH.
                </p>
                <Link href="/coordinator/upload" style={{ ...BTN_PRIMARY_STYLE, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Icon name="folder" size={14}/>Importer des CVs (20+ en simultané)
                </Link>
              </div>
            ) : (
              <div style={{ ...CARD_STYLE, padding: 0, overflow: 'hidden' }}>
                <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#0a1f5c' }}>Candidats ({filteredCvs.length})</h2>
                  <Link href="/coordinator/upload" style={{ fontSize: '0.78rem', color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>+ Importer</Link>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {filteredCvs.map((cv, i) => {
                    const av = avatarColor(cv.name || cv.fileName);
                    const openJobs = jobs.filter(j => j.status === 'Open' || j.status === 'open');
                    const bestScore = openJobs.length > 0
                      ? Math.max(...openJobs.map(j => computeMatch(cv, j).total))
                      : null;
                    const sc = bestScore !== null ? scoreColor(bestScore) : null;
                    return (
                      <div key={cv.id}
                        onClick={() => setSelectedCV(cv)}
                        style={{ display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem 1.25rem', borderBottom: i < filteredCvs.length - 1 ? '1px solid #f3f4f6' : 'none', cursor: 'pointer', transition: 'background 0.15s', background: '#ffffff' }}
                        onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
                        onMouseLeave={e => (e.currentTarget.style.background = 'white')}
                      >
                        <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85rem', fontWeight: 800, flexShrink: 0 }}>
                          {initials(cv.name || cv.fileName)}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0a1f5c', marginBottom: '0.15rem' }}>{cv.name || cv.fileName}</div>
                          <div style={{ fontSize: '0.75rem', color: '#6b7280', marginBottom: '0.35rem' }}>
                            {cv.sector && <span style={{ marginRight: '0.5rem' }}>{cv.sector}</span>}
                            {cv.experience && <span style={{ color: '#9ca3af' }}>{cv.experience}</span>}
                          </div>
                          <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                            {cv.skills.slice(0, 4).map(s => <span key={s} style={{ background: '#dbeafe', color: '#93C5FD', borderRadius: '4px', padding: '0.1rem 0.45rem', fontSize: '0.68rem', fontWeight: 600 }}>{s}</span>)}
                            {cv.skills.length > 4 && <span style={{ fontSize: '0.68rem', color: '#9ca3af', alignSelf: 'center' }}>+{cv.skills.length - 4}</span>}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.35rem' }}>
                          {sc && bestScore !== null ? (
                            <span style={{ padding: '0.25rem 0.7rem', borderRadius: '9999px', fontSize: '0.78rem', fontWeight: 800, background: sc.bg, color: sc.color }}>{bestScore}%</span>
                          ) : (
                            <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>—</span>
                          )}
                          <button
                            onClick={e => { e.stopPropagation(); downloadCvPDF(cv); }}
                            style={{ padding: '0.2rem 0.6rem', borderRadius: '6px', border: '1.5px solid #93c5fd', background: '#eff6ff', color: '#2563eb', fontSize: '0.68rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            ⬇ PDF
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {filteredCvs.length === 0 && (
                  <div style={{ padding: '2rem', textAlign: 'center', color: '#9ca3af', fontSize: '0.875rem' }}>Aucun candidat ne correspond à votre recherche.</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════ JOBS ══════════════════════════ */}
        {tab === 'jobs' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0a1f5c' }}>Toutes les offres ({jobs.length})</h2>
              <Link href="/coordinator/jobs" style={{ ...BTN_PRIMARY_STYLE, textDecoration: 'none', fontSize: '0.85rem', padding: '0.5rem 1rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}><Icon name="plus" size={14}/>Nouvelle offre</Link>
            </div>

            {loading ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem', color: '#9ca3af' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.5rem' }}><Icon name="clock" size={26} color="#9ca3af"/></div>
                <p>Chargement des offres…</p>
              </div>
            ) : jobs.length === 0 ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}><Icon name="document" size={36} color="#9ca3af"/></div>
                <p style={{ fontWeight: 700, color: '#374151', marginBottom: '0.5rem' }}>Aucune offre d'emploi</p>
                <p style={{ color: '#9ca3af', fontSize: '0.875rem', marginBottom: '1.25rem' }}>Créez des offres pour permettre à l'Expert RH de matcher les candidats.</p>
                <Link href="/coordinator/jobs" style={{ ...BTN_PRIMARY_STYLE, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Icon name="plus" size={14}/>Créer une offre
                </Link>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {jobs.map(j => {
                  const isOpen = j.status === 'Open' || j.status === 'open';
                  const isExpanded = expandedJob === j.id;
                  const matchCount = cvs.filter(cv => computeMatch(cv, j).total >= 50).length;
                  return (
                    <div key={j.id} style={{ ...CARD_STYLE, padding: 0, overflow: 'hidden', borderLeft: `4px solid ${isOpen ? '#2563eb' : '#e5e7eb'}` }}>
                      <div
                        onClick={() => setExpandedJob(isExpanded ? null : j.id)}
                        style={{ padding: '1.1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', gap: '1rem', flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '1rem', color: '#0a1f5c', marginBottom: '0.25rem' }}>{j.title}</div>
                          <div style={{ fontSize: '0.825rem', color: '#6b7280' }}>
                            {j.company} · {j.sector} · {j.experience} · {j.location}
                          </div>
                          {j.skills?.length > 0 && (
                            <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                              {j.skills.slice(0, 5).map(s => <span key={s} style={{ background: '#f3f4f6', color: '#374151', borderRadius: '4px', padding: '0.1rem 0.45rem', fontSize: '0.68rem', fontWeight: 600 }}>{s}</span>)}
                              {j.skills.length > 5 && <span style={{ fontSize: '0.68rem', color: '#9ca3af' }}>+{j.skills.length - 5}</span>}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '0.85rem', alignItems: 'center', flexShrink: 0 }}>
                          <button
                            onClick={e => { e.stopPropagation(); setTab('matching'); setMatchJob(j.id); }}
                            style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', padding: '0.4rem 0.85rem', borderRadius: '7px', border: '1.5px solid #2563eb', background: 'transparent', color: '#2563eb', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>
                            <Icon name="target" size={13}/>{matchCount} match{matchCount !== 1 ? 'es' : ''}
                          </button>
                          <span style={{ fontSize: '0.78rem', padding: '0.25rem 0.75rem', borderRadius: '9999px', background: isOpen ? '#d1fae5' : '#f3f4f6', color: isOpen ? '#065f46' : '#6b7280', fontWeight: 700 }}>{j.status}</span>
                          <span style={{ fontSize: '0.85rem', color: '#9ca3af' }}>{isExpanded ? '▲' : '▼'}</span>
                        </div>
                      </div>

                      {isExpanded && (
                        <JobMatchPanel job={j} cvs={cvs} onSelectCV={cv => setSelectedCV(cv)} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════ MATCHING EXPERT RH ══════════════════════════ */}
        {tab === 'matching' && (
          <div>
            {/* Job selector */}
            <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, color: '#374151', display: 'block', marginBottom: '0.35rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Sélectionner une offre</label>
                <select
                  value={matchJob || (jobs[0]?.id ?? '')}
                  onChange={e => { setMatchJob(e.target.value); setAiInsights(null); }}
                  style={{ ...inp, minWidth: '300px', fontWeight: 600, color: '#0a1f5c' }}>
                  {jobs.map(j => (
                    <option key={j.id} value={j.id}>{j.title} — {j.company}</option>
                  ))}
                </select>
              </div>
              {activeMatchJob && (
                <div style={{ padding: '0.65rem 1rem', background: '#e0f2fe', borderRadius: '8px', border: '1.5px solid #93c5fd' }}>
                  <div style={{ fontSize: '0.7rem', color: '#93C5FD', fontWeight: 700, marginBottom: '0.2rem' }}>{activeMatchJob.sector} · {activeMatchJob.experience}</div>
                  <div style={{ fontSize: '0.78rem', color: '#374151' }}>{activeMatchJob.location}</div>
                </div>
              )}
            </div>

            {!activeMatchJob || jobs.length === 0 ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}><Icon name="document" size={36} color="#9ca3af"/></div>
                <p style={{ fontWeight: 700, color: '#374151', marginBottom: '0.5rem' }}>Aucune offre disponible</p>
                <p style={{ color: '#9ca3af', fontSize: '0.875rem', marginBottom: '1.25rem' }}>Créez une offre d'emploi pour lancer le matching Expert RH.</p>
                <Link href="/coordinator/jobs" style={{ ...BTN_PRIMARY_STYLE, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}><Icon name="plus" size={14}/>Créer une offre</Link>
              </div>
            ) : cvs.length === 0 ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}><Icon name="inbox" size={36} color="#9ca3af"/></div>
                <p style={{ fontWeight: 700, color: '#374151', marginBottom: '0.5rem' }}>Aucun CV importé</p>
                <p style={{ color: '#9ca3af', fontSize: '0.875rem', marginBottom: '1.25rem' }}>Importez des CVs pour démarrer le matching automatique.</p>
                <Link href="/coordinator/upload" style={{ ...BTN_PRIMARY_STYLE, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}><Icon name="folder" size={14}/>Importer des CVs</Link>
              </div>
            ) : (
              <>
                {/* Job info card */}
                {activeMatchJob && (
                  <div style={{ ...CARD_STYLE, marginBottom: '1.5rem', borderLeft: '4px solid #2563eb', padding: '1.1rem 1.25rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#0a1f5c', marginBottom: '0.3rem' }}>{activeMatchJob.title}</div>
                        <div style={{ fontSize: '0.875rem', color: '#6b7280', marginBottom: '0.5rem' }}>{activeMatchJob.company} · {activeMatchJob.sector} · {activeMatchJob.experience} · {activeMatchJob.location}</div>
                        {activeMatchJob.skills?.length > 0 && (
                          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                            {activeMatchJob.skills.map(s => <span key={s} style={{ background: '#f3f4f6', color: '#374151', borderRadius: '4px', padding: '0.15rem 0.5rem', fontSize: '0.72rem', fontWeight: 600 }}>{s}</span>)}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '0.75rem' }}>
                        <div style={{ textAlign: 'center', padding: '0.6rem 1rem', background: '#d1fae5', borderRadius: '8px' }}>
                          <div style={{ fontWeight: 800, fontSize: '1.3rem', color: '#065f46' }}>{excellent.length}</div>
                          <div style={{ fontSize: '0.68rem', color: '#065f46', fontWeight: 700 }}>Excellent</div>
                        </div>
                        <div style={{ textAlign: 'center', padding: '0.6rem 1rem', background: '#dbeafe', borderRadius: '8px' }}>
                          <div style={{ fontWeight: 800, fontSize: '1.3rem', color: '#93C5FD' }}>{good.length}</div>
                          <div style={{ fontSize: '0.68rem', color: '#93C5FD', fontWeight: 700 }}>Bon match</div>
                        </div>
                        <div style={{ textAlign: 'center', padding: '0.6rem 1rem', background: '#f3f4f6', borderRadius: '8px' }}>
                          <div style={{ fontWeight: 800, fontSize: '1.3rem', color: '#6b7280' }}>{others.length}</div>
                          <div style={{ fontSize: '0.68rem', color: '#6b7280', fontWeight: 700 }}>Autres</div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* AI Insights */}
                <div style={{ marginBottom: '1.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: aiInsights ? '1rem' : '0' }}>
                    <button
                      onClick={generateAiInsights}
                      disabled={aiLoading || matchRanked.length === 0}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.55rem 1.1rem', borderRadius: '8px', border: 'none', background: aiLoading ? '#e5e7eb' : 'linear-gradient(135deg,#2563eb,#1d4ed8)', color: aiLoading ? '#9ca3af' : 'white', fontSize: '0.85rem', fontWeight: 700, cursor: aiLoading || matchRanked.length === 0 ? 'not-allowed' : 'pointer', transition: 'all 0.15s', opacity: matchRanked.length === 0 ? 0.5 : 1 }}>
                      {aiLoading ? <><Icon name="refresh" size={14}/>Analyse en cours…</> : <><Icon name="robot" size={14}/>Générer analyse Expert RH</>}
                    </button>
                    {aiInsights && !aiLoading && (
                      <button onClick={() => setAiInsights(null)} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', background: 'none', border: 'none', color: '#9ca3af', fontSize: '0.8rem', cursor: 'pointer' }}><Icon name="x" size={13}/>Effacer</button>
                    )}
                  </div>
                  {aiInsights && (
                    <div style={{ background: '#ffffff', borderRadius: '12px', border: '1.5px solid #dbeafe', overflow: 'hidden' }}>
                      <div style={{ padding: '0.85rem 1.1rem', background: 'linear-gradient(135deg,#eff6ff,#dbeafe)', borderBottom: '1px solid #dbeafe', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Icon name="robot" size={18} color="#2563eb"/>
                        <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#93C5FD' }}>Analyse Expert RH — {activeMatchJob?.title}</span>
                      </div>
                      <div style={{ padding: '1rem 1.1rem', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: '1rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.7rem', fontWeight: 700, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.4rem' }}><Icon name="star" size={12}/>Meilleur candidat</div>
                          <div style={{ fontSize: '0.875rem', color: '#0a1f5c', lineHeight: 1.55 }}>{aiInsights.topPick}</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.7rem', fontWeight: 700, color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '0.85rem', marginBottom: '0.4rem' }}><Icon name="document" size={12}/>Synthèse du classement</div>
                          <div style={{ fontSize: '0.82rem', color: '#374151', lineHeight: 1.6 }}>{aiInsights.rationale}</div>
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.7rem', fontWeight: 700, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}><Icon name="alert-triangle" size={12}/>Lacunes identifiées</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', marginBottom: '1rem' }}>
                            {(aiInsights.gaps || []).map((g, i) => (
                              <div key={i} style={{ display: 'flex', gap: '0.4rem', fontSize: '0.8rem', color: '#374151' }}>
                                <span style={{ color: '#991b1b', fontWeight: 700, flexShrink: 0 }}>•</span>{g}
                              </div>
                            ))}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.7rem', fontWeight: 700, color: '#6d28d9', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}><Icon name="message-circle" size={12}/>Questions d'entretien suggérées</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                            {(aiInsights.questions || []).map((q, i) => (
                              <div key={i} style={{ padding: '0.45rem 0.75rem', background: '#ede9fe', borderRadius: '6px', fontSize: '0.78rem', color: '#6d28d9', borderLeft: '2px solid #6d28d9' }}>
                                {i + 1}. {q}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Two-column candidate grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: '1rem' }}>
                  {/* Left: Excellent + Bon */}
                  <div>
                    {excellent.length > 0 && (
                      <>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#059669', display: 'inline-block' }} />
                          Excellent match ≥70% ({excellent.length})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.25rem' }}>
                          {excellent.map(({ cv, match }) => {
                            const av = avatarColor(cv.name || cv.fileName);
                            return (
                              <div key={cv.id}
                                onClick={() => setSelectedCV(cv)}
                                style={{ padding: '0.9rem', background: '#ffffff', borderRadius: '10px', border: '1.5px solid #86efac', cursor: 'pointer', transition: 'box-shadow 0.15s' }}>
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.6rem' }}>
                                  <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.78rem', fontWeight: 800, flexShrink: 0 }}>{initials(cv.name || cv.fileName)}</div>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, fontSize: '0.875rem', color: '#0a1f5c' }}>{cv.name || cv.fileName}</div>
                                    <div style={{ fontSize: '0.72rem', color: '#6b7280' }}>{cv.sector} · {cv.experience}</div>
                                  </div>
                                  <span style={{ padding: '0.2rem 0.65rem', borderRadius: '9999px', fontSize: '0.82rem', fontWeight: 800, background: '#d1fae5', color: '#065f46', flexShrink: 0 }}>{match.total}%</span>
                                </div>
                                <div style={{ marginBottom: '0.5rem' }}>
                                  <ScoreBar label="Compétences" pts={match.skillsPts} max={40} color="#2563eb" />
                                  <ScoreBar label="Expérience" pts={match.experiencePts} max={30} color="#059669" />
                                  <ScoreBar label="Formation" pts={match.educationPts} max={20} color="#38BDF8" />
                                  <ScoreBar label="Langues" pts={match.languagePts} max={10} color="#7c3aed" />
                                </div>
                                {match.matchedSkills.length > 0 && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                                    {match.matchedSkills.map(s => <span key={s} style={{ padding: '0.1rem 0.4rem', borderRadius: '3px', fontSize: '0.65rem', fontWeight: 700, background: '#d1fae5', color: '#065f46' }}>{s}</span>)}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {good.length > 0 && (
                      <>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#93C5FD', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb', display: 'inline-block' }} />
                          Bon match 50–69% ({good.length})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                          {good.map(({ cv, match }) => {
                            const av = avatarColor(cv.name || cv.fileName);
                            return (
                              <div key={cv.id}
                                onClick={() => setSelectedCV(cv)}
                                style={{ padding: '0.9rem', background: '#ffffff', borderRadius: '10px', border: '1.5px solid #93c5fd', cursor: 'pointer' }}>
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.5rem' }}>
                                  <div style={{ width: '34px', height: '34px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.72rem', fontWeight: 800, flexShrink: 0 }}>{initials(cv.name || cv.fileName)}</div>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#0a1f5c' }}>{cv.name || cv.fileName}</div>
                                    <div style={{ fontSize: '0.7rem', color: '#6b7280' }}>{cv.sector} · {cv.experience}</div>
                                  </div>
                                  <span style={{ padding: '0.2rem 0.6rem', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: 800, background: '#dbeafe', color: '#93C5FD', flexShrink: 0 }}>{match.total}%</span>
                                </div>
                                <div>
                                  <ScoreBar label="Compétences" pts={match.skillsPts} max={40} color="#2563eb" />
                                  <ScoreBar label="Expérience" pts={match.experiencePts} max={30} color="#059669" />
                                  <ScoreBar label="Formation" pts={match.educationPts} max={20} color="#38BDF8" />
                                  <ScoreBar label="Langues" pts={match.languagePts} max={10} color="#7c3aed" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Right: Others */}
                  <div>
                    {others.length > 0 && (
                      <>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#d1d5db', display: 'inline-block' }} />
                          Autres &lt;50% ({others.length})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          {others.map(({ cv, match }) => {
                            const av = avatarColor(cv.name || cv.fileName);
                            return (
                              <div key={cv.id}
                                onClick={() => setSelectedCV(cv)}
                                style={{ padding: '0.75rem 0.9rem', background: '#ffffff', borderRadius: '9px', border: '1px solid #e5e7eb', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                <div style={{ width: '30px', height: '30px', borderRadius: '50%', background: av.bg, color: av.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.65rem', fontWeight: 800, flexShrink: 0 }}>{initials(cv.name || cv.fileName)}</div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ fontWeight: 600, fontSize: '0.82rem', color: '#0a1f5c', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cv.name || cv.fileName}</div>
                                  <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>{cv.sector} · {cv.experience}</div>
                                </div>
                                <span style={{ padding: '0.15rem 0.55rem', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: 700, background: '#fee2e2', color: '#991b1b', flexShrink: 0 }}>{match.total}%</span>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                    {others.length === 0 && excellent.length === 0 && good.length === 0 && (
                      <div style={{ textAlign: 'center', padding: '2rem', color: '#9ca3af', fontSize: '0.85rem' }}>Aucun candidat disponible</div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ══════════════════════════ APPLICATIONS ══════════════════════════ */}
        {tab === 'applications' && (
          <div>
            <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0a1f5c', marginBottom: '0.3rem' }}>Suivi des candidatures</h2>
            <p style={{ fontSize: '0.82rem', color: '#6b7280', marginBottom: '1.25rem' }}>
              {applications.length} candidature{applications.length !== 1 ? 's' : ''} reçue{applications.length !== 1 ? 's' : ''} sur vos offres
            </p>

            {applications.length === 0 ? (
              <div style={{ ...CARD_STYLE, textAlign: 'center', padding: '3rem', color: '#9ca3af' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.6rem' }}><Icon name="inbox" size={32} color="#9ca3af"/></div>
                <p style={{ fontWeight: 600, color: '#6b7280' }}>Aucune candidature pour le moment</p>
                <p style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>Les candidats qui postulent à vos offres apparaîtront ici.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${APPLICATION_STAGES.length}, 1fr)`, gap: '0.75rem', alignItems: 'start' }}>
                {APPLICATION_STAGES.map(stage => {
                  const stageApps = applications.filter(a => a.status === stage.key)
                    .sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime());
                  return (
                    <div key={stage.key} style={{ background: '#f9fafb', borderRadius: '10px', border: '1px solid #e5e7eb', minHeight: '120px' }}>
                      <div style={{ padding: '0.65rem 0.85rem', borderBottom: `2px solid ${stage.color}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 800, color: stage.color, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{stage.label}</span>
                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#9ca3af' }}>{stageApps.length}</span>
                      </div>
                      <div style={{ padding: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {stageApps.length === 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#d1d5db', textAlign: 'center', padding: '0.75rem 0' }}>—</div>
                        )}
                        {stageApps.map(app => {
                          const cv = cvs.find(c => c.id === app.candidateId);
                          return (
                            <div key={app.id} style={{ background: '#ffffff', borderRadius: '8px', border: '1px solid #e5e7eb', padding: '0.65rem 0.75rem' }}>
                              <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#0a1f5c', marginBottom: '0.15rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {app.candidateName}
                              </div>
                              <div style={{ fontSize: '0.72rem', color: '#6b7280', marginBottom: '0.15rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {app.jobTitle} · {app.company}
                              </div>
                              <div style={{ fontSize: '0.66rem', color: '#9ca3af', marginBottom: '0.5rem' }}>
                                {new Date(app.appliedAt).toLocaleDateString('fr-MA')}
                              </div>
                              <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                                <select
                                  value={app.status}
                                  onChange={e => updateApplicationStatus(app, e.target.value as Application['status'])}
                                  style={{ flex: 1, padding: '0.3rem 0.4rem', borderRadius: '6px', border: '1px solid #e5e7eb', fontSize: '0.68rem', fontFamily: 'inherit', color: '#374151', background: '#ffffff' }}>
                                  {APPLICATION_STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                                </select>
                                {cv && (
                                  <button onClick={() => setSelectedCV(cv)} title="Voir le CV"
                                    style={{ padding: '0.3rem 0.5rem', borderRadius: '6px', border: '1px solid #93c5fd', background: '#dbeafe', color: '#93C5FD', fontSize: '0.68rem', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>
                                    CV
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        </div>
      </main>
    </div>
  );
}
