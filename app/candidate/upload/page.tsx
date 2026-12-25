'use client';

import { useState, useRef, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import PageHeader from '../../../components/PageHeader';
import Icon, { type IconName } from '../../../components/Icon';
import { useAuth } from '../../../contexts/AuthContext';
import { computeMatch, inferEducationLevel } from '@/lib/matching';
import {
  generateCVHtml, LANG_FLAGS, cleanAIText, pickStyle, parseTemplateId, templateId, cvFileName,
  CV_LAYOUTS, CV_PALETTES, inferDiplomaLevel, DIPLOMA_LEVELS, suggestTopTemplates,
  type WorkEntry, type Education,
} from '@/lib/cvTemplate';
import { scoreCV, scoreBandStyle } from '@/lib/cvScore';
import { cvAgentSystemPrompt } from '@/lib/cvAgent';
import { printHtmlAsPdf } from '@/lib/printHtmlAsPdf';

const SKILL_SUGGESTIONS: Record<string, string[]> = {
  Technology:         ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Python', 'SQL', 'Docker', 'Git', 'REST APIs', 'SAP'],
  'Data Science':     ['Python', 'Machine Learning', 'TensorFlow', 'SQL', 'Pandas', 'Power BI', 'Tableau', 'Statistiques', 'NLP', 'Deep Learning'],
  Finance:            ['Excel avancé', 'Modélisation financière', 'SAP FI/CO', 'IFRS', 'Gestion des risques', 'Power BI', 'SAGE', 'Audit', 'Contrôle de gestion'],
  Marketing:          ['SEO/SEM', 'Google Analytics', 'Community management', 'Adobe Creative Suite', 'CRM Salesforce', 'Copywriting', 'Email marketing'],
  Design:             ['Figma', 'Adobe XD', 'Photoshop', 'Illustrator', 'UI/UX', 'Prototypage', 'After Effects', 'Motion design'],
  Operations:         ['Gestion de projet', 'Lean Manufacturing', 'Supply Chain', 'ERP/SAP', 'Optimisation des processus', 'Excel', 'Power BI'],
  BTP:                ['AutoCAD', 'Revit', 'MS Project', 'Gestion de chantier', 'Béton armé', 'BIM', 'DAO/CAO', 'Normes sécurité', 'Métré'],
  Tourisme:           ['Hospitality management', 'Revenue management', 'Opera PMS', 'Langues étrangères', 'Service client', 'Yield management'],
  'Agro-alimentaire': ['Contrôle qualité', 'HACCP', 'ISO 22000', 'Production alimentaire', 'R&D', 'Traçabilité', 'GMP'],
  Healthcare:         ['Soins aux patients', 'Pharmacologie', 'Gestion hospitalière', 'Recherche clinique', 'Matériovigilance', 'HL7'],
  Other:              ['Communication', 'Leadership', 'Résolution de problèmes', 'Travail en équipe', 'Suite Microsoft Office', 'Gestion du temps'],
};

const LANGUAGES = ['Français', 'Anglais', 'Arabe', 'Espagnol', 'Allemand', 'Néerlandais', 'Italien', 'Portugais'];
const LANGUAGE_LEVELS = ['Débutant', 'Intermédiaire', 'Avancé', 'Courant', 'Langue maternelle'];


type Step = 'cv' | 'design' | 'preview' | 'jobs';

// Shared section header for every card in the CV builder — an icon badge +
// an editorial (Fraunces) title, replacing the plain bold-black "<Icon/>Text"
// pattern every card used before. Defined at module scope (not inside the
// page component) so it isn't recreated — and every input inside these
// cards doesn't lose focus — on each keystroke-driven re-render.
function SecHead({ icon, children, note, mb = '1.25rem' }: { icon: IconName; children: React.ReactNode; note?: React.ReactNode; mb?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: mb }}>
      <div style={{ width: 34, height: 34, borderRadius: '10px', flexShrink: 0, background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={17} color="#2563eb" />
      </div>
      <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', fontWeight: 600, color: '#111827', margin: 0, letterSpacing: '-0.005em' }}>
        {children}
        {note && <span style={{ fontFamily: 'var(--font-sans)', fontSize: '0.72rem', fontWeight: 600, color: '#9ca3af', marginLeft: '0.5rem' }}>{note}</span>}
      </h2>
    </div>
  );
}

function computeMatchScore(cv: { skills: string[]; experience: string; educationLevel?: string; languages?: string[] }, job: any): number {
  return computeMatch(cv, job).total;
}

type AIMsgContent = string | Array<{ type: string; [key: string]: unknown }>;
async function callAI(messages: { role: string; content: AIMsgContent }[], system: string, task = 'fast', maxTokens = 900) {
  const r = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, system, task, max_tokens: maxTokens }),
  });
  const d = await r.json();
  return (d.content?.[0]?.text || '') as string;
}

export default function CandidateUpload() {
  const { user, initialized } = useAuth();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 3-step wizard
  const [step, setStep] = useState<Step>('cv');
  const [cvSource, setCvSource] = useState<'upload' | 'template'>('upload');

  // Upload AI processing state
  const [processing, setProcessing] = useState(false);
  const [processStep, setProcessStep] = useState<'idle' | 'reading' | 'enhancing' | 'done' | 'error'>('idle');

  // CV form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [summary, setSummary] = useState('');
  const [experience, setExperience] = useState('Mid-Level');
  const [sector, setSector] = useState('Technology');
  const [skills, setSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [languages, setLanguages] = useState<string[]>([]);
  // Proficiency level per language, keyed by the exact string in `languages`.
  // Additive only — matching (lib/matching.ts) still reads plain `languages: string[]`.
  const [languageLevels, setLanguageLevels] = useState<Record<string, string>>({});
  const toggleLanguage = (l: string) => {
    setLanguages(prev => {
      const active = prev.includes(l);
      if (active) setLanguageLevels(lv => { const next = { ...lv }; delete next[l]; return next; });
      return active ? prev.filter(x => x !== l) : [...prev, l];
    });
  };
  const setLangLevel = (l: string, level: string) => setLanguageLevels(prev => ({ ...prev, [l]: level }));
  const [work, setWork] = useState<WorkEntry[]>([{ company: '', title: '', city: '', startDate: '', endDate: '', description: '' }]);
  const [education, setEducation] = useState<Education[]>([{ degree: '', institution: '', year: '' }]);
  const [targetRoles, setTargetRoles] = useState<string[]>([]);
  const [certifications, setCertifications] = useState<string[]>([]);
  const [interests, setInterests] = useState<string[]>([]);
  const [showAllTips, setShowAllTips] = useState(false);

  // Target job title / professional headline, shown under the name on the CV.
  const [title, setTitle] = useState('');

  // Moroccan-market optional personal fields (spec §3) — each has its own
  // visibility toggle; hidden by default (empty string = not shown on the CV).
  const [birthDate, setBirthDate] = useState('');
  const [maritalStatus, setMaritalStatus] = useState('');
  const [nationality, setNationality] = useState('');
  const [drivingLicense, setDrivingLicense] = useState('');
  const [availability, setAvailability] = useState('');
  const [mobility, setMobility] = useState('');

  // CV content language — independent of the (French-only) app UI.
  const [cvLang, setCvLang] = useState<'fr' | 'ar' | 'en'>('fr');

  // AI template helpers
  const [enhancing, setEnhancing] = useState(false);
  const [suggestingSkills, setSuggestingSkills] = useState(false);
  const [workImproving, setWorkImproving] = useState<Set<number>>(new Set());
  const [generatingCV, setGeneratingCV] = useState(false);

  // Job matching
  const [coordJobs, setCoordJobs] = useState<any[]>([]);
  const [adaptingJob, setAdaptingJob] = useState<string | null>(null);
  const [adaptedCV, setAdaptedCV] = useState<{ jobId: string; summary: string; skills: string[] } | null>(null);
  const [precomputedAdaptations, setPrecomputedAdaptations] = useState<Record<string, { summary: string; skills: string[] }>>({});
  const precomputeStarted = useRef<Set<string>>(new Set());

  // Applications — jobs this candidate has applied to, keyed by jobId
  const [applications, setApplications] = useState<Record<string, { status: string; appliedAt: string }>>({});
  const [applyingJob, setApplyingJob] = useState<string | null>(null);

  // Set once the auth check below has confirmed this is a logged-in
  // candidate — keeps the CV builder from flashing before a redirect to
  // /login fires for anyone else.
  const [profileChecked, setProfileChecked] = useState(false);

  // Photo + links from info profile — photo is optional there, so it can
  // also be added or changed directly here in the CV builder.
  const [photo, setPhoto] = useState('');
  const [linkedin, setLinkedin] = useState('');
  const [portfolio, setPortfolio] = useState('');
  const [github, setGithub] = useState('');
  // The CIN is the candidate's own login identifier — printing a national ID
  // number on a CV is bad practice and stays hidden unless explicitly turned
  // on, matching the "institution" (civil-service) template's expectations.
  const [showIdNumber, setShowIdNumber] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  // CV-relevant details the HR Expert chat (AIAssistant) picks up on while
  // the candidate is talking to it — e.g. they mention their GitHub or a
  // certification in passing. Surfaced here as one-tap suggestions rather
  // than applied silently, since the chat can't see or edit this page's
  // form state directly.
  const [pendingSuggestions, setPendingSuggestions] = useState<{ id: number; field: string; value: string }[]>([]);
  useEffect(() => {
    let nextId = 0;
    const onSuggestion = (e: Event) => {
      const { field, value } = (e as CustomEvent<{ field: string; value: string }>).detail || {};
      if (!field || !value) return;
      setPendingSuggestions(prev => prev.some(s => s.field === field && s.value === value) ? prev : [...prev, { id: nextId++, field, value }]);
    };
    window.addEventListener('tm:cv-suggestion', onSuggestion);
    return () => window.removeEventListener('tm:cv-suggestion', onSuggestion);
  }, []);
  function applySuggestion(s: { id: number; field: string; value: string }) {
    if (s.field === 'github') setGithub(s.value);
    else if (s.field === 'portfolio') setPortfolio(s.value);
    else if (s.field === 'linkedin') setLinkedin(s.value);
    else if (s.field === 'skill') setSkills(prev => prev.includes(s.value) ? prev : [...prev, s.value]);
    else if (s.field === 'certification') setCertifications(prev => prev.includes(s.value) ? prev : [...prev, s.value]);
    setPendingSuggestions(prev => prev.filter(x => x.id !== s.id));
  }
  const SUGGESTION_LABEL: Record<string, string> = { github: 'GitHub', portfolio: 'Portfolio', linkedin: 'LinkedIn', skill: 'Compétence', certification: 'Certification' };

  // CV design — 100 templates (10 layouts x 10 palettes, see CV_LAYOUTS /
  // CV_PALETTES). Null means "use the auto-assigned pick" (deterministic from
  // the candidate's ID, so it stays stable until they explicitly pick one).
  const [layoutOverride, setLayoutOverride] = useState<string | null>(null);
  const [paletteOverride, setPaletteOverride] = useState<string | null>(null);
  const [gallerySector, setGallerySector] = useState('all');

  function handlePhotoUpload(file: File) {
    setPhotoErr('');
    if (file.size > 2 * 1024 * 1024) { setPhotoErr('Photo trop lourde — max 2 Mo.'); return; }
    if (!file.type.startsWith('image/')) { setPhotoErr('Fichier non supporté — JPG, PNG, WebP.'); return; }
    const reader = new FileReader();
    reader.onload = e => {
      const dataUrl = e.target?.result as string;
      setPhoto(dataUrl);
      // Keep the info profile in sync so the photo persists across the app
      // (dashboard, future CV edits), not just this one render.
      if (user) {
        try {
          const key = `tm_info_${user.idNumber}`;
          const stored = localStorage.getItem(key);
          const info = stored ? JSON.parse(stored) : {};
          localStorage.setItem(key, JSON.stringify({ ...info, photo: dataUrl }));
        } catch {}
      }
    };
    reader.readAsDataURL(file);
  }

  useEffect(() => {
    if (!initialized) return;
    if (!user || user.role !== 'candidate') { router.push('/login'); return; }
    // No mandatory profile step before this page — candidates land here
    // directly from login. Whatever info/CV data exists locally (from a
    // previous visit, or from the optional /candidate/info page) is loaded
    // below on a best-effort basis; missing fields just start blank.
    setProfileChecked(true);
    setName(user.name);
    setEmail(user.email);
    // Load info profile (photo, linkedin, portfolio, phone, address, sector, languages)
    try {
      const stored = localStorage.getItem(`tm_info_${user.idNumber}`);
      if (stored) {
        const info = JSON.parse(stored);
        if (info.photo) setPhoto(info.photo);
        if (info.linkedin) setLinkedin(info.linkedin);
        if (info.portfolio) setPortfolio(info.portfolio);
        if (info.github) setGithub(info.github);
        if (info.phone) setPhone(info.phone);
        if (info.email) setEmail(info.email);
        if (info.city) setAddress(info.city);
        if (info.firstName || info.lastName) setName(`${info.firstName || ''} ${info.lastName || ''}`.trim() || user.name);
        if (info.sector) setSector(info.sector.split('/')[0].trim());
        if (info.languages?.length) setLanguages(info.languages);
        if (info.languageLevels) setLanguageLevels(info.languageLevels);
        if (info.diploma || info.institution || info.graduationYear) {
          setEducation(p => [{
            degree: info.diploma || p[0]?.degree || '',
            institution: info.institution || p[0]?.institution || '',
            year: info.graduationYear || p[0]?.year || '',
            level: info.diploma ? inferDiplomaLevel(info.diploma) : p[0]?.level,
          }, ...p.slice(1)]);
        }
      }
    } catch {}
    // Load previously saved CV data (skills, work, summary, education, certifications, targetRoles)
    try {
      const cvStored = localStorage.getItem(`tm_cv_${user.idNumber}`);
      if (cvStored) {
        const cv = JSON.parse(cvStored);
        if (cv.summary) setSummary(cv.summary);
        if (cv.skills?.length) setSkills(cv.skills);
        if (cv.work?.length) setWork(cv.work);
        if (Array.isArray(cv.education) && cv.education.length) setEducation(cv.education);
        else if (cv.education?.degree || cv.education?.institution) setEducation([cv.education]);
        if (cv.interests?.length) setInterests(cv.interests);
        if (cv.title) setTitle(cv.title);
        if (cv.birthDate) setBirthDate(cv.birthDate);
        if (cv.maritalStatus) setMaritalStatus(cv.maritalStatus);
        if (cv.nationality) setNationality(cv.nationality);
        if (cv.drivingLicense) setDrivingLicense(cv.drivingLicense);
        if (cv.availability) setAvailability(cv.availability);
        if (cv.mobility) setMobility(cv.mobility);
        if (cv.showIdNumber) setShowIdNumber(!!cv.showIdNumber);
        if (cv.cvLang) setCvLang(cv.cvLang);
        if (cv.targetRoles?.length) setTargetRoles(cv.targetRoles);
        if (cv.certifications?.length) setCertifications(cv.certifications);
        if (cv.experience) setExperience(cv.experience);
        if (cv.cvLayout) setLayoutOverride(cv.cvLayout);
        if (cv.cvPalette) setPaletteOverride(cv.cvPalette);
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, user, router]);

  // Persist CV-specific fields to localStorage so they survive navigation
  useEffect(() => {
    if (!user) return;
    try {
      localStorage.setItem(`tm_cv_${user.idNumber}`, JSON.stringify({
        summary, skills, work, education, targetRoles, certifications, interests, experience, title,
        birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, showIdNumber, cvLang,
        cvLayout: layoutOverride, cvPalette: paletteOverride,
      }));
      // Links (linkedin/portfolio/github) live on the shared info profile so
      // they stay in sync with /candidate/info and survive across CV edits.
      const infoKey = `tm_info_${user.idNumber}`;
      const storedInfo = localStorage.getItem(infoKey);
      const info = storedInfo ? JSON.parse(storedInfo) : {};
      localStorage.setItem(infoKey, JSON.stringify({ ...info, linkedin, portfolio, github }));
    } catch {}
  }, [user, summary, skills, work, education, targetRoles, certifications, interests, experience, title,
      birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, showIdNumber, cvLang,
      layoutOverride, paletteOverride, linkedin, portfolio, github]);

  // Load jobs + this candidate's applications from Redis
  useEffect(() => {
    fetch('/api/sheets')
      .then(r => r.json())
      .then(data => {
        if (data.jobs?.length) setCoordJobs(data.jobs);
        if (data.applications?.length && user) {
          const mine: Record<string, { status: string; appliedAt: string }> = {};
          data.applications
            .filter((a: any) => a.candidateId === user.idNumber)
            .forEach((a: any) => { mine[a.jobId] = { status: a.status, appliedAt: a.appliedAt }; });
          setApplications(mine);
        }
      })
      .catch(() => {
        try {
          const stored = localStorage.getItem('coordinator_jobs');
          if (stored) setCoordJobs(JSON.parse(stored));
        } catch {}
      });
  }, [user]);

  function applyToJob(job: any) {
    if (!user || applications[job.id] || applyingJob) return;
    setApplyingJob(job.id);
    const application = {
      id: `${user.idNumber}_${job.id}`,
      candidateId: user.idNumber,
      candidateName: name || user.name,
      jobId: job.id,
      jobTitle: job.title,
      company: job.company,
      status: 'Applied',
      appliedAt: new Date().toISOString(),
    };
    fetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'save_application', application }),
    })
      .then(() => setApplications(p => ({ ...p, [job.id]: { status: 'Applied', appliedAt: application.appliedAt } })))
      .finally(() => setApplyingJob(null));
  }

  // Pre-compute adaptations when entering job step
  const skillsKey = skills.join(',');
  useEffect(() => {
    if (step !== 'jobs' || coordJobs.length === 0 || skills.length < 2) return;
    const openJobs = coordJobs.filter(j => j.status === 'Open').slice(0, 6);
    openJobs.forEach(job => {
      if (precomputeStarted.current.has(job.id)) return;
      precomputeStarted.current.add(job.id);
      const ctx = `${name} | ${sector} | ${experience}\nCompétences: ${skills.slice(0, 12).join(', ')}\nProfil: ${summary.slice(0, 200)}`;
      fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: `Poste: ${job.title} (${job.sector}, ${job.experience})\nRequis: ${(job.skills || []).join(', ')}\nProfil: ${ctx}` }],
          system: cvAgentSystemPrompt({
            mode: 'tailor',
            cvLang,
            outputContract: 'Génère UNIQUEMENT ce JSON valide (sans markdown): {"summary":"accroche 2-3 phrases avec compétences alignées et verbes d\'action","skills":["8 compétences priorisées pour ce poste"]}',
          }),
          task: 'fast', max_tokens: 350,
        }),
      })
        .then(r => r.json())
        .then(d => {
          const m = (d.content?.[0]?.text || '').match(/\{[\s\S]*\}/);
          if (m) {
            const p = JSON.parse(m[0]);
            if (p.summary) setPrecomputedAdaptations(prev => ({ ...prev, [job.id]: { summary: p.summary, skills: Array.isArray(p.skills) ? p.skills : [] } }));
          }
        })
        .catch(() => {});
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, coordJobs, name, skillsKey]);

  // Template id (layout + palette) is deterministically derived from the
  // candidate's ID by default, and can be overridden piece-by-piece (layout
  // and/or palette independently) via the template gallery below.
  const autoStyle = useMemo(() => parseTemplateId(pickStyle(user?.idNumber || email || name).templateId), [user, email, name]);
  const effectiveTemplateId = useMemo(
    () => templateId(layoutOverride || autoStyle.layout.id, paletteOverride || autoStyle.palette.id),
    [layoutOverride, paletteOverride, autoStyle]
  );
  const effectiveStyle = useMemo(() => ({ templateId: effectiveTemplateId }), [effectiveTemplateId]);

  const cvHtml = useMemo(() => {
    if (!user) return '';
    return generateCVHtml(
      {
        name, email, phone, address, idNumber: user.idNumber ?? '', showIdNumber, title, summary, skills, languages, languageLevels,
        experience, sector, work, education, targetRoles, certifications, interests, photo, linkedin, portfolio, github,
        birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, cvLang,
        isJunior: experience === 'Entry-Level',
      },
      effectiveStyle
    );
  }, [user, name, email, phone, address, title, summary, skills, languages, languageLevels, experience, sector, work,
      education, targetRoles, certifications, interests, photo, linkedin, portfolio, github, showIdNumber, birthDate, maritalStatus,
      nationality, drivingLicense, availability, mobility, cvLang, effectiveStyle]);

  // Free, deterministic CV health check — no AI call needed, so it's instant
  // and always available even if the AI provider cascade is degraded.
  const cvScoreResult = useMemo(
    () => scoreCV({ name, email, phone, address, summary, skills, languages, work, education, targetRoles, certifications, linkedin, portfolio }),
    [name, email, phone, address, summary, skills, languages, work, education, targetRoles, certifications, linkedin, portfolio]
  );

  // The 5 best-matching designs for this candidate's sector — computed once
  // real CV content exists, so the mini-previews on the design-picker step
  // show their actual CV, not a placeholder.
  const designSuggestions = useMemo(
    () => suggestTopTemplates(sector, user?.idNumber || email || name || 'talentmap'),
    [sector, user, email, name]
  );

  if (!user || user.role !== 'candidate' || !profileChecked) return null;

  // ── PDF download — opens browser print dialog directly (no popup) ──────────
  function downloadPDF() {
    if (!cvHtml) return;
    printHtmlAsPdf(cvHtml);
  }

  // ── Extract readable text from any non-image file via the server ──────────
  // /api/extract-text uses pdf-parse for PDFs and mammoth for DOCX (real,
  // structured extraction), falling back to a plain UTF-8 decode for every
  // other format (.doc, .rtf, .txt, .odt, ...) — this is what lets the
  // upload accept "any format" honestly rather than only pretending to.
  async function extractFileText(file: File): Promise<string> {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const fileBase64 = btoa(binary);
      const r = await fetch('/api/extract-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileBase64 }),
      });
      const d = await r.json();
      return (d.text || '') as string;
    } catch {
      return '';
    }
  }

  // ── AI analysis of uploaded file ─────────────────────────────────────────
  async function analyzeUpload(file: File) {
    setProcessing(true);
    setProcessStep('reading');

    // Build AI message based on file type
    const isImage = file.type.startsWith('image/');
    let msgContent: AIMsgContent;

    try {
      if (isImage) {
        const dataUrl: string = await new Promise((res, rej) => {
          const reader = new FileReader();
          reader.onload = e => res(e.target?.result as string);
          reader.onerror = rej;
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.split(',')[1];
        const mediaType = (file.type || 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp';
        msgContent = [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
          { type: 'text', text: `Analyse ce CV (image). Extrait toutes les informations visibles: nom, email, téléphone, adresse, expériences professionnelles (entreprise, poste, dates, description), formation, compétences, langues. Retourne UNIQUEMENT ce JSON valide (sans markdown):\n{"name":"","email":"","phone":"","address":"","sector":"secteur principal","experience":"entry-level|junior|mid-level|senior|lead","skills":["competence1","competence2","competence3","competence4","competence5"],"summary":"résumé professionnel 2 phrases","work":[{"company":"","title":"","startDate":"","endDate":"","description":""}],"education":{"degree":"","institution":"","year":""},"languages":[]}` },
        ];
      } else {
        // Any non-image format (PDF, Word, text, or anything else) — the
        // server does real extraction where it can (PDF/DOCX) and a plain
        // text decode otherwise.
        const fileText = await extractFileText(file);
        if (fileText.trim().length > 100) {
          // Use plain text — compatible with every provider in the cascade
          msgContent = `Analyse ce CV (contenu extrait):\n\nFichier: ${file.name}\n\n${fileText.slice(0, 6000)}`;
        } else {
          // Safe fallback — plain text readable by ALL providers in the cascade.
          // Never send Anthropic binary format here: non-Anthropic providers strip it
          // and the AI receives no content, causing JSON parse failure → error screen.
          msgContent = `Fichier CV reçu: "${file.name}" (contenu chiffré ou non lisible automatiquement).\n\nGénère un profil vide structuré pour que l'utilisateur puisse le compléter manuellement.\nRetourne UNIQUEMENT ce JSON valide (sans markdown):\n{"name":"","email":"","phone":"","address":"","sector":"","experience":"Mid-Level","skills":[],"summary":"Profil à compléter","work":[],"education":{"degree":"","institution":"","year":""},"languages":[],"targetRoles":[],"certifications":[]}`;
        }
      }
    } catch {
      msgContent = `Fichier: ${file.name}`;
    }

    // AI call with 3 retries — any transient API failure gets retried before giving up.
    setProcessStep('enhancing');
    let extracted: any = null;
    let enhanced: any = null;
    const SYS = cvAgentSystemPrompt({
      mode: 'extract',
      cvLang,
      outputContract: `Analyse ce CV et retourne UN SEUL objet JSON valide sans markdown, sans backticks, sans texte autour — UNIQUEMENT le JSON:\n{"name":"Prénom NOM exact","email":"email@example.com","phone":"+212XXXXXXXXX ou vide","address":"Ville, Maroc","sector":"secteur porteur marocain précis parmi: BTP, Technology, Finance, Marketing, Design, Operations, Data Science, Agro-alimentaire, Tourisme, Healthcare","experience":"Entry-Level|Junior|Mid-Level|Senior|Lead","skills":["15 compétences techniques ET comportementales prioritaires pour ce profil sur le marché marocain — mélange hard skills (outils, logiciels, certifications) et soft skills (leadership, gestion projet, communication clients)"],"summary":"Accroche professionnelle PERCUTANTE de 3-4 phrases. Commence par une phrase d'impact (ex: Ingénieur financier avec 7 ans d'expérience...). Utilise des verbes d'action forts: développé, piloté, optimisé, géré, coordonné, animé, réalisé, déployé, supervisé. Inclure secteur, niveau, valeur ajoutée concrète pour l'employeur marocain.","work":[{"company":"nom entreprise","title":"poste exact","startDate":"MM/AAAA","endDate":"MM/AAAA ou Présent","description":"2-3 bullet points séparés par \\n, chaque bullet commence par un verbe d'action fort et inclut des résultats chiffrés si disponibles (ex: Piloté une équipe de 8 personnes pour déployer ERP SAP sur 3 sites, réduisant les délais de traitement de 40%)"}],"education":{"degree":"diplôme exact","institution":"école ou université","year":"AAAA"},"languages":["Français","Arabe","Anglais","etc — seulement les langues présentes dans le CV"],"targetRoles":["3-4 postes cibles réalistes et précis au Maroc correspondant exactement au profil"],"certifications":["3-4 certifications concrètes et obtainables au Maroc pour renforcer l'employabilité — citer des certifications reconnues: PMP, AWS, CCNA, CFA, ACCA, Six Sigma, etc."]}`,
    });

    for (let attempt = 0; attempt < 3 && !extracted; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1000 * attempt));
      try {
        const text = await callAI([{ role: 'user', content: msgContent }], SYS, 'json', 950);
        const m = text.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          extracted = parsed;
          enhanced = { summary: parsed.summary, skills: parsed.skills, sector: parsed.sector, experience: parsed.experience, targetRoles: parsed.targetRoles, certifications: parsed.certifications };
        }
      } catch { /* retry */ }
    }

    // If all 3 AI attempts fail, build a minimal profile from extracted PDF text
    // so the user lands on a pre-filled form rather than a dead error screen.
    if (!extracted) {
      const nameGuess = file.name.replace(/\.(pdf|PDF)$/, '').replace(/[_-]/g, ' ').slice(0, 60);
      extracted = { name: nameGuess, email: '', phone: '', address: '', sector: 'Technology', experience: 'Mid-Level', skills: [], summary: '', work: [], education: { degree: '', institution: '', year: '' }, languages: [], targetRoles: [], certifications: [] };
    }

    // Apply extracted + enhanced data to form
    const finalSkills      = enhanced?.skills?.length   ? enhanced.skills   : (extracted.skills || []);
    const finalSummary     = enhanced?.summary           ? cleanAIText(enhanced.summary) : (extracted.summary || '');
    const finalExperience  = enhanced?.experience        ? capitalize(enhanced.experience) : capitalize(extracted.experience || 'Mid-Level');
    const finalSector      = enhanced?.sector            ? mapSector(enhanced.sector)      : mapSector(extracted.sector || 'Technology');
    const finalRoles       = enhanced?.targetRoles       || [];
    const finalCerts       = enhanced?.certifications    || [];

    if (extracted.name)       setName(extracted.name);
    if (extracted.email)      setEmail(extracted.email);
    if (extracted.phone)      setPhone(extracted.phone);
    if (extracted.address)    setAddress(extracted.address);
    if (extracted.work?.length)     setWork(extracted.work.filter((w: any) => w.company || w.title));
    if (extracted.education?.degree) setEducation([extracted.education]);
    if (extracted.languages?.length) setLanguages(extracted.languages.filter((l: string) => LANGUAGES.includes(l)));
    setSummary(finalSummary);
    setSkills(finalSkills);
    setExperience(finalExperience);
    setSector(finalSector);
    if (finalRoles.length)  setTargetRoles(finalRoles);
    if (finalCerts.length)  setCertifications(finalCerts);

    setProcessStep('done');
    setProcessing(false);
    // Sync candidate CV to Redis so coordinators can match against it
    fetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'save_cv',
        cv: {
          id: user!.idNumber,
          status: 'done',
          name: extracted.name || name,
          email: extracted.email || email,
          phone: extracted.phone || phone,
          sector: finalSector,
          experience: finalExperience,
          skills: finalSkills,
          summary: finalSummary,
          targetRoles: finalRoles,
          certifications: finalCerts.length ? finalCerts : certifications,
          work: extracted.work?.length ? extracted.work.filter((w: any) => w.company || w.title) : work,
          education: extracted.education?.degree ? [extracted.education] : education,
          educationLevel: inferEducationLevel(extracted.education?.degree || education[0]?.degree),
          languages: extracted.languages?.length
            ? extracted.languages.filter((l: string) => LANGUAGES.includes(l))
            : languages,
          address, photo, linkedin, portfolio, github, showIdNumber,
          birthDate, maritalStatus, nationality, drivingLicense, availability, mobility,
          cvStyle: effectiveStyle,
          uploadedAt: new Date().toISOString(),
          fileName: file.name,
          fileSize: `${Math.round(file.size / 1024)} KB`,
        },
      }),
    }).catch(() => {});
    // Auto-advance to the 5-design picker, not straight to preview — the
    // candidate chooses their look before seeing the full CV.
    setTimeout(() => setStep('design'), 800);
  }

  function capitalize(s: string) {
    return s.split('-').map(w => w[0]?.toUpperCase() + w.slice(1)).join('-');
  }

  function mapSector(raw: string): string {
    const lower = raw.toLowerCase();
    if (lower.includes('btp') || lower.includes('construction') || lower.includes('génie civil')) return 'BTP';
    if (lower.includes('tour') || lower.includes('hôtel') || lower.includes('hospitali')) return 'Tourisme';
    if (lower.includes('agro') || lower.includes('alimentaire') || lower.includes('agriculture')) return 'Agro-alimentaire';
    if (lower.includes('tech') || lower.includes('inform') || lower.includes('numérique') || lower.includes('tic')) return 'Technology';
    if (lower.includes('data') || lower.includes('analyst') || lower.includes('bi')) return 'Data Science';
    if (lower.includes('finance') || lower.includes('banque') || lower.includes('compta') || lower.includes('audit')) return 'Finance';
    if (lower.includes('market') || lower.includes('commercial') || lower.includes('vente')) return 'Marketing';
    if (lower.includes('design') || lower.includes('graphi') || lower.includes('créatif')) return 'Design';
    if (lower.includes('opérat') || lower.includes('logistique') || lower.includes('supply')) return 'Operations';
    if (lower.includes('santé') || lower.includes('médic') || lower.includes('pharmac')) return 'Healthcare';
    return Object.keys(SKILL_SUGGESTIONS).find(k => lower.includes(k.toLowerCase())) || 'Technology';
  }

  async function enhanceSummary() {
    if (enhancing) return;
    setEnhancing(true);
    try {
      const ctx = [
        name && `Nom: ${name}`, experience && `Niveau: ${experience}`, sector && `Secteur: ${sector}`,
        skills.length && `Compétences: ${skills.join(', ')}`,
        work.some(w => w.company) && `Expériences: ${work.filter(w => w.company).map(w => `${w.title} chez ${w.company}`).join('; ')}`,
        education[0]?.degree && `Formation: ${education[0].degree} - ${education[0].institution}`,
        languages.length && `Langues: ${languages.join(', ')}`,
        summary && `Brouillon: "${summary}"`,
      ].filter(Boolean).join('\n');
      const text = await callAI(
        [{ role: 'user', content: `Rédige un profil professionnel pour ce candidat:\n${ctx}` }],
        cvAgentSystemPrompt({
          mode: 'rewrite-summary',
          cvLang,
          outputContract: `Rédige une accroche professionnelle percutante de 3-4 phrases pour un professionnel ${experience} dans le secteur ${sector}. Retourne UNIQUEMENT le texte du profil, sans titre ni guillemets.`,
        }),
        'fast'
      );
      if (text) setSummary(cleanAIText(text));
    } catch {}
    setEnhancing(false);
  }

  async function suggestSkillsAI() {
    if (suggestingSkills) return;
    setSuggestingSkills(true);
    try {
      const text = await callAI(
        [{ role: 'user', content: `Suggère 10 compétences clés pour un professionnel ${experience} dans le secteur ${sector} au Maroc. Retourne UNIQUEMENT un tableau JSON comme ["Compétence1","Compétence2",...].` }],
        cvAgentSystemPrompt({
          mode: 'suggest-skills',
          cvLang,
          outputContract: 'Retourne UNIQUEMENT un tableau JSON de chaînes, sans markdown ni texte autour.',
        }),
        'fast'
      );
      const m = text.match(/\[[\s\S]*?\]/);
      if (m) {
        const suggested: string[] = JSON.parse(m[0]);
        setSkills(prev => [...prev, ...suggested.filter(s => !prev.includes(s))].slice(0, 16));
      }
    } catch {}
    setSuggestingSkills(false);
  }

  async function improveWorkDescription(index: number) {
    if (workImproving.has(index)) return;
    const w = work[index];
    if (!w.company && !w.title && !w.description) return;
    setWorkImproving(prev => new Set([...prev, index]));
    try {
      const raw = w.description?.trim() || `a travaillé comme ${w.title || 'employé'} chez ${w.company || 'une entreprise'}`;
      const text = await callAI(
        [{ role: 'user', content: `Poste: ${w.title || '?'} chez ${w.company || '?'} (secteur: ${sector})\nDescription brute: "${raw}"\nRéécris en 2-3 bullet points professionnels avec verbes d'action forts et résultats mesurables.` }],
        cvAgentSystemPrompt({
          mode: 'rewrite-bullets',
          cvLang,
          outputContract: 'Réécris en 2-3 points courts commençant par un tiret (-). Ajoute des chiffres uniquement si déjà fournis. Retourne UNIQUEMENT les bullet points, sans titre ni introduction.',
        }),
        'fast',
        280
      );
      if (text.trim()) setWork(p => p.map((x, xi) => xi === index ? { ...x, description: cleanAIText(text) } : x));
    } catch {}
    setWorkImproving(prev => { const n = new Set(prev); n.delete(index); return n; });
  }

  async function preGenerateAndPreview() {
    const hasGoodSummary = summary.trim().length > 60;
    const hasRoles = targetRoles.length > 0;
    if (hasGoodSummary && hasRoles) {
      fetch('/api/sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'save_cv', cv: { id: user!.idNumber, status: 'done', name, email, phone, address, sector, experience, skills, summary, targetRoles, certifications, work, education, educationLevel: inferEducationLevel(education[0]?.degree), languages, languageLevels, photo, linkedin, portfolio, github, showIdNumber, birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, cvStyle: effectiveStyle, uploadedAt: new Date().toISOString(), fileName: 'Template CV', fileSize: 'N/A' } }),
      }).catch(() => {});
      setStep('design');
      return;
    }

    setGeneratingCV(true);
    const ctx = [
      name && `Nom: ${name}`,
      `Niveau: ${experience}`, `Secteur: ${sector}`,
      skills.length && `Compétences: ${skills.slice(0, 12).join(', ')}`,
      work.some(w => w.company) && `Expériences: ${work.filter(w => w.company).map(w => `${w.title || 'Poste'} chez ${w.company}`).join('; ')}`,
      education[0]?.degree && `Formation: ${education[0].degree}${education[0].institution ? ' – ' + education[0].institution : ''}`,
      languages.length && `Langues: ${languages.join(', ')}`,
      !hasGoodSummary && summary.trim() && `Brouillon résumé: "${summary.slice(0, 180)}"`,
    ].filter(Boolean).join('\n');
    let resolvedSummary = summary;
    let resolvedRoles = targetRoles;
    try {
      const text = await callAI(
        [{ role: 'user', content: ctx }],
        cvAgentSystemPrompt({
          mode: 'extract',
          cvLang,
          outputContract: `Génère UNIQUEMENT ce JSON valide (sans markdown):\n{"summary":${!hasGoodSummary ? '"accroche 3-4 phrases percutantes avec verbes d\'action pour recruteur marocain"' : 'null'},"targetRoles":${!hasRoles ? '["poste1","poste2","poste3"]' : 'null'},"certifications":${certifications.length === 0 ? '["certification1","certification2"]' : 'null'}}`,
        }),
        'fast',
        450
      );
      const m = text.match(/\{[\s\S]*\}/);
      if (m) {
        const p = JSON.parse(m[0]);
        if (p.summary && !hasGoodSummary) { const cleaned = cleanAIText(p.summary); setSummary(cleaned); resolvedSummary = cleaned; }
        if (p.targetRoles?.length && !hasRoles) { setTargetRoles(p.targetRoles.slice(0, 3)); resolvedRoles = p.targetRoles.slice(0, 3); }
        if (p.certifications?.length && certifications.length === 0) setCertifications(p.certifications.slice(0, 3));
      }
    } catch {}
    // Sync to Redis for coordinator matching
    fetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'save_cv', cv: { id: user!.idNumber, status: 'done', name, email, phone, address, sector, experience, skills, summary: resolvedSummary, targetRoles: resolvedRoles, certifications, work, education, educationLevel: inferEducationLevel(education[0]?.degree), languages, languageLevels, photo, linkedin, portfolio, github, showIdNumber, birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, cvStyle: effectiveStyle, uploadedAt: new Date().toISOString(), fileName: 'Template CV', fileSize: 'N/A' } }),
    }).catch(() => {});
    setGeneratingCV(false);
    setStep('design');
  }

  function instantAdapt(job: any): { summary: string; skills: string[] } {
    const jobSkills: string[] = Array.isArray(job.skills) ? job.skills : [];
    const matching = skills.filter(s => jobSkills.some(js => js.toLowerCase().includes(s.toLowerCase()) || s.toLowerCase().includes(js.toLowerCase())));
    const extra = jobSkills.filter(js => !skills.some(s => s.toLowerCase().includes(js.toLowerCase()) || js.toLowerCase().includes(s.toLowerCase())));
    const adaptedSkills = [...matching, ...skills.filter(s => !matching.includes(s)), ...extra.slice(0, 3)].slice(0, 8);
    const top3 = adaptedSkills.slice(0, 3).join(', ');
    const base = summary.trim() || `Professionnel en ${sector} avec un niveau ${experience}`;
    return {
      summary: `Pour le poste de ${job.title} chez ${job.company}, je mets en avant mon expertise en ${top3}. ${base}`,
      skills: adaptedSkills,
    };
  }

  async function adaptCVForJob(job: any) {
    if (adaptingJob) return;
    if (precomputedAdaptations[job.id]) { setAdaptedCV({ jobId: job.id, ...precomputedAdaptations[job.id] }); return; }
    setAdaptingJob(job.id); setAdaptedCV(null);
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 8000);
    try {
      const ctx = `${name || 'Professionnel'} | ${sector} | ${experience}\nCompétences: ${skills.slice(0, 12).join(', ')}\nProfil: ${summary.slice(0, 200)}`;
      const r = await fetch('/api/ai', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: `Poste: ${job.title} chez ${job.company} (${job.sector}, ${job.experience})\nRequis: ${(job.skills || []).join(', ')}\nProfil: ${ctx}` }],
          system: cvAgentSystemPrompt({
            mode: 'tailor',
            cvLang,
            outputContract: 'Génère UNIQUEMENT ce JSON valide (sans markdown): {"summary":"accroche 2-3 phrases avec compétences alignées et verbes d\'action","skills":["8 compétences priorisées pour ce poste"]}',
          }),
          task: 'fast', max_tokens: 350,
        }),
        signal: controller.signal,
      });
      clearTimeout(tid);
      const d = await r.json();
      const m = (d.content?.[0]?.text || '').match(/\{[\s\S]*\}/);
      if (m) {
        const p = JSON.parse(m[0]);
        const result = { summary: p.summary || '', skills: Array.isArray(p.skills) ? p.skills : [] };
        setPrecomputedAdaptations(prev => ({ ...prev, [job.id]: result }));
        setAdaptedCV({ jobId: job.id, ...result });
      } else setAdaptedCV({ jobId: job.id, ...instantAdapt(job) });
    } catch {
      clearTimeout(tid);
      setAdaptedCV({ jobId: job.id, ...instantAdapt(job) });
    }
    setAdaptingJob(null);
  }

  function addSkill(sk: string) {
    const s = sk.trim();
    if (s && !skills.includes(s)) setSkills(prev => [...prev, s]);
    setSkillInput('');
  }

  const inp: React.CSSProperties = { width: '100%', padding: '0.6rem 0.9rem', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '0.9rem', color: '#111827', background: 'white', fontFamily: 'inherit' };
  const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#374151', marginBottom: '0.35rem' };
  const skillSugs = SKILL_SUGGESTIONS[sector] || SKILL_SUGGESTIONS.Other;

  // ─── Step indicator ───────────────────────────────────────────────────────
  const STEPS = [
    { key: 'cv' as Step,      n: 1, label: 'Mon CV' },
    { key: 'design' as Step, n: 2, label: 'Choisir le design' },
    { key: 'preview' as Step, n: 3, label: 'Téléchargement' },
    { key: 'jobs' as Step,    n: 4, label: 'Offres d\'emploi' },
  ];

  return (
    <main style={{ minHeight: '100vh', background: '#f9fafb' }}>
      <PageHeader label="CV Builder" icon="file-text" />

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '2rem 1.5rem' }}>
        <Link href="/candidate" style={{ color: '#6b7280', fontSize: '0.8rem', fontWeight: 600, textDecoration: 'none', display: 'inline-block', marginBottom: '1rem' }}>← Dashboard</Link>

        {/* ── Step bar ── */}
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem', background: 'white', borderRadius: '14px', padding: '1.25rem 2rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
          {STEPS.map((s, i) => {
            const active = s.key === step;
            const done = STEPS.findIndex(x => x.key === step) > i;
            return (
              <div key={s.key} style={{ display: 'flex', alignItems: 'center', flex: i < STEPS.length - 1 ? 1 : undefined }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <div style={{
                    width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                    background: done ? '#10b981' : active ? 'linear-gradient(135deg, #2563eb, #1a3a8f)' : '#f3f4f6',
                    color: done || active ? 'white' : '#9ca3af',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: done ? '1.05rem' : '0.95rem',
                    boxShadow: active ? '0 0 0 4px #eff6ff, 0 4px 10px rgba(37,99,235,0.25)' : 'none',
                    transition: 'all 0.3s',
                  }}>
                    {done ? '✓' : s.n}
                  </div>
                  <div>
                    <div style={{ fontSize: '0.72rem', color: active ? '#2563eb' : done ? '#10b981' : '#9ca3af', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Étape {s.n}</div>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.92rem', fontWeight: active ? 600 : 500, color: active ? '#111827' : done ? '#374151' : '#9ca3af' }}>{s.label}</div>
                  </div>
                </div>
                {i < STEPS.length - 1 && (
                  <div style={{ flex: 1, height: 3, margin: '0 1rem', borderRadius: 2, transition: 'background 0.3s',
                    background: done ? 'linear-gradient(90deg, #10b981, #10b981)' : '#e5e7eb' }} />
                )}
              </div>
            );
          })}
        </div>

        {/* ════════════════════════════════════════════════════
            STEP 1: Build CV
        ════════════════════════════════════════════════════ */}
        {step === 'cv' && (
          <div>
            {/* Suggestions the HR Expert chat picked up on — one tap to apply, never silent */}
            {pendingSuggestions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.5rem' }}>
                {pendingSuggestions.map(s => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 1rem', background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: '10px' }}>
                    <Icon name="sparkles" size={16} color="#2563eb" />
                    <span style={{ flex: 1, fontSize: '0.82rem', color: '#1e3a5f' }}>
                      L'assistant a détecté <strong>{SUGGESTION_LABEL[s.field] || s.field}</strong> dans votre conversation : <span style={{ fontWeight: 600 }}>{s.value}</span>
                    </span>
                    <button onClick={() => applySuggestion(s)} style={{ padding: '0.4rem 0.9rem', borderRadius: '8px', border: 'none', background: '#2563eb', color: 'white', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', flexShrink: 0 }}>Ajouter au CV</button>
                    <button onClick={() => setPendingSuggestions(prev => prev.filter(x => x.id !== s.id))} style={{ padding: '0.4rem 0.6rem', borderRadius: '8px', border: '1px solid #bfdbfe', background: 'transparent', color: '#6b7280', fontSize: '0.78rem', cursor: 'pointer', flexShrink: 0 }}>Ignorer</button>
                  </div>
                ))}
              </div>
            )}

            {/* Source selector */}
            <div style={{ display: 'flex', gap: 0, marginBottom: '1.75rem', border: '1.5px solid #e5e7eb', borderRadius: '10px', overflow: 'hidden', width: 'fit-content' }}>
              {[
                { id: 'upload', icon: 'folder' as IconName, label: 'Téléverser mon CV existant' },
                { id: 'template', icon: 'pencil' as IconName, label: 'Créer mon CV' },
              ].map(m => (
                <button key={m.id} onClick={() => { setCvSource(m.id as 'upload' | 'template'); setProcessStep('idle'); }} style={{
                  display: 'flex', alignItems: 'center', gap: '0.5rem',
                  padding: '0.7rem 1.6rem', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer', border: 'none',
                  background: cvSource === m.id ? '#2563eb' : 'white',
                  color: cvSource === m.id ? 'white' : '#6b7280',
                }}><Icon name={m.icon} size={16}/>{m.label}</button>
              ))}
            </div>

            {/* ── Upload option ── */}
            {cvSource === 'upload' && (
              <div>
                {processStep === 'idle' && (
                  <div
                    onDragOver={e => e.preventDefault()}
                    onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) analyzeUpload(f); }}
                    onClick={() => fileInputRef.current?.click()}
                    style={{ border: '2px dashed #d1d5db', background: 'white', borderRadius: '16px', padding: '3.5rem 2rem', textAlign: 'center', cursor: 'pointer', transition: 'all 0.2s' }}
                  >
                    <input ref={fileInputRef} type="file" style={{ display: 'none' }}
                      onChange={e => { const f = e.target.files?.[0]; if (f) analyzeUpload(f); }} />
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                      <Icon name="folder" size={48} color="#9ca3af"/>
                    </div>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#111827', marginBottom: '0.5rem' }}>Déposez votre CV ici</h3>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginBottom: '1.25rem' }}>Tous formats acceptés — PDF, Word, image (JPG/PNG), texte…</p>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 1.25rem', background: '#fefce8', borderRadius: '9999px', fontSize: '0.82rem', color: '#92400e', fontWeight: 600, marginBottom: '1rem', border: '1px solid #fde68a' }}>
                      <Icon name="shield-check" size={14}/> L'Expert RH analyse et optimise automatiquement votre CV pour le marché marocain
                    </div>
                    <br/>
                    <button style={{ padding: '0.7rem 1.75rem', borderRadius: '9px', background: 'linear-gradient(135deg,#0a1f5c,#2563eb)', color: 'white', border: 'none', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' }}>
                      Choisir un fichier →
                    </button>
                  </div>
                )}

                {/* Processing states */}
                {(processStep === 'reading' || processStep === 'enhancing') && (
                  <div style={{ background: 'white', borderRadius: '16px', padding: '3rem 2rem', border: '1.5px solid #bfdbfe', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem' }}>
                      <Icon name={processStep === 'reading' ? 'book-open' : 'globe'} size={40} color="#2563eb"/>
                    </div>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#111827', marginBottom: '0.5rem' }}>
                      {processStep === 'reading' ? 'Lecture du CV en cours…' : 'Optimisation pour le marché marocain…'}
                    </h3>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginBottom: '1.5rem' }}>
                      {processStep === 'reading' ? "L'Expert RH extrait vos informations." : 'Adaptation du profil, des compétences et des postes cibles.'}
                    </p>
                    {/* Animated progress bar */}
                    <div style={{ maxWidth: 400, margin: '0 auto', background: '#e5e7eb', borderRadius: 4, height: 6, overflow: 'hidden' }}>
                      <div style={{ height: '100%', background: 'linear-gradient(90deg,#2563eb,#10b981)', borderRadius: 4, width: processStep === 'reading' ? '45%' : '80%', transition: 'width 1s ease' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '1.5rem', marginTop: '1.5rem' }}>
                      {[
                        { icon: 'book-open' as IconName, label: 'Extraction', done: processStep === 'enhancing' },
                        { icon: 'globe' as IconName, label: 'Optimisation', done: false },
                        { icon: 'check-circle' as IconName, label: 'CV prêt', done: false },
                      ].map((s, i) => (
                        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem', fontWeight: 600, color: s.done ? '#10b981' : (processStep === 'reading' && i === 0) || (processStep === 'enhancing' && i === 1) ? '#2563eb' : '#9ca3af' }}>
                          <Icon name={s.icon} size={13}/>{s.label}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {processStep === 'done' && (
                  <div style={{ background: '#f0fdf4', borderRadius: '16px', padding: '2rem', border: '1.5px solid #86efac', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                      <Icon name="check-circle" size={40} color="#15803d"/>
                    </div>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#15803d', marginBottom: '0.25rem' }}>CV analysé et boosté pour le marché marocain !</h3>
                    <p style={{ color: '#065f46', fontSize: '0.875rem' }}>Résumé rédigé · Compétences optimisées · Postes cibles suggérés</p>
                    <p style={{ color: '#6b7280', fontSize: '0.78rem', marginTop: '0.4rem' }}>Redirection vers l'aperçu…</p>
                  </div>
                )}

                {processStep === 'error' && (
                  <div style={{ background: '#fef2f2', borderRadius: '16px', padding: '2rem', border: '1.5px solid #fecaca', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                      <Icon name="x" size={40} color="#dc2626"/>
                    </div>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#dc2626', marginBottom: '0.5rem' }}>Impossible d'analyser ce fichier</h3>
                    <p style={{ color: '#7f1d1d', fontSize: '0.85rem', marginBottom: '1rem' }}>Le fichier n'a pas pu être lu automatiquement.</p>
                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                      <button onClick={() => setProcessStep('idle')} style={{ padding: '0.6rem 1.5rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer' }}>
                        Réessayer
                      </button>
                      <button onClick={() => { setCvSource('template'); setProcessStep('idle'); }} style={{ padding: '0.6rem 1.5rem', borderRadius: '8px', background: 'white', color: '#374151', border: '1.5px solid #d1d5db', fontWeight: 600, cursor: 'pointer' }}>
                        Remplir manuellement →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── Template form ── */}
            {cvSource === 'template' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                {/* CV content language — independent of the app's own (French) UI */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.25rem 1.5rem', border: '1.5px solid #e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                  <div>
                    <SecHead icon="globe" mb="0.2rem">Langue du CV</SecHead>
                    <p style={{ fontSize: '0.78rem', color: '#6b7280' }}>Le contenu de votre CV sera rédigé dans cette langue (indépendant de la langue de ce site).</p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    {([['fr', 'Français'], ['ar', 'العربية'], ['en', 'English']] as const).map(([code, label]) => (
                      <button key={code} onClick={() => setCvLang(code)} style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: cvLang === code ? '1.5px solid #2563eb' : '1.5px solid #e5e7eb', background: cvLang === code ? '#eff6ff' : 'white', color: cvLang === code ? '#2563eb' : '#374151', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>{label}</button>
                    ))}
                  </div>
                </div>

                {/* Personal info */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="user">Informations personnelles</SecHead>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '1rem' }}>
                    {[
                      { label: 'Nom complet', val: name, set: setName, ph: 'Votre nom complet' },
                      { label: 'Titre / Poste visé', val: title, set: setTitle, ph: 'Ex: Ingénieur Data Senior' },
                      { label: 'Email', val: email, set: setEmail, ph: 'email@exemple.com' },
                      { label: 'Adresse / Ville', val: address, set: setAddress, ph: 'Casablanca, Maroc' },
                    ].map(({ label, val, set, ph }) => (
                      <div key={label}><label style={lbl}>{label}</label><input value={val} onChange={e => set(e.target.value)} placeholder={ph} style={inp} /></div>
                    ))}
                    <div>
                      <label style={lbl}>Téléphone</label>
                      <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+212 6 XX XX XX XX" style={inp} />
                      {phone.trim() && !/^(\+212|0)[567]\d{8}$/.test(phone.replace(/[\s.-]/g, '')) && (
                        <p style={{ fontSize: '0.72rem', color: '#d97706', marginTop: '0.3rem' }}>Format attendu : +212 6XX XX XX XX</p>
                      )}
                    </div>
                    <div><label style={lbl}>Numéro CIN</label><input value={user.idNumber} readOnly style={{ ...inp, background: '#f3f4f6', color: '#6b7280' }} /></div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', marginTop: '1rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={showIdNumber} onChange={e => setShowIdNumber(e.target.checked)} style={{ marginTop: '0.2rem', flexShrink: 0 }} />
                    <span style={{ fontSize: '0.8rem', color: '#4b5563', lineHeight: 1.5 }}>
                      Afficher mon numéro CIN sur le CV — utile uniquement pour une candidature à la fonction publique ou une institution (visible sur le modèle « Institution »). Déconseillé pour toute autre candidature : ne jamais exposer un numéro d'identité nationale sur un CV qui circule librement.
                    </span>
                  </label>
                </div>

                {/* Links — LinkedIn, portfolio, GitHub (relevant for tech/dev profiles) */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="globe" mb="0.3rem" note="(optionnel)">Liens professionnels</SecHead>
                  <p style={{ fontSize: '0.78rem', color: '#6b7280', marginBottom: '1rem' }}>Laissez un champ vide pour qu'il n'apparaisse pas sur le CV.</p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '1rem' }}>
                    <div><label style={lbl}>LinkedIn</label><input value={linkedin} onChange={e => setLinkedin(e.target.value)} placeholder="linkedin.com/in/votrenom" style={inp} /></div>
                    <div><label style={lbl}>Portfolio</label><input value={portfolio} onChange={e => setPortfolio(e.target.value)} placeholder="votreportfolio.com" style={inp} /></div>
                    <div><label style={lbl}>GitHub</label><input value={github} onChange={e => setGithub(e.target.value)} placeholder="github.com/votrenom" style={inp} /></div>
                  </div>
                </div>

                {/* Optional Moroccan-market personal details — blank = hidden on the CV */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="id-card" mb="0.3rem" note="(optionnel)">Détails complémentaires</SecHead>
                  <p style={{ fontSize: '0.78rem', color: '#6b7280', marginBottom: '1rem' }}>
                    Laissez un champ vide pour qu'il n'apparaisse pas sur le CV. Il est recommandé de masquer la date de naissance et la situation familiale pour les candidatures auprès de multinationales.
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '1rem' }}>
                    <div><label style={lbl}>Date de naissance</label><input type="date" value={birthDate} onChange={e => setBirthDate(e.target.value)} style={inp} /></div>
                    <div>
                      <label style={lbl}>Situation familiale</label>
                      <select value={maritalStatus} onChange={e => setMaritalStatus(e.target.value)} style={inp}>
                        <option value="">— Non renseigné —</option>
                        {['Célibataire', 'Marié(e)', 'Divorcé(e)'].map(o => <option key={o}>{o}</option>)}
                      </select>
                    </div>
                    <div><label style={lbl}>Nationalité</label><input value={nationality} onChange={e => setNationality(e.target.value)} placeholder="Marocaine" style={inp} /></div>
                    <div><label style={lbl}>Permis de conduire</label><input value={drivingLicense} onChange={e => setDrivingLicense(e.target.value)} placeholder="Permis B" style={inp} /></div>
                    <div><label style={lbl}>Disponibilité</label><input value={availability} onChange={e => setAvailability(e.target.value)} placeholder="Immédiate" style={inp} /></div>
                    <div><label style={lbl}>Mobilité</label><input value={mobility} onChange={e => setMobility(e.target.value)} placeholder="Maroc entier" style={inp} /></div>
                  </div>
                </div>

                {/* Experience + Sector */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="briefcase">Expérience & Secteur</SecHead>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div>
                      <label style={lbl}>Niveau d'expérience</label>
                      <select value={experience} onChange={e => setExperience(e.target.value)} style={inp}>
                        {['Entry-Level', 'Junior', 'Mid-Level', 'Senior', 'Lead', 'Manager'].map(l => <option key={l}>{l}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={lbl}>Secteur</label>
                      <select
                        value={Object.keys(SKILL_SUGGESTIONS).includes(sector) ? sector : 'Other'}
                        onChange={e => setSector(e.target.value)}
                        style={inp}
                      >
                        {Object.keys(SKILL_SUGGESTIONS).map(s => <option key={s}>{s}</option>)}
                      </select>
                      {!Object.keys(SKILL_SUGGESTIONS).filter(s => s !== 'Other').includes(sector) && (
                        <input
                          value={sector === 'Other' ? '' : sector}
                          onChange={e => setSector(e.target.value === '' ? 'Other' : e.target.value)}
                          placeholder="Précisez votre secteur ou domaine d'expérience…"
                          style={{ ...inp, marginTop: '0.5rem' }}
                        />
                      )}
                    </div>
                  </div>
                </div>

                {/* Summary */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <SecHead icon="file-text" mb="0">Profil professionnel</SecHead>
                    <button onClick={enhanceSummary} disabled={enhancing} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 1rem', borderRadius: '8px', background: enhancing ? '#f3f4f6' : '#eff6ff', color: enhancing ? '#9ca3af' : '#2563eb', border: '1.5px solid #bfdbfe', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                      {enhancing ? <><Icon name="refresh" size={14}/>Rédaction…</> : <><Icon name="sparkles" size={14}/>Générer avec l'Expert RH</>}
                    </button>
                  </div>
                  <textarea value={summary} onChange={e => setSummary(e.target.value)} placeholder="Cliquez sur 'Générer avec l'Expert RH' ou rédigez votre accroche…" rows={4} style={{ ...inp, resize: 'vertical', lineHeight: 1.7 }} />
                </div>

                {/* Work */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                    <SecHead icon="building" mb="0">Expériences professionnelles</SecHead>
                    {work.length < 4 && <button onClick={() => setWork(p => [...p, { company: '', title: '', city: '', startDate: '', endDate: '', description: '' }])} style={{ fontSize: '0.8rem', color: '#2563eb', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer' }}>+ Ajouter</button>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {work.map((w, i) => (
                      <div key={i} style={{ padding: '1rem', background: '#f9fafb', borderRadius: '10px', borderLeft: '3px solid #2563eb' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
                          <div><label style={lbl}>Entreprise</label><input value={w.company} onChange={e => setWork(p => p.map((x, xi) => xi === i ? { ...x, company: e.target.value } : x))} placeholder="Nom de l'entreprise" style={inp} /></div>
                          <div><label style={lbl}>Poste</label><input value={w.title} onChange={e => setWork(p => p.map((x, xi) => xi === i ? { ...x, title: e.target.value } : x))} placeholder="Votre rôle" style={inp} /></div>
                          <div><label style={lbl}>Début</label><input value={w.startDate} onChange={e => setWork(p => p.map((x, xi) => xi === i ? { ...x, startDate: e.target.value } : x))} placeholder="Jan 2022" style={inp} /></div>
                          <div><label style={lbl}>Fin</label><input value={w.endDate} onChange={e => setWork(p => p.map((x, xi) => xi === i ? { ...x, endDate: e.target.value } : x))} placeholder="Présent" style={inp} /></div>
                        </div>
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                            <label style={lbl}>Réalisations</label>
                            <button onClick={() => improveWorkDescription(i)} disabled={workImproving.has(i)}
                              style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', padding: '0.25rem 0.7rem', borderRadius: '7px', background: workImproving.has(i) ? '#f3f4f6' : '#eff6ff', color: workImproving.has(i) ? '#9ca3af' : '#2563eb', border: '1.5px solid #bfdbfe', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' }}>
                              {workImproving.has(i) ? <><Icon name="refresh" size={12}/>Rédaction…</> : <><Icon name="sparkles" size={12}/>Réécrire (Expert RH)</>}
                            </button>
                          </div>
                          <textarea value={w.description} onChange={e => setWork(p => p.map((x, xi) => xi === i ? { ...x, description: e.target.value } : x))} placeholder="Décrivez vos tâches ou réalisations — l'Expert RH les transformera en bullet points professionnels." rows={3} style={{ ...inp, resize: 'vertical', lineHeight: 1.6 }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Education */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                    <SecHead icon="graduation-cap" mb="0">Formation</SecHead>
                    {education.length < 4 && <button onClick={() => setEducation(p => [...p, { degree: '', institution: '', year: '' }])} style={{ fontSize: '0.8rem', color: '#2563eb', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer' }}>+ Ajouter</button>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {education.map((edu, i) => (
                      <div key={i} style={{ padding: education.length > 1 ? '1rem' : 0, background: education.length > 1 ? '#f9fafb' : 'transparent', borderRadius: '10px', borderLeft: education.length > 1 ? '3px solid #2563eb' : 'none', position: 'relative' }}>
                        {education.length > 1 && (
                          <button onClick={() => setEducation(p => p.filter((_, xi) => xi !== i))} title="Supprimer" style={{ position: 'absolute', top: '0.6rem', right: '0.6rem', background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', fontSize: '1rem', lineHeight: 1 }}>×</button>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '0.75rem' }}>
                          <div><label style={lbl}>Diplôme</label><input value={edu.degree} onChange={e => setEducation(p => p.map((x, xi) => xi === i ? { ...x, degree: e.target.value } : x))} placeholder="Licence, Master, OFPPT…" style={inp} /></div>
                          <div><label style={lbl}>Établissement</label><input value={edu.institution} onChange={e => setEducation(p => p.map((x, xi) => xi === i ? { ...x, institution: e.target.value } : x))} placeholder="Université, École…" style={inp} /></div>
                          <div><label style={lbl}>Année</label><input value={edu.year} onChange={e => setEducation(p => p.map((x, xi) => xi === i ? { ...x, year: e.target.value } : x))} placeholder="2022" style={inp} /></div>
                          <div>
                            <label style={lbl}>Niveau</label>
                            <select value={edu.level || inferDiplomaLevel(edu.degree) || ''} onChange={e => setEducation(p => p.map((x, xi) => xi === i ? { ...x, level: e.target.value } : x))} style={inp}>
                              <option value="">Auto</option>
                              {DIPLOMA_LEVELS.map(lv => <option key={lv} value={lv}>{lv}</option>)}
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Skills */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <SecHead icon="zap" mb="0">Compétences</SecHead>
                    <button onClick={suggestSkillsAI} disabled={suggestingSkills} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 1rem', borderRadius: '8px', background: suggestingSkills ? '#f3f4f6' : '#eff6ff', color: suggestingSkills ? '#9ca3af' : '#2563eb', border: '1.5px solid #bfdbfe', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                      {suggestingSkills ? <><Icon name="refresh" size={14}/>Suggestions…</> : <><Icon name="sparkles" size={14}/>Suggérer (Expert RH)</>}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <input value={skillInput} onChange={e => setSkillInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSkill(skillInput); } }} placeholder="Tapez une compétence + Entrée" style={{ ...inp, flex: 1 }} />
                    <button onClick={() => addSkill(skillInput)} style={{ padding: '0.6rem 1.1rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer' }}>+</button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.75rem' }}>
                    {skills.map(s => (
                      <span key={s} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', background: '#eff6ff', color: '#2563eb', borderRadius: '9999px', padding: '0.28rem 0.75rem', fontSize: '0.82rem', fontWeight: 600, border: '1px solid #bfdbfe' }}>
                        {s}<button onClick={() => setSkills(p => p.filter(x => x !== s))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#2563eb', fontSize: '0.9rem', lineHeight: 1 }}>×</button>
                      </span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {skillSugs.filter(s => !skills.includes(s)).map(s => (
                      <button key={s} onClick={() => addSkill(s)} style={{ background: '#f3f4f6', color: '#374151', border: 'none', borderRadius: '9999px', padding: '0.25rem 0.7rem', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>+ {s}</button>
                    ))}
                  </div>
                </div>

                {/* Languages */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="globe" mb="1rem">Langues</SecHead>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    {LANGUAGES.map(l => (
                      <button key={l} onClick={() => toggleLanguage(l)} style={{ padding: '0.35rem 0.9rem', borderRadius: '9999px', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', background: languages.includes(l) ? '#065f46' : '#f0fdf4', color: languages.includes(l) ? 'white' : '#065f46', border: `1.5px solid ${languages.includes(l) ? '#065f46' : '#bbf7d0'}` }}>
                        {LANG_FLAGS[l] || ''} {languages.includes(l) ? '✓ ' : ''}{l}
                      </button>
                    ))}
                  </div>
                  {languages.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginTop: '1rem' }}>
                      {languages.map(l => (
                        <div key={l} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', paddingTop: '0.65rem', borderTop: '1px solid #f1f5f9' }}>
                          <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#111827', minWidth: '80px' }}>{l}</span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                            {LANGUAGE_LEVELS.map(level => {
                              const activeLevel = languageLevels[l] === level;
                              return (
                                <button
                                  key={level}
                                  onClick={() => setLangLevel(l, level)}
                                  style={{ padding: '0.28rem 0.7rem', borderRadius: '9999px', border: `1.5px solid ${activeLevel ? '#065f46' : '#e5e7eb'}`, background: activeLevel ? '#065f46' : '#f8fafc', color: activeLevel ? '#fff' : '#6b7280', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  {level}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Certifications */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="award" mb="0.75rem" note="recommandées ou obtenues">Certifications</SecHead>
                  <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
                    <input id="certIn" placeholder="PMP, AWS, CIMA…" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const v = (e.target as HTMLInputElement).value.trim(); if (v && !certifications.includes(v)) { setCertifications(p => [...p, v]); (e.target as HTMLInputElement).value = ''; } } }} style={{ ...inp, flex: 1 }} />
                    <button onClick={() => { const el = document.getElementById('certIn') as HTMLInputElement; const v = el?.value.trim(); if (v && !certifications.includes(v)) { setCertifications(p => [...p, v]); el.value = ''; } }} style={{ padding: '0.6rem 1.1rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer' }}>+</button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {certifications.map(c => (
                      <span key={c} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', background: '#fefce8', color: '#713f12', borderRadius: '9999px', padding: '0.28rem 0.75rem', fontSize: '0.8rem', fontWeight: 600, border: '1px solid #fde68a' }}>
                        <Icon name="award" size={13}/>{c}<button onClick={() => setCertifications(p => p.filter(x => x !== c))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#92400e', fontSize: '0.9rem' }}>×</button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Interests */}
                <div style={{ background: 'white', borderRadius: '14px', padding: '1.5rem', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(10,31,92,0.04), 0 8px 24px rgba(10,31,92,0.05)' }}>
                  <SecHead icon="heart" mb="0.75rem" note="(optionnel)">Centres d'intérêt</SecHead>
                  <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
                    <input id="interestIn" placeholder="Lecture, Football, Bénévolat…" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const v = (e.target as HTMLInputElement).value.trim(); if (v && !interests.includes(v)) { setInterests(p => [...p, v]); (e.target as HTMLInputElement).value = ''; } } }} style={{ ...inp, flex: 1 }} />
                    <button onClick={() => { const el = document.getElementById('interestIn') as HTMLInputElement; const v = el?.value.trim(); if (v && !interests.includes(v)) { setInterests(p => [...p, v]); el.value = ''; } }} style={{ padding: '0.6rem 1.1rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer' }}>+</button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {interests.map(it => (
                      <span key={it} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', background: '#fdf2f8', color: '#9d174d', borderRadius: '9999px', padding: '0.28rem 0.75rem', fontSize: '0.8rem', fontWeight: 600, border: '1px solid #fbcfe8' }}>
                        <Icon name="heart" size={12}/>{it}<button onClick={() => setInterests(p => p.filter(x => x !== it))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9d174d', fontSize: '0.9rem' }}>×</button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* CTA */}
                {generatingCV ? (
                  <div style={{ background: 'white', borderRadius: '14px', padding: '2rem', border: '1.5px solid #bfdbfe', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                      <Icon name="globe" size={36} color="#2563eb"/>
                    </div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#111827', marginBottom: '0.4rem' }}>Finalisation de votre CV…</h3>
                    <p style={{ color: '#6b7280', fontSize: '0.84rem', marginBottom: '1rem' }}>L'Expert RH complète votre profil, génère une accroche et suggère des postes cibles.</p>
                    <div style={{ maxWidth: 380, margin: '0 auto', background: '#e5e7eb', borderRadius: 4, height: 5, overflow: 'hidden' }}>
                      <div style={{ height: '100%', background: 'linear-gradient(90deg,#0a1f5c,#2563eb)', borderRadius: 4, animation: 'cvBarFill 5s linear forwards' }} />
                    </div>
                    <style>{`@keyframes cvBarFill{from{width:0%}to{width:90%}}`}</style>
                  </div>
                ) : (
                  <button
                    onClick={preGenerateAndPreview}
                    style={{ width: '100%', padding: '1.1rem', borderRadius: '12px', background: 'linear-gradient(135deg,#0a1f5c,#2563eb)', color: 'white', border: 'none', fontWeight: 800, fontSize: '1.05rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', boxShadow: '0 4px 16px rgba(37,99,235,.35)' }}>
                    <Icon name="sparkles" size={18}/>Générer mon CV optimisé →
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════
            STEP 1.5: Choose from the 5 best design suggestions
        ════════════════════════════════════════════════════ */}
        {step === 'design' && (
          <div>
            <div style={{ marginBottom: '1.5rem' }}>
              <h1 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#111827', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Icon name="palette" size={22}/>Choisissez votre design</h1>
              <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '0.2rem' }}>5 designs sélectionnés pour votre profil, avec votre CV déjà appliqué — ou explorez les 100 designs disponibles à l'étape suivante.</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
              {designSuggestions.map((sugg, i) => {
                const layout = CV_LAYOUTS.find(l => l.id === sugg.layout);
                const palette = CV_PALETTES.find(p => p.id === sugg.palette);
                const miniHtml = generateCVHtml(
                  {
                    name, email, phone, address, idNumber: user.idNumber ?? '', showIdNumber, title, summary, skills, languages, languageLevels,
                    experience, sector, work, education, targetRoles, certifications, interests, photo, linkedin, portfolio, github,
                    birthDate, maritalStatus, nationality, drivingLicense, availability, mobility, cvLang,
                    isJunior: experience === 'Entry-Level',
                  },
                  { templateId: templateId(sugg.layout, sugg.palette) }
                );
                const scale = 0.235;
                return (
                  <div key={i} style={{ background: 'white', borderRadius: '14px', border: '1.5px solid #e5e7eb', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    {i === 0 && (
                      <div style={{ background: '#eff6ff', color: '#2563eb', fontSize: '0.68rem', fontWeight: 800, textAlign: 'center', padding: '0.3rem 0', textTransform: 'uppercase', letterSpacing: '0.04em' }}>★ Recommandé pour vous</div>
                    )}
                    <div style={{ width: '100%', height: Math.round(1123 * scale), overflow: 'hidden', position: 'relative', background: '#f3f4f6' }}>
                      <iframe srcDoc={miniHtml} tabIndex={-1} title={`${layout?.name} ${palette?.name}`} style={{ width: 794, height: 1123, border: 'none', transform: `scale(${scale})`, transformOrigin: 'top left', pointerEvents: 'none' }} sandbox="allow-same-origin" />
                    </div>
                    <div style={{ padding: '0.75rem 0.9rem', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span style={{ width: 12, height: 12, borderRadius: '50%', background: palette?.hex, flexShrink: 0 }} />
                        <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#111827' }}>{layout?.name}</span>
                      </div>
                      <span style={{ fontSize: '0.72rem', color: '#9ca3af' }}>{palette?.name}</span>
                      <button
                        onClick={() => { setLayoutOverride(sugg.layout); setPaletteOverride(sugg.palette); setStep('preview'); }}
                        style={{ marginTop: 'auto', padding: '0.5rem 0.8rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                        Choisir ce design
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button onClick={() => setStep('cv')} style={{ padding: '0.7rem 1.25rem', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: 'white', color: '#374151', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}>← Modifier mon CV</button>
              <button onClick={() => setStep('preview')} style={{ padding: '0.7rem 1.25rem', borderRadius: '8px', border: '1.5px solid #bfdbfe', background: '#eff6ff', color: '#2563eb', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}>Voir les 100 designs →</button>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════
            STEP 2: Preview + PDF Download
        ════════════════════════════════════════════════════ */}
        {step === 'preview' && (
          <div>
            {/* Success banner */}
            <div style={{ background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '14px', padding: '1.25rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
              <Icon name="check-circle" size={34} color="#15803d"/>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, color: '#15803d', fontSize: '1rem', marginBottom: '0.25rem' }}>Votre CV est optimisé pour le marché marocain !</div>
                <div style={{ fontSize: '0.84rem', color: '#065f46' }}>
                  {targetRoles.length > 0 && <span>Postes cibles : {targetRoles.join(', ')} · </span>}
                  {skills.length > 0 && <span>{skills.length} compétences · </span>}
                  {experience} · {sector}
                </div>
              </div>
            </div>

            {/* CV Health Check — free, instant, deterministic scoring (no AI call needed) */}
            {(() => {
              const s = cvScoreResult;
              const bandStyle = scoreBandStyle(s.band);
              const bandLabel = { excellent: 'Excellent', bon: 'Bon', moyen: 'Moyen', faible: 'À renforcer' }[s.band];
              const topTips = showAllTips ? s.tips : s.tips.slice(0, 3);
              return (
                <div style={{ background: 'white', border: `1.5px solid ${bandStyle.border}`, borderRadius: '14px', padding: '1.25rem 1.5rem', marginBottom: '1.25rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1.1rem', flexWrap: 'wrap', marginBottom: s.tips.length ? '1rem' : 0 }}>
                    <div style={{
                      width: 64, height: 64, borderRadius: '50%', flexShrink: 0,
                      background: bandStyle.bg, border: `3px solid ${bandStyle.ring}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column',
                    }}>
                      <span style={{ fontSize: '1.15rem', fontWeight: 900, color: bandStyle.color, lineHeight: 1 }}>{s.total}</span>
                      <span style={{ fontSize: '0.55rem', color: bandStyle.color, fontWeight: 700 }}>/100</span>
                    </div>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.15rem' }}>
                        <span style={{ fontWeight: 800, color: '#111827', fontSize: '0.95rem' }}>Bilan de votre CV</span>
                        <span style={{ padding: '0.12rem 0.55rem', borderRadius: 9999, background: bandStyle.bg, color: bandStyle.color, fontSize: '0.7rem', fontWeight: 800, border: `1px solid ${bandStyle.border}` }}>{bandLabel}</span>
                      </div>
                      <p style={{ fontSize: '0.8rem', color: '#6b7280' }}>
                        {s.tips.length === 0
                          ? 'Toutes les sections clés sont complètes — beau travail !'
                          : `${s.tips.length} amélioration${s.tips.length > 1 ? 's' : ''} possible${s.tips.length > 1 ? 's' : ''} pour un CV encore plus fort.`}
                      </p>
                    </div>
                  </div>

                  {/* Category bars */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '0.6rem 1rem', marginBottom: topTips.length ? '1.1rem' : 0 }}>
                    {s.categories.map(c => {
                      const pct = Math.round((c.points / c.max) * 100);
                      const barColor = pct >= 80 ? '#22c55e' : pct >= 50 ? '#eab308' : '#ef4444';
                      return (
                        <div key={c.key}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#374151' }}>{c.label}</span>
                            <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#9ca3af' }}>{c.points}/{c.max}</span>
                          </div>
                          <div style={{ height: 5, background: '#e5e7eb', borderRadius: 3, overflow: 'hidden' }}>
                            <div style={{ height: '100%', borderRadius: 3, background: barColor, width: `${pct}%`, transition: 'width .4s ease' }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Actionable tips */}
                  {topTips.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {topTips.map(tip => (
                        <div key={tip.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', padding: '0.6rem 0.8rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10 }}>
                          <Icon name="lightbulb" size={15} color="#b45309" style={{ flexShrink: 0, marginTop: '0.1rem' }}/>
                          <span style={{ fontSize: '0.78rem', color: '#78350f', lineHeight: 1.55, flex: 1 }}>{tip.text}</span>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#b45309', flexShrink: 0, whiteSpace: 'nowrap' }}>+{tip.impact} pts</span>
                        </div>
                      ))}
                      <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.2rem', flexWrap: 'wrap' }}>
                        {s.tips.length > 3 && (
                          <button onClick={() => setShowAllTips(p => !p)} style={{ background: 'transparent', border: 'none', color: '#2563eb', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', padding: 0 }}>
                            {showAllTips ? '↑ Voir moins' : `↓ Voir les ${s.tips.length - 3} autres conseils`}
                          </button>
                        )}
                        <button onClick={() => setStep('cv')} style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.35rem', background: '#eff6ff', border: '1.5px solid #bfdbfe', color: '#2563eb', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', padding: '0.4rem 0.9rem', borderRadius: 8 }}>
                          <Icon name="pencil" size={13}/>Corriger mon CV
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Photo — optional on the info page, so it can be added or changed here too */}
            <div style={{ background: 'white', border: '1.5px solid #e5e7eb', borderRadius: '14px', padding: '1.1rem 1.25rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '1.1rem', flexWrap: 'wrap' }}>
              <div
                onClick={() => photoInputRef.current?.click()}
                style={{ width: '64px', height: '64px', borderRadius: '50%', border: '2.5px dashed #93c5fd', background: photo ? 'transparent' : '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', overflow: 'hidden', flexShrink: 0 }}
                title="Cliquez pour ajouter/changer la photo"
              >
                {photo ? <img src={photo} alt="Photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icon name="user" size={24} color="#93c5fd"/>}
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 700, color: '#111827', marginBottom: '0.3rem' }}><Icon name="camera" size={15}/>Photo du CV (optionnel)</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem', color: '#6b7280', marginBottom: '0.5rem' }}>
                  {photo ? <><Icon name="check-circle" size={13} color="#16a34a"/>Photo ajoutée.</> : "Non renseignée sur votre profil — vous pouvez l'ajouter ici, uniquement pour ce CV."}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button onClick={() => photoInputRef.current?.click()} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.9rem', background: '#eff6ff', color: '#2563eb', border: '1.5px solid #bfdbfe', borderRadius: '7px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>
                    {photo ? <><Icon name="refresh" size={13}/>Changer</> : <><Icon name="folder" size={13}/>Choisir une photo</>}
                  </button>
                  {photo && (
                    <button onClick={() => setPhoto('')} style={{ padding: '0.4rem 0.85rem', background: 'transparent', color: '#ef4444', border: '1.5px solid #fca5a5', borderRadius: '7px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>
                      Supprimer
                    </button>
                  )}
                </div>
                {photoErr && <p style={{ color: '#ef4444', fontSize: '0.76rem', marginTop: '0.35rem' }}>{photoErr}</p>}
              </div>
              <input ref={photoInputRef} type="file" accept="image/*" style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f); e.target.value = ''; }} />
            </div>

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: '0.85rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
              <button
                onClick={downloadPDF}
                style={{ flex: '1 1 auto', minWidth: 200, padding: '1rem 2rem', borderRadius: '10px', background: 'linear-gradient(135deg,#0a1f5c,#2563eb)', color: 'white', border: 'none', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', boxShadow: '0 4px 16px rgba(37,99,235,.35)' }}>
                <Icon name="download" size={18}/>Télécharger en PDF
              </button>
              <button
                onClick={() => setStep('jobs')}
                style={{ flex: '1 1 auto', minWidth: 200, padding: '1rem 2rem', borderRadius: '10px', background: '#10b981', color: 'white', border: 'none', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', boxShadow: '0 4px 16px rgba(16,185,129,.3)' }}>
                <Icon name="target" size={18}/>Voir les offres d'emploi →
              </button>
              <button
                onClick={() => setStep('cv')}
                style={{ padding: '1rem 1.5rem', borderRadius: '10px', border: '1.5px solid #e5e7eb', background: 'white', color: '#374151', fontWeight: 600, fontSize: '0.95rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Icon name="pencil" size={15}/>Modifier
              </button>
            </div>

            <p style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: '#9ca3af', marginBottom: '1.5rem' }}>
              <Icon name="lightbulb" size={14}/>La fenêtre d'impression s'ouvre directement. Choisissez <strong>"Enregistrer en PDF"</strong> pour télécharger votre CV.
            </p>

            {/* Design picker — 100 templates (10 layouts x 10 palettes), live preview below */}
            {(() => {
              const curLayoutId = layoutOverride || autoStyle.layout.id;
              const curPaletteId = paletteOverride || autoStyle.palette.id;
              const accentHex = (CV_PALETTES.find(p => p.id === curPaletteId) || autoStyle.palette).hex;
              const sectors = Array.from(new Set(CV_LAYOUTS.map(l => l.sector)));
              const visibleLayouts = gallerySector === 'all' ? CV_LAYOUTS : CV_LAYOUTS.filter(l => l.sector === gallerySector);
              return (
                <div style={{ background: 'white', border: '1.5px solid #e5e7eb', borderRadius: '14px', padding: '1.25rem 1.5rem', marginBottom: '1.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                    <Icon name="palette" size={18} color="#2563eb"/>
                    <span style={{ fontWeight: 800, color: '#111827', fontSize: '0.95rem' }}>Choisissez votre design</span>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: '1rem' }}>
                    100 designs professionnels (10 mises en page × 10 couleurs) — le contenu de votre CV ne change pas. Cliquez pour prévisualiser instantanément.
                  </p>

                  {/* Sector filter chips */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.9rem' }}>
                    <button onClick={() => setGallerySector('all')} style={{ padding: '0.35rem 0.85rem', borderRadius: '9999px', border: gallerySector === 'all' ? `1.5px solid ${accentHex}` : '1.5px solid #e5e7eb', background: gallerySector === 'all' ? `${accentHex}15` : 'white', color: gallerySector === 'all' ? accentHex : '#374151', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>Tous les secteurs</button>
                    {sectors.map(s => (
                      <button key={s} onClick={() => setGallerySector(s)} style={{ padding: '0.35rem 0.85rem', borderRadius: '9999px', border: gallerySector === s ? `1.5px solid ${accentHex}` : '1.5px solid #e5e7eb', background: gallerySector === s ? `${accentHex}15` : 'white', color: gallerySector === s ? accentHex : '#374151', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>{s}</button>
                    ))}
                  </div>

                  {/* Palette dots */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', marginBottom: '1.1rem' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#6b7280' }}>Couleur :</span>
                    {CV_PALETTES.map(p => {
                      const selected = curPaletteId === p.id;
                      return (
                        <button key={p.id} onClick={() => setPaletteOverride(p.id)} title={p.name}
                          style={{ width: 26, height: 26, borderRadius: '50%', background: p.hex, border: selected ? '3px solid #111827' : '2px solid white', boxShadow: selected ? `0 0 0 1.5px ${p.hex}` : '0 0 0 1px #e5e7eb', cursor: 'pointer', flexShrink: 0 }} />
                      );
                    })}
                  </div>

                  {/* Layout cards */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.7rem' }}>
                    {visibleLayouts.map(l => {
                      const selected = curLayoutId === l.id;
                      return (
                        <button
                          key={l.id}
                          onClick={() => setLayoutOverride(l.id)}
                          title={l.structure}
                          style={{
                            textAlign: 'left', padding: '0.7rem 0.8rem', borderRadius: '10px', cursor: 'pointer',
                            border: selected ? `2px solid ${accentHex}` : '1.5px solid #e5e7eb',
                            background: selected ? `${accentHex}12` : 'white',
                            boxShadow: selected ? `0 2px 10px ${accentHex}22` : 'none',
                            transition: 'all .15s',
                          }}>
                          <div style={{ width: '100%', height: 6, borderRadius: 3, marginBottom: '0.5rem', background: accentHex }} />
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.15rem' }}>
                            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#111827' }}>{l.name}</span>
                            {selected && <Icon name="check" size={14} color={accentHex}/>}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#6b7280', lineHeight: 1.4 }}>{l.sector} · {l.structure}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* CV Preview */}
            <div style={{ borderRadius: '14px', overflow: 'hidden', boxShadow: '0 8px 40px rgba(0,0,0,.12)', border: '1px solid #e5e7eb' }}>
              <div style={{ background: 'linear-gradient(135deg,#0a1f5c,#2563eb)', padding: '0.85rem 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'white', fontWeight: 700, fontSize: '0.9rem' }}><Icon name="eye" size={16}/>Aperçu de votre CV</span>
                <button
                  onClick={() => { const w = window.open('', '_blank'); if (w) { w.document.write(cvHtml); w.document.close(); } }}
                  style={{ padding: '0.35rem 0.9rem', borderRadius: '7px', border: '1.5px solid rgba(255,255,255,.35)', background: 'transparent', color: 'white', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}>
                  ↗ Plein écran
                </button>
              </div>
              <iframe srcDoc={cvHtml} title="Aperçu CV" style={{ width: '100%', height: '900px', border: 'none', display: 'block' }} sandbox="allow-same-origin" />
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════
            STEP 3: Job matches
        ════════════════════════════════════════════════════ */}
        {step === 'jobs' && (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h1 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#111827', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Icon name="target" size={22}/>Offres adaptées à votre profil</h1>
                <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '0.2rem' }}>{experience} · {sector} · {skills.length} compétences détectées</p>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button onClick={() => setStep('preview')} style={{ padding: '0.6rem 1.25rem', borderRadius: '8px', border: '1.5px solid #bfdbfe', background: '#eff6ff', color: '#2563eb', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}>← Mon CV</button>
                <button onClick={downloadPDF} style={{ padding: '0.6rem 1.25rem', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}>⬇ PDF</button>
              </div>
            </div>

            {(() => {
              const openJobs = coordJobs.filter(j => j.status === 'Open');
              if (!openJobs.length) return (
                <div style={{ background: 'white', borderRadius: '14px', padding: '3rem', textAlign: 'center', border: '1.5px solid #e5e7eb' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                    <Icon name="inbox" size={36} color="#9ca3af"/>
                  </div>
                  <h3 style={{ fontWeight: 700, color: '#111827', marginBottom: '0.5rem' }}>Aucune offre disponible pour le moment</h3>
                  <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>Revenez bientôt — de nouvelles offres sont ajoutées régulièrement.</p>
                </div>
              );
              const matches = openJobs
                .map(j => ({ ...j, score: computeMatchScore({ skills, experience, educationLevel: inferEducationLevel(education[0]?.degree), languages }, j) }))
                .sort((a, b) => b.score - a.score);
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {matches.map(j => {
                    const isAdapting = adaptingJob === j.id;
                    const hasAdapted = adaptedCV?.jobId === j.id;
                    const scoreColor = j.score >= 70 ? '#15803d' : j.score >= 45 ? '#92400e' : '#6b7280';
                    const scoreBg    = j.score >= 70 ? '#f0fdf4' : j.score >= 45 ? '#fefce8' : '#f9fafb';
                    const scoreBorder = j.score >= 70 ? '#86efac' : j.score >= 45 ? '#fde68a' : '#e5e7eb';
                    const application = applications[j.id];
                    const isApplying = applyingJob === j.id;
                    const APP_STATUS_LABELS: Record<string, React.ReactNode> = {
                      Applied: <><Icon name="check" size={13}/>Candidature envoyée</>,
                      Reviewed: <><Icon name="eye" size={13}/>En cours d'examen</>,
                      Interview: <><Icon name="calendar" size={13}/>Entretien programmé</>,
                      Hired: <><Icon name="award" size={13}/>Recruté(e) !</>,
                      Rejected: 'Non retenu(e)',
                    };
                    return (
                      <div key={j.id} style={{ background: 'white', borderRadius: '14px', border: `1.5px solid ${scoreBorder}`, overflow: 'hidden' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem 1.25rem', background: scoreBg }}>
                          {/* Score circle */}
                          <div style={{ width: 56, height: 56, borderRadius: '50%', flexShrink: 0, background: j.score >= 70 ? '#22c55e' : j.score >= 45 ? '#eab308' : '#9ca3af', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 900, fontSize: '0.9rem' }}>
                            {j.score}%
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: '1rem', color: '#111827' }}>{j.title}</div>
                            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.3rem', fontSize: '0.82rem', color: '#6b7280', marginTop: '0.15rem' }}>
                              <span>{j.company} · {j.sector} · {j.experience}</span>
                              {j.location && <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}>· <Icon name="map-pin" size={12}/>{j.location}</span>}
                            </div>
                            {j.salary && <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.78rem', color: '#059669', fontWeight: 600, marginTop: '0.15rem' }}><Icon name="wallet" size={12}/>{j.salary}</div>}
                            {(j.educationLevel || j.languages?.length > 0) && (
                              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.25rem', fontSize: '0.76rem', color: '#6b7280', marginTop: '0.15rem' }}>
                                {j.educationLevel && <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Icon name="graduation-cap" size={12}/>{j.educationLevel}</span>}
                                {j.educationLevel && j.languages?.length ? ' · ' : ''}
                                {j.languages?.length > 0 && <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Icon name="globe" size={12}/>{j.languages.join(', ')}</span>}
                              </div>
                            )}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', flexShrink: 0, alignItems: 'flex-end' }}>
                            {application ? (
                              <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', padding: '0.5rem 0.9rem', borderRadius: '8px', background: application.status === 'Rejected' ? '#fee2e2' : '#d1fae5', color: application.status === 'Rejected' ? '#991b1b' : '#065f46', fontWeight: 700, fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                                {APP_STATUS_LABELS[application.status] || application.status}
                              </span>
                            ) : (
                              <button
                                onClick={() => applyToJob(j)}
                                disabled={isApplying}
                                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.5rem 1rem', borderRadius: '8px', border: 'none', background: isApplying ? '#e5e7eb' : '#059669', color: isApplying ? '#9ca3af' : 'white', fontWeight: 700, fontSize: '0.8rem', cursor: isApplying ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' }}>
                                {isApplying ? <><Icon name="refresh" size={13}/>Envoi…</> : <><Icon name="send" size={13}/>Postuler</>}
                              </button>
                            )}
                            <button
                              onClick={() => adaptCVForJob(j)}
                              disabled={!!adaptingJob}
                              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.5rem 1rem', borderRadius: '8px', border: 'none', background: isAdapting ? '#e5e7eb' : '#2563eb', color: isAdapting ? '#9ca3af' : 'white', fontWeight: 700, fontSize: '0.8rem', cursor: adaptingJob ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' }}>
                              {isAdapting ? <><Icon name="refresh" size={13}/>Adaptation…</> : hasAdapted ? <><Icon name="check" size={13}/>Adapté</> : <><Icon name="sparkles" size={13}/>Adapter mon CV</>}
                            </button>
                          </div>
                        </div>

                        {j.description && (
                          <p style={{ padding: '0.7rem 1.25rem 0', margin: 0, fontSize: '0.83rem', color: '#374151', lineHeight: 1.6, borderTop: '1px solid rgba(0,0,0,0.05)' }}>
                            {j.description}
                          </p>
                        )}

                        {j.skills?.length > 0 && (
                          <div style={{ padding: '0.6rem 1.25rem', display: 'flex', flexWrap: 'wrap', gap: '0.3rem', borderTop: j.description ? 'none' : '1px solid rgba(0,0,0,0.05)' }}>
                            {j.skills.map((s: string) => {
                              const matched = skills.some(cs => cs.toLowerCase().includes(s.toLowerCase()) || s.toLowerCase().includes(cs.toLowerCase()));
                              return <span key={s} style={{ padding: '0.12rem 0.6rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 600, background: matched ? '#eff6ff' : '#f3f4f6', color: matched ? '#2563eb' : '#9ca3af', border: `1px solid ${matched ? '#bfdbfe' : '#e5e7eb'}` }}>{matched ? '✓ ' : ''}{s}</span>;
                            })}
                          </div>
                        )}

                        {hasAdapted && adaptedCV && (
                          <div style={{ padding: '1.1rem 1.25rem', background: '#f0f9ff', borderTop: '1px solid #bae6fd' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 700, color: '#0369a1', marginBottom: '0.5rem' }}><Icon name="briefcase" size={14}/>Version CV adaptée par l'Expert RH</div>
                            <p style={{ fontSize: '0.84rem', color: '#374151', lineHeight: 1.65, marginBottom: '0.65rem', fontStyle: 'italic' }}>{adaptedCV.summary}</p>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginBottom: '0.85rem' }}>
                              {adaptedCV.skills.map(s => <span key={s} style={{ padding: '0.18rem 0.65rem', borderRadius: '9999px', background: '#eff6ff', color: '#2563eb', fontSize: '0.74rem', fontWeight: 600, border: '1px solid #bfdbfe' }}>{s}</span>)}
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem' }}>
                              <button
                                onClick={() => { setSummary(adaptedCV.summary); setSkills(adaptedCV.skills); setAdaptedCV(null); setStep('preview'); }}
                                style={{ padding: '0.5rem 1.1rem', borderRadius: '7px', background: '#0369a1', color: 'white', border: 'none', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                                Appliquer & régénérer le CV →
                              </button>
                              <button onClick={() => setAdaptedCV(null)} style={{ padding: '0.5rem 1rem', borderRadius: '7px', border: '1.5px solid #e5e7eb', background: 'transparent', color: '#6b7280', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer' }}>Fermer</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}
      </div>

      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </main>
  );
}
