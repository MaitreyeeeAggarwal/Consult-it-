import React, { useEffect, useState } from 'react';
import { apiUrl } from '../config/api';
import { authFetch } from '../config/supabase';
import ParticipantRecruitmentView from './ParticipantRecruitmentView';

const PLANNER_STAGES = [
  { label: 'Classifying secondary evidence inventory', detail: 'Separating established, provisional, conflicting, and unknown claims.' },
  { label: 'Generating testable hypotheses', detail: 'Turning evidence patterns and assumptions into neutral hypotheses.' },
  { label: 'Scoring information gaps', detail: 'Ranking gaps by decision relevance, uncertainty, impact, and answerability.' },
  { label: 'Saving Research Blueprint to Supabase', detail: 'Persisting durable project and blueprint version.' },
];

const GUIDE_STAGES = [
  { label: 'Generating candidate interview questions', detail: 'Mapping questions to learning objectives and participant segments.' },
  { label: 'Evaluating neutrality & specificity', detail: 'Filtering out leading, compound, and unanswerable questions.' },
  { label: 'Assembling sequenced interview guide', detail: 'Ordering phases and calculating duration + follow-up buffers.' },
  { label: 'Saving draft Interview Plan to Supabase', detail: 'Persisting editable draft version before approval.' },
];

function StageProgressCard({ title, stages, activeIndex, elapsedSeconds }) {
  return (
    <div className="bg-white border border-[#c8a84b]/40 rounded-2xl p-6 space-y-4 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-block w-3 h-3 rounded-full bg-[#c8a84b] animate-pulse" />
          <h4 className="text-sm font-serif font-semibold text-[#0b253a]">{title}</h4>
        </div>
        <span className="text-[11px] font-mono text-gray-500">{elapsedSeconds}s elapsed</span>
      </div>
      <div className="space-y-2.5">
        {stages.map((stage, idx) => {
          const isDone = idx < activeIndex;
          const isCurrent = idx === activeIndex;
          return (
            <div
              key={stage.label}
              className={`flex items-start gap-3 p-2.5 rounded-lg border text-xs transition-colors ${
                isCurrent
                  ? 'border-[#c8a84b]/50 bg-[#fdfaf3]'
                  : isDone
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-gray-100 bg-gray-50/40 opacity-60'
              }`}
            >
              <span
                className={`mt-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                  isDone
                    ? 'bg-emerald-600 text-white'
                    : isCurrent
                    ? 'bg-[#0b253a] text-[#c8a84b]'
                    : 'bg-gray-200 text-gray-500'
                }`}
              >
                {isDone ? '✓' : idx + 1}
              </span>
              <div>
                <div className={`font-semibold ${isCurrent ? 'text-[#0b253a]' : isDone ? 'text-emerald-800' : 'text-gray-500'}`}>
                  {stage.label}
                </div>
                <div className="text-[11px] text-gray-500">{stage.detail}</div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-gray-400 italic">
        Still working—this typically takes 15–45 seconds depending on LLM latency.
      </p>
    </div>
  );
}

const PHASE_LABELS = {
  introduction: 'Introduction & Consent',
  qualification: 'Qualification & Context',
  behaviour: 'Actual Behaviour',
  pain_points: 'Pain & Consequences',
  alternatives: 'Existing Alternatives & Spend',
  validation: 'Concept / Switching Validation',
  closing: 'Closing Discovery',
};

const METHOD_BADGES = {
  interview: 'bg-[#0b253a] text-white',
  survey: 'bg-blue-50 text-blue-700 border border-blue-200',
  secondary_research: 'bg-amber-50 text-amber-800 border border-amber-200',
  experiment: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  internal_data: 'bg-purple-50 text-purple-700 border border-purple-200',
};

const GAP_CATEGORY_META = {
  VALIDATE: {
    label: 'Validate',
    cls: 'bg-amber-50 text-amber-800 border border-amber-300',
    desc: 'Verify a provisional or estimated finding',
  },
  RESOLVE_CONTRADICTION: {
    label: 'Resolve Contradiction',
    cls: 'bg-orange-50 text-orange-800 border border-orange-300',
    desc: 'Investigate conflicting sources or calculations',
  },
  DISCOVER: {
    label: 'Discover',
    cls: 'bg-slate-100 text-slate-700 border border-slate-300',
    desc: 'Investigate an unknown or unverified topic',
  },
  NO_FURTHER_RESEARCH: {
    label: 'No Further Research',
    cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    desc: 'Sufficiently established for current decision',
  },
};

const EVIDENCE_STATUS_META = {
  ESTABLISHED: {
    label: 'Established',
    cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    cardCls: 'border-emerald-200 bg-emerald-50/30',
  },
  PROVISIONAL: {
    label: 'Provisional',
    cls: 'bg-amber-50 text-amber-800 border border-amber-200',
    cardCls: 'border-amber-200 bg-amber-50/30',
  },
  CONFLICTING: {
    label: 'Conflicting',
    cls: 'bg-orange-50 text-orange-800 border border-orange-300',
    cardCls: 'border-orange-200 bg-orange-50/30',
  },
  UNKNOWN: {
    label: 'Unknown',
    cls: 'bg-red-50 text-red-700 border border-red-200',
    cardCls: 'border-red-200 bg-red-50/20',
  },
};

export default function ResearchPlannerView({
  company,
  geography,
  dossier,
  onBack,
  onHome,
}) {
  const [objective, setObjective] = useState(
    `Understand the most urgent, costly workflow problems facing target customers of ${company || 'this business'} and validate whether they are worth paying to solve.`
  );
  const [decisionToInform, setDecisionToInform] = useState(
    `Which product/service wedge should ${company || 'the team'} prioritize first, and what conditions drive adoption?`
  );
  const [targetAudience, setTargetAudience] = useState(
    'Target buyers and practitioners actively handling this workflow'
  );
  const [researchMode, setResearchMode] = useState('mixed');
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [existingHypothesesText, setExistingHypothesesText] = useState('');

  const [planning, setPlanning] = useState(false);
  const [generatingGuide, setGeneratingGuide] = useState(false);
  const [progressStage, setProgressStage] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!planning && !generatingGuide) {
      setProgressStage(0);
      setElapsedSeconds(0);
      return;
    }
    const maxStage = (planning ? PLANNER_STAGES : GUIDE_STAGES).length - 1;
    const timer = setInterval(() => {
      setElapsedSeconds((s) => {
        const next = s + 1;
        // Advance stage smoothly every ~6s while awaiting backend response
        setProgressStage(Math.min(maxStage, Math.floor(next / 6)));
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [planning, generatingGuide]);

  const [blueprint, setBlueprint] = useState(null);
  const [interviewPlan, setInterviewPlan] = useState(null);
  const [activeTab, setActiveTab] = useState('gaps'); // gaps | hypotheses | evidence | guide | rejected | campaign
  const [evidenceFilter, setEvidenceFilter] = useState('ALL');
  const [campaignName, setCampaignName] = useState(`${company || 'Research'} Customer Workflow Discovery`);
  const [campaignSampleSize, setCampaignSampleSize] = useState(5);
  const [campaignMethod, setCampaignMethod] = useState('ai_phone_interview');
  const [campaignSchedule, setCampaignSchedule] = useState('');
  const [campaignChecklist, setCampaignChecklist] = useState({
    recruitmentMethod: 'manual_pilot',
    eligibilityConfirmed: false,
    consentAndAiDisclosureReady: true,
    recordingPermissionConfigured: true,
    callingScheduleDefined: false,
  });
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [createdCampaign, setCreatedCampaign] = useState(null);

  const handleGenerateBlueprint = async (e) => {
    e?.preventDefault();
    setError('');
    setPlanning(true);
    try {
      const existingHypotheses = existingHypothesesText
        .split('\n')
        .map((line) => line.replace(/^[-•*]\s*/, '').trim())
        .filter(Boolean);

      const compactDossier = dossier
        ? {
            reportId: dossier.reportId,
            audit_status: dossier.audit_status || dossier.credibility?.auditStatus || 'NOT_RUN',
            meta: dossier.meta,
            credibility: dossier.credibility
              ? {
                  auditStatus: dossier.credibility.auditStatus,
                  score: dossier.credibility.score,
                }
              : undefined,
            financialValidation: dossier.financialValidation || null,
            calculationModels: (dossier.calculationModels || []).map((m) => ({
              id: m.id,
              metric: m.metric,
              formula: m.formula,
              result: m.result,
              validated: m.validated,
              sourceIds: m.sourceIds,
            })),
            sources: (dossier.sources || []).map((s) => ({
              id: s.id,
              title: s.title,
              url: s.url,
              tier: s.tier,
              publisher: s.publisher,
              date: s.date,
              publicationDate: s.publicationDate,
              dataDate: s.dataDate,
              snippet: (s.snippet || '').slice(0, 450),
              evidencePassages: (s.evidencePassages || []).slice(0, 4).map((p) => String(p).slice(0, 450)),
            })),
            claims: (dossier.claims || []).map((c) => ({
              id: c.id,
              claimText: c.claimText,
              claimType: c.claimType,
              sourceId: c.sourceId,
              supportingSourceIds: c.supportingSourceIds,
              exactEvidence: c.exactEvidence,
              verificationStatus: c.verificationStatus,
              confidence: c.confidence,
              explanation: c.explanation,
              calculationModelId: c.calculationModelId,
              contradiction: c.contradiction,
              dataDate: c.dataDate,
            })),
            contradictions: (dossier.contradictions || []).map((cf) => ({
              id: cf.id,
              topic: cf.topic,
              claimIds: cf.claimIds || [],
              severity: cf.severity,
              resolutionNote: cf.resolutionNote,
            })),
          }
        : null;

      const res = await authFetch(apiUrl('/api/research-plans'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objective,
          decisionToInform,
          targetAudience,
          geography: geography || 'Global Markets',
          researchMode,
          constraints: { maxInterviewDurationMinutes: Number(durationMinutes) || 15 },
          dossier: compactDossier,
          existingHypotheses,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate Research Blueprint');
      setBlueprint(data);
      setInterviewPlan(null);
      setActiveTab('gaps');
    } catch (err) {
      setError(err.message);
    } finally {
      setPlanning(false);
    }
  };

  const handleGenerateInterview = async () => {
    if (!blueprint) return;
    setError('');
    setGeneratingGuide(true);
    try {
      const res = await authFetch(apiUrl(`/api/research-plans/${blueprint.planId}/generate-interview`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          researchMode,
          durationMinutes: Number(durationMinutes) || 15,
          maxQuestions: 12,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate Interview Plan');
      setInterviewPlan(data);
      setActiveTab('guide');
    } catch (err) {
      setError(err.message);
    } finally {
      setGeneratingGuide(false);
    }
  };

  const handleQuestionTextChange = (idx, nextText) => {
    if (!interviewPlan) return;
    const nextGuide = interviewPlan.interviewGuide.map((q, i) =>
      i === idx ? { ...q, text: nextText } : q
    );
    setInterviewPlan({ ...interviewPlan, interviewGuide: nextGuide });
  };

  const handleRemoveQuestion = (idx) => {
    if (!interviewPlan) return;
    setInterviewPlan({
      ...interviewPlan,
      interviewGuide: interviewPlan.interviewGuide.filter((_, i) => i !== idx),
    });
  };

  const handleSaveAndApprove = async () => {
    if (!interviewPlan) return;
    setError('');
    setApproving(true);
    try {
      // Save latest edits first (creates new draft version if previously approved)
      const patchRes = await authFetch(apiUrl(`/api/interview-plans/${interviewPlan.planId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interviewGuide: interviewPlan.interviewGuide,
          durationMinutes: Number(durationMinutes) || 15,
        }),
      });
      const patched = await patchRes.json();
      if (!patchRes.ok) throw new Error(patched.error || 'Failed to save edits');

      const appRes = await authFetch(apiUrl(`/api/interview-plans/${patched.planId}/approve`), {
        method: 'POST',
      });
      const approved = await appRes.json();
      if (!appRes.ok) throw new Error(approved.error || 'Failed to approve interview plan');
      setInterviewPlan(approved);
      setCreatedCampaign(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setApproving(false);
    }
  };

  const handleCreateCampaign = async (e) => {
    e.preventDefault();
    if (!interviewPlan || interviewPlan.status !== 'approved') return;
    setError('');
    setCreatingCampaign(true);
    try {
      const res = await authFetch(apiUrl('/api/campaigns'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interviewPlanId: interviewPlan.planId,
          name: campaignName,
          targetSegment: targetAudience,
          targetSampleSize: Number(campaignSampleSize) || 5,
          interviewMethod: campaignMethod,
          callingSchedule: campaignSchedule,
          checklist: {
            ...campaignChecklist,
            callingScheduleDefined: campaignChecklist.callingScheduleDefined || Boolean(campaignSchedule.trim()),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create campaign');
      setCreatedCampaign(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreatingCampaign(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fbfaf8] text-[#0b253a]">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <span className="nav-logo cursor-pointer" onClick={onHome}>ConsultIt.</span>
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#8c7233] bg-[#fdfaf3] border border-[#c8a84b]/40 px-2.5 py-1 rounded-full">
            Research Planner &amp; Interview Designer
          </span>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="text-xs font-semibold text-gray-600 hover:text-[#0b253a] px-3 py-1.5 rounded border border-gray-200 bg-white"
        >
          ← Back to Dossier
        </button>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Six Inputs Form */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-gray-200 rounded-2xl p-6 space-y-4">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
                Phase 1 · Six-Input Research Brief
              </div>
              <h2 className="text-xl font-serif text-[#0b253a] mt-1">
                Active Research Planner
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                Connected to {company || 'your dossier'} ({dossier?.sources?.length || 0} secondary sources, {dossier?.claims?.length || 0} audited claims).
              </p>
            </div>

            <form onSubmit={handleGenerateBlueprint} className="space-y-4 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                  Research Objective
                </label>
                <textarea
                  rows={3}
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                  Decision to Inform
                </label>
                <textarea
                  rows={2}
                  value={decisionToInform}
                  onChange={(e) => setDecisionToInform(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                  Target Segment
                </label>
                <input
                  type="text"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Interview Mode
                  </label>
                  <select
                    value={researchMode}
                    onChange={(e) => setResearchMode(e.target.value)}
                    className="w-full border border-gray-200 rounded-lg p-2.5 bg-white outline-none focus:border-[#c8a84b]"
                  >
                    <option value="exploratory">Exploratory</option>
                    <option value="validation">Validation</option>
                    <option value="mixed">Mixed (70/30)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={45}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                  Initial Hypotheses (optional, one per line)
                </label>
                <textarea
                  rows={3}
                  value={existingHypothesesText}
                  onChange={(e) => setExistingHypothesesText(e.target.value)}
                  placeholder="e.g. Verification takes more time than generation"
                  className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                />
              </div>

              <button
                type="submit"
                disabled={planning}
                className="w-full py-2.5 rounded-lg bg-[#0b253a] text-white font-bold hover:bg-[#173b59] disabled:opacity-50"
              >
                {planning ? 'Building Research Blueprint...' : blueprint ? 'Regenerate Research Blueprint' : 'Generate Research Blueprint'}
              </button>
            </form>

            {blueprint && (
              <button
                type="button"
                onClick={handleGenerateInterview}
                disabled={generatingGuide}
                className="w-full py-2.5 rounded-lg bg-[#c8a84b] text-white text-xs font-bold hover:bg-[#b39540] disabled:opacity-50"
              >
                {generatingGuide
                  ? 'Designing & Evaluating Questions...'
                  : interviewPlan
                  ? 'Regenerate Interview Guide'
                  : 'Phase 2: Generate Interview Guide →'}
              </button>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Right: Blueprint & Interview Guide Workspace */}
        <div className="lg:col-span-8 space-y-5">
          {planning && (
            <StageProgressCard
              title="Building Research Blueprint"
              stages={PLANNER_STAGES}
              activeIndex={progressStage}
              elapsedSeconds={elapsedSeconds}
            />
          )}
          {generatingGuide && (
            <StageProgressCard
              title="Designing & Evaluating Interview Guide"
              stages={GUIDE_STAGES}
              activeIndex={progressStage}
              elapsedSeconds={elapsedSeconds}
            />
          )}
          {!blueprint ? (
            !planning && (
              <div className="bg-white border border-dashed border-gray-300 rounded-2xl p-12 text-center space-y-3">
                <span className="material-symbols-outlined text-4xl text-[#c8a84b]">psychology</span>
                <h3 className="text-xl font-serif text-[#0b253a]">Turn Secondary Research into Targeted Interviews</h3>
                <p className="text-xs text-gray-500 max-w-md mx-auto leading-relaxed">
                  Generate a Research Blueprint first to separate what is already known from testable hypotheses and scored information gaps. Then design, evaluate, edit, and freeze your approved interview plan.
                </p>
              </div>
            )
          ) : (
            <div className="space-y-5">
              {/* Tabs */}
              <div className="flex flex-wrap items-center gap-2 bg-white border border-gray-200 p-1.5 rounded-xl">
                {[
                  ['gaps', `Info Gaps (${blueprint.informationGaps.length})`],
                  ['hypotheses', `Hypotheses (${blueprint.hypotheses.length})`],
                  ['evidence', `Evidence (${blueprint.evidenceInventory.length})`],
                  ...(interviewPlan
                    ? [
                        ['guide', `Interview Guide (${interviewPlan.interviewGuide.length})`],
                        ['rejected', `Filtered Out (${interviewPlan.rejectedCandidates?.length || 0})`],
                        ...(interviewPlan.status === 'approved' ? [['campaign', 'Create Campaign (Pilot)']] : []),
                        ...(createdCampaign?.campaignId ? [['recruitment', 'Participant Recruitment']] : []),
                      ]
                    : []),
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      activeTab === key
                        ? 'bg-[#0b253a] text-white'
                        : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Information Gaps Tab */}
              {activeTab === 'gaps' && (
                <div className="space-y-4">
                  {/* Evidence Assessment Summary (replaces simplistic "Already Known") */}
                  <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
                          Secondary Evidence Assessment
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          Claims appearing in a dossier are NOT automatically treated as established truth. Click a category to inspect underlying evidence and sources.
                        </p>
                      </div>
                      {blueprint.evidenceAssessment?.auditStatus && (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-600 uppercase">
                          Audit: {blueprint.evidenceAssessment.auditStatus}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {[
                        ['ESTABLISHED', blueprint.evidenceAssessment?.establishedCount ?? blueprint.evidenceInventory.filter((e) => e.evidenceStatus === 'ESTABLISHED').length],
                        ['PROVISIONAL', blueprint.evidenceAssessment?.provisionalCount ?? blueprint.evidenceInventory.filter((e) => e.evidenceStatus === 'PROVISIONAL').length],
                        ['CONFLICTING', blueprint.evidenceAssessment?.conflictingCount ?? blueprint.evidenceInventory.filter((e) => e.evidenceStatus === 'CONFLICTING').length],
                        ['UNKNOWN', blueprint.evidenceAssessment?.unknownCount ?? blueprint.evidenceInventory.filter((e) => e.evidenceStatus === 'UNKNOWN').length],
                      ].map(([statusKey, count]) => {
                        const meta = EVIDENCE_STATUS_META[statusKey];
                        return (
                          <button
                            key={statusKey}
                            type="button"
                            onClick={() => {
                              setEvidenceFilter(statusKey);
                              setActiveTab('evidence');
                            }}
                            className={`text-left p-3 rounded-lg border transition-all hover:shadow-xs ${meta.cardCls}`}
                          >
                            <div className="text-lg font-serif font-semibold text-[#0b253a]">{count}</div>
                            <div className="text-[9px] font-black uppercase tracking-wider text-gray-600 mt-0.5">
                              {meta.label}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {blueprint.alreadyKnownSummary?.length > 0 && (
                      <div className="pt-2 border-t border-gray-100">
                        <div className="text-[9px] font-black uppercase tracking-widest text-emerald-700 mb-1">
                          Established Findings (Directly Supported — Safe to Skip Re-Asking)
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-xs text-gray-700">
                          {blueprint.alreadyKnownSummary.slice(0, 5).map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {blueprint.informationGaps.map((gap) => {
                    const catMeta = GAP_CATEGORY_META[gap.gapCategory] || GAP_CATEGORY_META.DISCOVER;
                    return (
                      <div key={gap.gapId} className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-black text-[#8c7233] uppercase">{gap.gapId}</span>
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${catMeta.cls}`} title={catMeta.desc}>
                              {catMeta.label}
                            </span>
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${METHOD_BADGES[gap.recommendedMethod] || 'bg-gray-100'}`}>
                              {gap.recommendedMethod.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[9px] font-semibold text-gray-400 uppercase">{gap.gapType}</span>
                          </div>
                          <span className="text-xs font-bold text-[#0b253a]">
                            Priority: {gap.priority}/10
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#0b253a]">{gap.question}</p>
                        <p className="text-xs text-gray-600">{gap.whyItMatters}</p>
                        {gap.reasoning && (
                          <p className="text-[10px] text-gray-500 italic">{gap.reasoning}</p>
                        )}
                        <div className="text-[10px] text-gray-400 flex flex-wrap gap-3 pt-1 border-t border-gray-100">
                          <span>D={gap.scores.decisionRelevance}</span>
                          <span>U={gap.scores.uncertainty}</span>
                          <span>I={gap.scores.impact}</span>
                          <span>A={gap.scores.answerability}</span>
                          {gap.existingEvidenceIds?.length > 0 && (
                            <span className="text-[#8c7233] font-semibold">
                              Evidence: {gap.existingEvidenceIds.join(', ')}
                            </span>
                          )}
                          <span className="italic">P = 0.35D + 0.25U + 0.20I + 0.20A</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Hypotheses Tab */}
              {activeTab === 'hypotheses' && (
                <div className="space-y-3">
                  {blueprint.hypotheses.map((h) => (
                    <div key={h.hypothesisId} className="bg-white border border-gray-200 rounded-xl p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black text-[#8c7233] uppercase">{h.hypothesisId}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 uppercase">
                            {h.status}
                          </span>
                          <span className="text-[10px] text-gray-500 uppercase">
                            {h.validationMethod.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#0b253a]">Importance: {h.importance}/10</span>
                      </div>
                      <p className="text-sm font-medium text-[#0b253a]">{h.statement}</p>
                      <p className="text-xs text-gray-600">{h.rationale}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Evidence Inventory Tab */}
              {activeTab === 'evidence' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {['ALL', 'ESTABLISHED', 'PROVISIONAL', 'CONFLICTING', 'UNKNOWN'].map((statusKey) => (
                      <button
                        key={statusKey}
                        type="button"
                        onClick={() => setEvidenceFilter(statusKey)}
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors ${
                          evidenceFilter === statusKey
                            ? 'bg-[#0b253a] text-white border-[#0b253a]'
                            : 'bg-white text-gray-600 border-gray-200 hover:border-[#c8a84b]'
                        }`}
                      >
                        {statusKey === 'ALL'
                          ? `All (${blueprint.evidenceInventory.length})`
                          : `${EVIDENCE_STATUS_META[statusKey].label} (${blueprint.evidenceInventory.filter((e) => e.evidenceStatus === statusKey).length})`}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
                    {blueprint.evidenceInventory
                      .filter((ev) => evidenceFilter === 'ALL' || ev.evidenceStatus === evidenceFilter)
                      .map((ev) => {
                        const statusMeta = EVIDENCE_STATUS_META[ev.evidenceStatus] || EVIDENCE_STATUS_META.UNKNOWN;
                        return (
                          <div key={ev.evidenceId} className={`bg-white border rounded-xl p-3.5 text-xs space-y-1.5 ${statusMeta.cardCls}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-black text-[#8c7233] uppercase">{ev.evidenceId}</span>
                                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${statusMeta.cls}`}>
                                  {statusMeta.label}
                                </span>
                                <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-600 uppercase">
                                  {ev.evidenceOrigin}
                                </span>
                                {ev.sourceAuthority && ev.sourceAuthority !== 'none' && (
                                  <span className="text-[9px] text-gray-500 uppercase">
                                    {ev.sourceAuthority.replace(/_/g, ' ')}
                                  </span>
                                )}
                              </div>
                              <span className="text-[9.5px] font-bold uppercase text-gray-600">
                                Support: {(ev.claimSupportStatus || 'unknown').replace(/_/g, ' ')}
                              </span>
                            </div>

                            <p className="text-[#0b253a] font-medium">{ev.claim}</p>

                            {ev.exactPassages?.length > 0 && (
                              <blockquote className="text-[11px] text-gray-600 italic pl-2.5 border-l-2 border-[#c8a84b]">
                                “{ev.exactPassages[0]}”
                              </blockquote>
                            )}

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-gray-500">
                              <span>Relevance: <strong>{ev.sourceRelevance || 'none'}</strong></span>
                              <span>Period: <strong>{ev.timePeriod || 'N/A'}</strong></span>
                              {ev.sourceIds?.length > 0 && (
                                <span className="flex flex-wrap gap-1.5">
                                  Sources:
                                  {ev.sourceIds.map((sid) => {
                                    const numericId = Number(String(sid).replace('src-', ''));
                                    const src = (dossier?.sources || []).find((s) => s.id === numericId);
                                    return src?.url ? (
                                      <a
                                        key={sid}
                                        href={src.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-bold text-[#8c7233] hover:underline"
                                      >
                                        [{numericId}] ↗
                                      </a>
                                    ) : (
                                      <span key={sid} className="font-bold text-[#8c7233]">{sid}</span>
                                    );
                                  })}
                                </span>
                              )}
                            </div>

                            {ev.limitations?.length > 0 && (
                              <p className="text-[10px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded px-2 py-1">
                                <strong>Limitation:</strong> {ev.limitations.join(' ')}
                              </p>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Interview Guide Tab */}
              {activeTab === 'guide' && interviewPlan && (
                <div className="space-y-4">
                  <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-serif font-semibold text-[#0b253a]">
                          Interview Plan v{interviewPlan.version} ({interviewPlan.researchMode})
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase ${
                            interviewPlan.status === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {interviewPlan.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {interviewPlan.interviewGuide.length} questions · Est. {Math.round((interviewPlan.estimatedTotalSeconds || 0) / 60)} / {interviewPlan.durationMinutes} min · Consent &amp; AI disclosure enabled
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleSaveAndApprove}
                        disabled={approving || interviewPlan.status === 'approved'}
                        className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {interviewPlan.status === 'approved'
                          ? 'Approved & Frozen ✓'
                          : approving
                          ? 'Approving...'
                          : 'Save & Approve Plan'}
                      </button>
                      {interviewPlan.status === 'approved' && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('campaign')}
                          className="px-4 py-2 rounded-lg bg-[#0b253a] text-white text-xs font-bold hover:bg-[#173b59]"
                        >
                          Configure Pilot Campaign →
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3">
                    {interviewPlan.interviewGuide.map((q, idx) => (
                      <div key={q.questionId} className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black text-[#8c7233] uppercase">
                              Q{idx + 1} · {PHASE_LABELS[q.phase] || q.phase}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-600 uppercase">
                              {q.questionType.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold text-[#0b253a]">
                              Score: {q.priority}/10
                            </span>
                            {interviewPlan.status !== 'approved' && (
                              <button
                                type="button"
                                onClick={() => handleRemoveQuestion(idx)}
                                className="text-[10px] text-red-600 hover:underline"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>

                        <textarea
                          rows={2}
                          value={q.text}
                          disabled={interviewPlan.status === 'approved'}
                          onChange={(e) => handleQuestionTextChange(idx, e.target.value)}
                          className="w-full text-sm text-[#0b253a] border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b] disabled:bg-gray-50"
                        />

                        <div className="text-[10px] text-gray-500 flex flex-wrap gap-x-4 gap-y-1">
                          {q.targetSegment && <span><strong>Segment:</strong> {q.targetSegment}</span>}
                          {q.learningObjectiveId && <span><strong>Objective:</strong> {q.learningObjectiveId}</span>}
                          {q.informationGapIds?.length > 0 && <span><strong>Gaps:</strong> {q.informationGapIds.join(', ')}</span>}
                          {q.expectedEvidence && <span><strong>Expected evidence:</strong> {q.expectedEvidence}</span>}
                          {q.followUpStrategies?.length > 0 && (
                            <span><strong>Follow-ups:</strong> {q.followUpStrategies.join(', ')}</span>
                          )}
                        </div>
                        {q.followUpPrompts?.length > 0 && (
                          <div className="pt-2 border-t border-gray-100 text-[11px] text-gray-600">
                            <span className="text-[9px] font-black uppercase tracking-wider text-[#8c7233] block mb-1">
                              Adaptive Follow-Up Prompts
                            </span>
                            <ul className="list-disc pl-4 space-y-0.5">
                              {q.followUpPrompts.map((fp, fIdx) => (
                                <li key={fIdx}>{fp}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Rejected Candidates Tab */}
              {activeTab === 'rejected' && interviewPlan && (
                <div className="space-y-2.5">
                  {interviewPlan.rejectedCandidates?.length > 0 ? (
                    interviewPlan.rejectedCandidates.map((r, i) => (
                      <div key={i} className="bg-red-50/40 border border-red-200 rounded-xl p-4 text-xs space-y-1">
                        <div className="font-semibold text-red-900">{r.text}</div>
                        <div className="text-[11px] text-red-700">
                          <strong>Rejected:</strong> {r.reason}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="bg-white border border-dashed border-gray-200 rounded-xl p-6 text-center text-xs text-gray-500">
                      No candidate questions triggered rejection rules.
                    </div>
                  )}
                </div>
              )}

              {/* Campaign Creation (Pilot) Tab */}
              {activeTab === 'campaign' && interviewPlan?.status === 'approved' && (
                <div className="bg-white border border-gray-200 rounded-2xl p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-100 pb-4">
                    <div>
                      <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
                        Based on Approved Interview Plan v{interviewPlan.version} ({interviewPlan.planId})
                      </div>
                      <h3 className="text-xl font-serif text-[#0b253a] mt-0.5">
                        Create Research Campaign (Pilot)
                      </h3>
                      <p className="text-xs text-gray-500 mt-1">
                        Configuration only — no calls are placed automatically. For the first pilot, recruit 3–5 consenting participants manually.
                      </p>
                    </div>
                    <span className="text-[9px] font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 uppercase">
                      Manual Pilot Setup
                    </span>
                  </div>

                  <form onSubmit={handleCreateCampaign} className="space-y-4 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                        Campaign Name
                      </label>
                      <input
                        type="text"
                        value={campaignName}
                        onChange={(e) => setCampaignName(e.target.value)}
                        className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                          Target Sample Size
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={campaignSampleSize}
                          onChange={(e) => setCampaignSampleSize(e.target.value)}
                          className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                          Duration (min)
                        </label>
                        <input
                          type="number"
                          value={interviewPlan.durationMinutes}
                          disabled
                          className="w-full border border-gray-200 rounded-lg p-2.5 bg-gray-50 text-gray-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                          Interview Method
                        </label>
                        <select
                          value={campaignMethod}
                          onChange={(e) => setCampaignMethod(e.target.value)}
                          className="w-full border border-gray-200 rounded-lg p-2.5 bg-white outline-none focus:border-[#c8a84b]"
                        >
                          <option value="ai_phone_interview">AI-powered phone interviews</option>
                          <option value="human_led_interview">Human-led interviews</option>
                          <option value="video_interview">Video interviews</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                        Calling / Scheduling Window
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Weekdays 10:00 AM–1:00 PM AEST"
                        value={campaignSchedule}
                        onChange={(e) => setCampaignSchedule(e.target.value)}
                        className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:border-[#c8a84b]"
                      />
                    </div>

                    <div className="p-4 rounded-xl bg-[#fcfbf9] border border-gray-200 space-y-2.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-[#0b253a]">
                        Pre-Launch Campaign Checklist
                      </div>
                      {[
                        ['eligibilityConfirmed', 'Participant eligibility and screening verified'],
                        ['consentAndAiDisclosureReady', 'Consent and AI disclosure confirmed'],
                        ['recordingPermissionConfigured', 'Recording permission & opt-out configured'],
                        ['callingScheduleDefined', 'Calling schedule defined'],
                      ].map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2.5 cursor-pointer text-xs text-gray-700">
                          <input
                            type="checkbox"
                            checked={Boolean(campaignChecklist[key])}
                            onChange={(e) =>
                              setCampaignChecklist((prev) => ({ ...prev, [key]: e.target.checked }))
                            }
                            className="accent-[#0b253a]"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                      <div className="text-[10px] text-gray-500 pt-1 border-t border-gray-200">
                        Recruitment method: <strong>Manual pilot (3–5 consenting participants)</strong> · Frozen Plan: <strong>v{interviewPlan.version}</strong>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={creatingCampaign}
                      className="px-5 py-2.5 rounded-lg bg-[#0b253a] text-white font-bold hover:bg-[#173b59] disabled:opacity-50"
                    >
                      {creatingCampaign ? 'Saving Pilot Campaign...' : 'Save Pilot Campaign Configuration'}
                    </button>
                  </form>

                  {createdCampaign && (
                    <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2">
                      <div className="font-bold">
                        Pilot Campaign Saved ({createdCampaign.campaignId}) — Status: {createdCampaign.status.replace(/_/g, ' ').toUpperCase()}
                      </div>
                      <div>
                        Linked to frozen Interview Plan <strong>v{createdCampaign.interviewPlanVersion}</strong> ({createdCampaign.targetSampleSize} participants, {createdCampaign.durationMinutes} min). No calls have been initiated.
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('recruitment')}
                        className="px-3.5 py-1.5 rounded-lg bg-[#0b253a] text-white text-xs font-bold hover:bg-[#173b59]"
                      >
                        Open Participant Recruitment &amp; Shareable Link →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Participant Recruitment Stage Tab */}
              {activeTab === 'recruitment' && createdCampaign?.campaignId && (
                <ParticipantRecruitmentView
                  campaignId={createdCampaign.campaignId}
                  campaignName={createdCampaign.name}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
