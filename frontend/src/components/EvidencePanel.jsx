import React, { useMemo, useState } from 'react';

export const CONFIDENCE_META = {
  verified: {
    label: 'Verified',
    statusLabel: 'Supported by Source',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotColor: '#16a34a',
    underlineClass: 'border-b border-dashed border-emerald-400/70 hover:bg-emerald-50/50',
  },
  partially_supported: {
    label: 'Partially Supported',
    statusLabel: 'Partially Supported',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotColor: '#d97706',
    underlineClass: 'border-b border-dashed border-amber-400/70 hover:bg-amber-50/50',
  },
  estimated: {
    label: 'Estimated',
    statusLabel: 'Estimate / Assumption',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotColor: '#64748b',
    underlineClass: 'border-b border-dotted border-slate-400/80 hover:bg-slate-50',
  },
  disputed: {
    label: 'Disputed',
    statusLabel: 'Contradicted / Disputed',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-300',
    dotColor: '#ea580c',
    underlineClass: 'border-b border-dashed border-orange-500 hover:bg-orange-50/60',
  },
  unsupported: {
    label: 'Unsupported',
    statusLabel: 'Not Verified by Source',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    dotColor: '#dc2626',
    underlineClass: 'border-b border-dashed border-red-400 hover:bg-red-50/60',
  },
};

export function getConfidenceMeta(confidence) {
  return CONFIDENCE_META[confidence] || CONFIDENCE_META.unsupported;
}

const CLAIM_TYPE_LABELS = {
  numerical: 'Numerical Claim',
  factual: 'Factual Claim',
  estimate: 'Modeled Estimate',
  assumption: 'Assumption',
};

const EVIDENCE_TYPE_LABELS = {
  passage: 'Verbatim Passage',
  table: 'Filing / Table Row',
  data_point: 'Data Point',
  none: 'No Direct Passage',
};

function formatVerificationStatus(status, confidence) {
  switch (status) {
    case 'supported':
      return 'Supported — retrieved source passage directly verifies this claim';
    case 'partially_supported':
      return 'Partially Supported — source confirms context, but part of claim is extrapolated';
    case 'contradicted':
      return 'Contradicted — conflicting evidence detected across credible sources';
    case 'estimate_or_assumption':
      return 'Estimate / Assumption — modeled projection or analytical assumption';
    case 'unverified':
      return 'Unsupported — retrieved source material does not substantiate this claim';
    default:
      return getConfidenceMeta(confidence).statusLabel;
  }
}

export function CredibilityMeter({
  credibility,
  claims = [],
  contradictions = [],
  financialValidation = null,
  onOpenConflicts,
  onOpenMath,
}) {
  const isObj = credibility && typeof credibility === 'object';
  const score = isObj ? credibility.score ?? 85 : Number(credibility) || 85;
  const sourceCount = isObj ? credibility.sourceCount : null;
  const primaryFilingCount = isObj ? credibility.primaryFilingCount : null;
  const estimateCount = isObj ? credibility.estimateCount : null;
  const note = isObj
    ? credibility.methodologyNote
    : 'Aggregated from verified research sources.';

  const hasClaims = claims.length > 0;
  const counts = useMemo(() => {
    if (!hasClaims) return null;
    return {
      verified: claims.filter((c) => c.confidence === 'verified').length,
      partial: claims.filter((c) => c.confidence === 'partially_supported').length,
      estimated: claims.filter((c) => c.confidence === 'estimated').length,
      disputed: claims.filter((c) => c.confidence === 'disputed').length,
      unsupported: claims.filter((c) => c.confidence === 'unsupported').length,
    };
  }, [claims, hasClaims]);

  return (
    <div className="confidence-box">
      <div className="conf-header">
        <span>EVIDENCE &amp; CITATION AUDIT</span>
        <span className="conf-val">{score}%</span>
      </div>
      <div className="conf-track">
        <div className="conf-fill" style={{ width: `${Math.min(100, Math.max(0, score))}%` }}></div>
      </div>
      <p className="conf-desc mb-3">{note}</p>

      {counts ? (
        <div className="space-y-2.5 pt-3 border-t border-gray-100">
          <div className="grid grid-cols-5 gap-1 text-center">
            <div title="Verified claims">
              <div className="text-xs font-bold text-emerald-700">{counts.verified}</div>
              <div className="text-[8px] uppercase text-gray-400 font-bold">Verified</div>
            </div>
            <div title="Partially supported claims">
              <div className="text-xs font-bold text-amber-700">{counts.partial}</div>
              <div className="text-[8px] uppercase text-gray-400 font-bold">Partial</div>
            </div>
            <div title="Estimates & assumptions">
              <div className="text-xs font-bold text-slate-600">{counts.estimated}</div>
              <div className="text-[8px] uppercase text-gray-400 font-bold">Est.</div>
            </div>
            <div title="Disputed / contradicted claims">
              <div className="text-xs font-bold text-orange-600">{counts.disputed}</div>
              <div className="text-[8px] uppercase text-gray-400 font-bold">Disputed</div>
            </div>
            <div title="Unsupported claims">
              <div className="text-xs font-bold text-red-600">{counts.unsupported}</div>
              <div className="text-[8px] uppercase text-gray-400 font-bold">Unsupp.</div>
            </div>
          </div>

          {isObj && (credibility.totalBatches > 0 || credibility.unverifiedCount > 0 || credibility.auditStatus) && (
            <div className="px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-100 text-[9.5px] text-gray-600 flex flex-wrap justify-between gap-x-2 gap-y-0.5">
              <span>Extracted: <strong>{credibility.extractedClaimsCount ?? claims.length}</strong></span>
              <span>Unverified: <strong className={credibility.unverifiedCount > 0 ? 'text-red-600' : ''}>{credibility.unverifiedCount ?? 0}</strong></span>
              <span>
                Batches: <strong className={credibility.failedBatches > 0 ? 'text-red-600' : 'text-emerald-700'}>
                  {credibility.succeededBatches ?? 0}/{credibility.totalBatches ?? 0}
                </strong>
                {credibility.failedBatches > 0 ? ` (${credibility.failedBatches} failed)` : ''}
              </span>
            </div>
          )}
        </div>
      ) : (
        isObj && (
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-gray-100 text-center">
            <div>
              <div className="text-sm font-bold text-[#0b253a]">{sourceCount ?? 0}</div>
              <div className="text-[9px] uppercase text-gray-400 font-bold">Sources</div>
            </div>
            <div>
              <div className="text-sm font-bold text-[#8c7233]">{primaryFilingCount ?? 0}</div>
              <div className="text-[9px] uppercase text-gray-400 font-bold">Filings</div>
            </div>
            <div>
              <div className="text-sm font-bold text-gray-600">{estimateCount ?? 0}</div>
              <div className="text-[9px] uppercase text-gray-400 font-bold">Estimates</div>
            </div>
          </div>
        )
      )}

      {financialValidation && (
        <button
          type="button"
          onClick={onOpenMath}
          className={`mt-3 w-full flex items-center justify-between px-3 py-2 rounded-lg border transition-colors text-[11px] font-semibold ${
            financialValidation.status === 'passed'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'
              : financialValidation.status === 'passed_with_warnings'
              ? 'bg-amber-50/70 border-amber-200 text-amber-800 hover:bg-amber-100/70'
              : 'bg-red-50/70 border-red-200 text-red-800 hover:bg-red-100/70'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-sm">calculate</span>
            Math Validation: {financialValidation.passedCount}/{financialValidation.totalChecks} Checks
          </span>
          <span className="text-[10px] underline">Models →</span>
        </button>
      )}

      {contradictions.length > 0 && (
        <button
          type="button"
          onClick={onOpenConflicts}
          className="mt-3 w-full flex items-center justify-between px-3 py-2 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 hover:bg-orange-100 transition-colors text-[11px] font-semibold"
        >
          <span className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-sm">compare</span>
            {contradictions.length} Source Contradiction{contradictions.length > 1 ? 's' : ''} Detected
          </span>
          <span className="text-[10px] underline">Inspect →</span>
        </button>
      )}
    </div>
  );
}

function EvidenceInspectorCard({
  selectedClaim,
  selectedSource,
  claims = [],
  sources = [],
  contradictions = [],
  calculationModels = [],
  matchingClaimIdsForCitation = [],
  onSelectClaim,
  onSelectSource,
}) {
  const sourcesById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  // Case 1: A claim is selected
  if (selectedClaim) {
    const meta = getConfidenceMeta(selectedClaim.confidence);
    const primarySource = selectedClaim.sourceId ? sourcesById.get(selectedClaim.sourceId) : null;
    const pubDate = primarySource?.publicationDate || primarySource?.date || 'Not disclosed';
    const dataDate = selectedClaim.dataDate || primarySource?.dataDate || 'Not specified';

    const linkedConflict =
      selectedClaim.contradiction?.detected
        ? selectedClaim.contradiction
        : contradictions.find((c) => c.claimIds?.includes(selectedClaim.id));

    const conflictSource = linkedConflict?.conflictingSourceId
      ? sourcesById.get(linkedConflict.conflictingSourceId)
      : linkedConflict?.sourceB
      ? sourcesById.get(
          linkedConflict.sourceA?.sourceId === selectedClaim.sourceId
            ? linkedConflict.sourceB?.sourceId
            : linkedConflict.sourceA?.sourceId
        )
      : null;

    const currentIdx = claims.findIndex((c) => c.id === selectedClaim.id);
    const citationMatchIdx = matchingClaimIdsForCitation.indexOf(selectedClaim.id);
    const linkedCalcModel = selectedClaim.calculationModelId
      ? calculationModels.find((m) => m.id === selectedClaim.calculationModelId)
      : null;

    return (
      <div className="space-y-4">
        {/* Claim cycling bar when multiple claims share a clicked citation */}
        {matchingClaimIdsForCitation.length > 1 && citationMatchIdx !== -1 && (
          <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#fdfaf3] border border-[#c8a84b]/40 text-[10px] font-semibold text-[#8c7233]">
            <span>
              Claim {citationMatchIdx + 1} of {matchingClaimIdsForCitation.length} citing [{selectedClaim.sourceId}]
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const prev =
                    matchingClaimIdsForCitation[
                      (citationMatchIdx - 1 + matchingClaimIdsForCitation.length) %
                        matchingClaimIdsForCitation.length
                    ];
                  onSelectClaim(prev);
                }}
                className="px-1.5 py-0.5 rounded bg-white border border-[#c8a84b]/40 hover:bg-[#c8a84b] hover:text-white"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => {
                  const next =
                    matchingClaimIdsForCitation[(citationMatchIdx + 1) % matchingClaimIdsForCitation.length];
                  onSelectClaim(next);
                }}
                className="px-1.5 py-0.5 rounded bg-white border border-[#c8a84b]/40 hover:bg-[#c8a84b] hover:text-white"
              >
                Next
              </button>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-4 shadow-xs min-w-0 overflow-hidden">
          {/* 1. Original Claim */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-gray-400">
                1. Original Claim
              </span>
              <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-600 uppercase">
                {CLAIM_TYPE_LABELS[selectedClaim.claimType] || 'Claim'}
              </span>
            </div>
            <p className="text-xs font-medium text-[#0b253a] leading-relaxed bg-[#fcfbf9] p-3 rounded-lg border border-gray-100">
              “{selectedClaim.claimText}”
            </p>
            {selectedClaim.sectionTitle && (
              <p className="text-[10px] text-gray-400 mt-1 truncate" title={selectedClaim.sectionTitle}>
                Exhibit {selectedClaim.sectionIndex + 1}: {selectedClaim.sectionTitle}
              </p>
            )}
          </div>

          {/* 2. Supporting Source */}
          <div className="pt-3 border-t border-gray-100">
            <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
              2. Supporting Source
            </div>
            {primarySource ? (
              <div className="p-2.5 rounded-lg bg-[#fdfaf3] border border-[#c8a84b]/30 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-black text-[#8c7233]">
                    Source [{primarySource.id}]
                  </span>
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#0b253a] text-white uppercase">
                    {primarySource.tier}
                  </span>
                </div>
                {primarySource.url ? (
                  <a
                    href={primarySource.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-semibold text-[#0b253a] hover:text-[#c8a84b] underline underline-offset-2 block leading-snug"
                  >
                    {primarySource.title} ↗
                  </a>
                ) : (
                  <div className="text-xs font-semibold text-[#0b253a] leading-snug">
                    {primarySource.title}
                  </div>
                )}
                <div className="text-[11px] text-gray-500">
                  Publisher: <strong className="text-gray-700">{primarySource.publisher || 'Web Source'}</strong>
                </div>
                {selectedClaim.supportingSourceIds?.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <span className="text-[10px] text-gray-400">Also mapped:</span>
                    {selectedClaim.supportingSourceIds
                      .filter((id) => id !== primarySource.id)
                      .map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onSelectSource?.(id)}
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-[#8c7233] hover:border-[#c8a84b]"
                        >
                          [{id}]
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-200 text-[11px] text-gray-500 italic">
                No external supporting source mapped to this claim.
              </div>
            )}
          </div>

          {/* 3. Exact Supporting Passage */}
          <div className="pt-3 border-t border-gray-100">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-gray-400">
                3. Exact Supporting Passage
              </span>
              <span className="text-[9px] font-semibold text-[#8c7233]">
                {EVIDENCE_TYPE_LABELS[selectedClaim.evidenceType] || 'Passage'}
              </span>
            </div>
            <blockquote className="text-[11px] text-gray-700 leading-relaxed pl-3 border-l-2 border-[#c8a84b] bg-gray-50/70 p-2.5 rounded-r-lg">
              {selectedClaim.exactEvidence || 'No supporting passage found in retrieved sources.'}
            </blockquote>
          </div>

          {/* 4. Publication and Data Dates */}
          <div className="pt-3 border-t border-gray-100">
            <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
              4. Publication &amp; Data Dates
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded-lg bg-gray-50 border border-gray-100">
                <div className="text-[9px] uppercase font-bold text-gray-400">Publication Date</div>
                <div className="text-[11px] font-semibold text-[#0b253a] mt-0.5">{pubDate}</div>
              </div>
              <div className="p-2 rounded-lg bg-gray-50 border border-gray-100">
                <div className="text-[9px] uppercase font-bold text-gray-400">Data Date / Period</div>
                <div className="text-[11px] font-semibold text-[#0b253a] mt-0.5">{dataDate}</div>
              </div>
            </div>
          </div>

          {/* 5. Verification Status */}
          <div className="pt-3 border-t border-gray-100">
            <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
              5. Verification Status
            </div>
            <div className="text-[11px] font-medium text-[#0b253a] bg-gray-50/80 p-2.5 rounded-lg border border-gray-100">
              {formatVerificationStatus(selectedClaim.verificationStatus, selectedClaim.confidence)}
            </div>
          </div>

          {/* 6. Confidence and Explanation */}
          <div className="pt-3 border-t border-gray-100">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-gray-400">
                6. Confidence &amp; Explanation
              </span>
              <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${meta.badgeClass}`}>
                {meta.label}
              </span>
            </div>
            <p className="text-[11px] text-gray-600 leading-relaxed">
              {selectedClaim.explanation}
            </p>

            {(primarySource && (selectedClaim.confidence === 'unsupported' || selectedClaim.confidence === 'partially_supported')) && (
              <p className="mt-2 text-[10px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded p-2">
                <strong>Audit Note:</strong> Source credibility does not automatically mean the claim is fully supported—verification requires the specific figure or fact to be backed by the retrieved passage.
              </p>
            )}

            {linkedCalcModel && (
              <div className="mt-2.5 p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-200 space-y-1">
                <div className="text-[9px] font-black uppercase tracking-wider text-emerald-800 flex items-center justify-between">
                  <span>Calculation Model ({linkedCalcModel.id})</span>
                  <span>Validated</span>
                </div>
                <div className="text-[10px] font-mono text-[#0b253a]">
                  {linkedCalcModel.formula} = <strong>{linkedCalcModel.result}</strong>
                </div>
                {linkedCalcModel.inputs && Object.keys(linkedCalcModel.inputs).length > 0 && (
                  <div className="text-[10px] text-gray-600">
                    Inputs: {Object.entries(linkedCalcModel.inputs).map(([k, v]) => `${k}=${v}`).join(', ')}
                  </div>
                )}
              </div>
            )}

            {linkedConflict && (
              <div className="mt-3 p-2.5 rounded-lg bg-orange-50 border border-orange-200 space-y-1.5">
                <div className="text-[9px] font-black uppercase tracking-wider text-orange-800 flex items-center gap-1">
                  <span className="material-symbols-outlined text-xs">warning</span>
                  Contradiction Detected
                </div>
                {conflictSource && (
                  <div className="text-[10px] font-semibold text-orange-900">
                    Conflicting Source [{conflictSource.id}]: {conflictSource.publisher}
                    {conflictSource.publicationDate ? ` (${conflictSource.publicationDate})` : ''}
                  </div>
                )}
                {(linkedConflict.conflictingPassage || linkedConflict.sourceB?.passage) && (
                  <p className="text-[10px] text-orange-900/90 italic border-l-2 border-orange-400 pl-2">
                    “{linkedConflict.conflictingPassage || linkedConflict.sourceB?.passage}”
                  </p>
                )}
                <p className="text-[10px] text-orange-800">
                  {linkedConflict.summary || linkedConflict.resolutionNote}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Prev / Next Claim Navigator */}
        {claims.length > 1 && currentIdx !== -1 && (
          <div className="flex items-center justify-between text-[11px] text-gray-500 pt-1">
            <button
              type="button"
              onClick={() => {
                const prevClaim = claims[(currentIdx - 1 + claims.length) % claims.length];
                onSelectClaim(prevClaim.id);
              }}
              className="hover:text-[#0b253a] font-semibold"
            >
              ← Prev Claim
            </button>
            <span className="text-[10px] text-gray-400">
              Claim {currentIdx + 1} of {claims.length}
            </span>
            <button
              type="button"
              onClick={() => {
                const nextClaim = claims[(currentIdx + 1) % claims.length];
                onSelectClaim(nextClaim.id);
              }}
              className="hover:text-[#8c7233] font-semibold"
            >
              Next Claim →
            </button>
          </div>
        )}
      </div>
    );
  }

  // Case 2: A source citation [n] was clicked that has no mapped claim
  if (selectedSource) {
    const pubDate = selectedSource.publicationDate || selectedSource.date || 'Not disclosed';
    const dataDate = selectedSource.dataDate || 'Not specified';
    const passage =
      selectedSource.evidencePassages?.[0] ||
      selectedSource.snippet ||
      'No full passage excerpt captured for this source.';

    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-3.5 shadow-xs">
        <div>
          <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
            1. Original Claim
          </div>
          <p className="text-xs text-gray-500 italic bg-gray-50 p-2.5 rounded-lg border border-gray-100">
            No specific claim is mapped to Source [{selectedSource.id}]. Click an audited claim pill below any exhibit to inspect claim-level verification.
          </p>
        </div>

        <div className="pt-2.5 border-t border-gray-100">
          <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
            2. Supporting Source
          </div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[10px] font-black text-[#8c7233]">[{selectedSource.id}]</span>
            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#0b253a] text-white uppercase">
              {selectedSource.tier}
            </span>
          </div>
          {selectedSource.url ? (
            <a
              href={selectedSource.url}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-[#0b253a] hover:text-[#c8a84b] underline block"
            >
              {selectedSource.title} ↗
            </a>
          ) : (
            <div className="text-xs font-semibold text-[#0b253a]">{selectedSource.title}</div>
          )}
          <div className="text-[11px] text-gray-500 mt-0.5">{selectedSource.publisher}</div>
        </div>

        <div className="pt-2.5 border-t border-gray-100">
          <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
            3. Retrieved Source Passage
          </div>
          <blockquote className="text-[11px] text-gray-700 leading-relaxed pl-3 border-l-2 border-[#c8a84b] bg-gray-50/70 p-2.5 rounded-r-lg">
            {passage}
          </blockquote>
        </div>

        <div className="pt-2.5 border-t border-gray-100 grid grid-cols-2 gap-2">
          <div className="p-2 rounded-lg bg-gray-50 border border-gray-100">
            <div className="text-[9px] uppercase font-bold text-gray-400">4. Publication Date</div>
            <div className="text-[11px] font-semibold text-[#0b253a] mt-0.5">{pubDate}</div>
          </div>
          <div className="p-2 rounded-lg bg-gray-50 border border-gray-100">
            <div className="text-[9px] uppercase font-bold text-gray-400">Data Date</div>
            <div className="text-[11px] font-semibold text-[#0b253a] mt-0.5">{dataDate}</div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-gray-100">
          <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
            5. Verification Status &amp; 6. Confidence
          </div>
          <p className="text-[11px] text-gray-600">
            Source metadata verified. Select a specific claim in the report to inspect claim-to-source entailment.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-dashed border-gray-200 bg-[#fcfbf9] p-5 text-center space-y-2">
      <span className="material-symbols-outlined text-2xl text-[#c8a84b]">fact_check</span>
      <div className="text-xs font-semibold text-[#0b253a]">Click Any Claim or Citation</div>
      <p className="text-[11px] text-gray-500 leading-relaxed">
        Select any underlined claim, exhibit claim pill, or inline <code className="text-[#8c7233] font-bold">[n]</code> citation in the report to inspect the supporting source, exact passage, dates, and verification confidence.
      </p>
    </div>
  );
}

export default function EvidencePanel({
  credibility,
  sources = [],
  claims = [],
  contradictions = [],
  calculationModels = [],
  financialValidation = null,
  activeSectionIndex = 0,
  selectedClaimId,
  highlightedSourceId,
  matchingClaimIdsForCitation = [],
  activeTab,
  onTabChange,
  onSelectClaim,
  onSelectSource,
}) {
  const [claimFilter, setClaimFilter] = useState('all');

  const selectedClaim = useMemo(
    () => claims.find((c) => c.id === selectedClaimId) || null,
    [claims, selectedClaimId]
  );

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === highlightedSourceId) || null,
    [sources, highlightedSourceId]
  );

  const filteredClaims = useMemo(() => {
    let list = claims;
    if (claimFilter === 'exhibit') {
      list = list.filter((c) => c.sectionIndex === activeSectionIndex);
    } else if (claimFilter !== 'all') {
      list = list.filter((c) => c.confidence === claimFilter);
    }
    return list;
  }, [claims, claimFilter, activeSectionIndex]);

  const sourcesById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  return (
    <div className="space-y-5">
      <CredibilityMeter
        credibility={credibility}
        claims={claims}
        contradictions={contradictions}
        financialValidation={financialValidation}
        onOpenConflicts={() => onTabChange('conflicts')}
        onOpenMath={() => onTabChange('math')}
      />

      {/* Segmented Navigation Tabs */}
      <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[#f4f3f0] text-[9.5px] font-bold">
        {[
          { id: 'evidence', label: 'Evidence' },
          { id: 'claims', label: `Claims (${claims.length})` },
          { id: 'sources', label: `Sources (${sources.length})` },
          { id: 'math', label: `Math (${calculationModels.length})` },
          { id: 'conflicts', label: `Confl. (${contradictions.length})` },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`py-1.5 px-1 rounded-md transition-all truncate ${
                active
                  ? 'bg-white text-[#0b253a] shadow-xs'
                  : 'text-gray-500 hover:text-[#0b253a]'
              }`}
              title={tab.label}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Evidence Inspector */}
      {activeTab === 'evidence' && (
        <EvidenceInspectorCard
          selectedClaim={selectedClaim}
          selectedSource={selectedSource}
          claims={claims}
          sources={sources}
          contradictions={contradictions}
          calculationModels={calculationModels}
          matchingClaimIdsForCitation={matchingClaimIdsForCitation}
          onSelectClaim={onSelectClaim}
          onSelectSource={onSelectSource}
        />
      )}

      {/* Tab 2: All Claims List */}
      {activeTab === 'claims' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {[
              ['all', 'All'],
              ['exhibit', 'This Exhibit'],
              ['verified', 'Verified'],
              ['partially_supported', 'Partial'],
              ['estimated', 'Est.'],
              ['disputed', 'Disputed'],
              ['unsupported', 'Unsupp.'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setClaimFilter(key)}
                className={`px-2 py-0.5 rounded-full text-[9px] font-bold border transition-colors ${
                  claimFilter === key
                    ? 'bg-[#0b253a] text-white border-[#0b253a]'
                    : 'bg-white text-gray-500 border-gray-200 hover:border-[#c8a84b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredClaims.length > 0 ? (
            <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
              {filteredClaims.map((claim) => {
                const meta = getConfidenceMeta(claim.confidence);
                const isSelected = claim.id === selectedClaimId;
                return (
                  <button
                    key={claim.id}
                    type="button"
                    onClick={() => onSelectClaim(claim.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-all ${
                      isSelected
                        ? 'border-[#c8a84b] bg-[#fdfaf3] shadow-xs'
                        : 'border-gray-100 bg-white hover:border-[#c8a84b]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[9px] font-bold text-gray-400 uppercase">
                        Exhibit {claim.sectionIndex + 1}
                        {claim.sourceId ? ` · [${claim.sourceId}]` : ''}
                      </span>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#0b253a] leading-snug line-clamp-3">
                      {claim.claimText}
                    </p>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic py-4 text-center">
              No claims match the selected filter.
            </p>
          )}
        </div>
      )}

      {/* Tab 3: Verified Sources List */}
      {activeTab === 'sources' && (
        <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
          {sources.length > 0 ? (
            sources.map((s, i) => {
              const id = s.id || i + 1;
              const isHighlighted = highlightedSourceId === id;
              const tier = s.tier || s.type || 'Web Research';
              const isPrimary = tier === 'Primary Filing';
              const pubDate = s.publicationDate || s.date || 'Not disclosed';
              const mappedClaimsCount = claims.filter(
                (c) => c.sourceId === id || c.supportingSourceIds?.includes(id)
              ).length;

              return (
                <div
                  key={id}
                  id={`source-card-${id}`}
                  onClick={() => onSelectSource?.(id)}
                  className={`p-3 rounded-lg border transition-all cursor-pointer ${
                    isHighlighted
                      ? 'border-[#c8a84b] bg-[#fdfaf3] shadow-sm'
                      : 'border-gray-100 bg-white hover:border-[#c8a84b]/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <span className="text-[10px] font-black text-[#8c7233]">[{id}]</span>
                    <span
                      className={`text-[9px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                        isPrimary
                          ? 'bg-[#c8a84b] text-white'
                          : tier === 'Industry Report'
                          ? 'bg-[#0b253a] text-white'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {tier}
                    </span>
                  </div>
                  {s.url ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-xs font-semibold text-[#0b253a] hover:text-[#c8a84b] underline-offset-2 hover:underline block leading-snug"
                    >
                      {s.title}
                    </a>
                  ) : (
                    <h5 className="text-xs font-semibold text-[#0b253a] leading-snug">{s.title}</h5>
                  )}
                  <p className="text-[10px] text-gray-500 mt-1">
                    {s.publisher || 'Web Source'} · Pub: {pubDate}
                    {s.dataDate ? ` · Data: ${s.dataDate}` : ''}
                  </p>
                  {s.snippet && (
                    <p className="text-[10px] text-gray-500 mt-1.5 line-clamp-2 italic">
                      “{s.snippet}”
                    </p>
                  )}
                  {mappedClaimsCount > 0 && (
                    <div className="mt-1.5 text-[9px] font-bold text-[#8c7233]">
                      {mappedClaimsCount} mapped claim{mappedClaimsCount > 1 ? 's' : ''} →
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <p className="text-xs text-gray-400">No external source URLs recorded for this briefing.</p>
          )}
        </div>
      )}

      {/* Tab 4: Calculation Models & Financial Validation */}
      {activeTab === 'math' && (
        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
          {financialValidation && (
            <div className="p-3 rounded-xl border border-gray-200 bg-[#fcfbf9] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-[#0b253a]">
                  Independent Validation ({financialValidation.baseCurrency || 'USD'})
                </span>
                <span
                  className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${
                    financialValidation.status === 'passed'
                      ? 'bg-emerald-50 text-emerald-700'
                      : financialValidation.status === 'passed_with_warnings'
                      ? 'bg-amber-50 text-amber-800'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {financialValidation.status.replace(/_/g, ' ')}
                </span>
              </div>
              {financialValidation.blockedCalculations?.length > 0 && (
                <div className="p-2 rounded bg-orange-50 border border-orange-200 text-[10px] text-orange-900">
                  <strong>Comparability Guards:</strong> {financialValidation.blockedCalculations.join(' ')}
                </div>
              )}
              <div className="space-y-1.5">
                {(financialValidation.checks || []).map((chk) => (
                  <div key={chk.id} className="p-2 rounded bg-white border border-gray-100 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0b253a]">{chk.name}</span>
                      <span
                        className={`font-bold uppercase text-[8.5px] px-1.5 py-0.5 rounded ${
                          chk.status === 'passed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : chk.status === 'warning'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                    <p className="text-gray-500 mt-0.5">{chk.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="text-[10px] font-black uppercase tracking-widest text-gray-400">
              Deterministic Calculation Models ({calculationModels.length})
            </div>
            {calculationModels.length > 0 ? (
              calculationModels.map((m) => (
                <div key={m.id} className="p-3 rounded-lg border border-gray-100 bg-white space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#0b253a]">{m.label || m.metric}</span>
                    <span className="text-[10px] font-bold text-emerald-700">{m.result}</span>
                  </div>
                  <div className="text-[10px] font-mono text-gray-600 bg-gray-50 px-2 py-1 rounded">
                    {m.formula}
                  </div>
                  <div className="flex items-center justify-between text-[9.5px] text-gray-400">
                    <span>Period: {m.period || 'N/A'}</span>
                    <span>
                      {m.sourceIds?.length ? `Sources: ${m.sourceIds.map((id) => `[${id}]`).join(' ')}` : 'Modeled'}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-gray-400 italic">No quantitative calculation models recorded.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 5: Contradictions Detection */}
      {activeTab === 'conflicts' && (
        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
          {contradictions.length > 0 ? (
            contradictions.map((conf) => {
              const srcA = sourcesById.get(conf.sourceA?.sourceId);
              const srcB = sourcesById.get(conf.sourceB?.sourceId);
              return (
                <div
                  key={conf.id}
                  className="p-3.5 rounded-xl border border-orange-200 bg-orange-50/40 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-xs font-semibold text-[#0b253a]">{conf.topic}</h5>
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-orange-100 text-orange-800 uppercase">
                      {conf.severity || 'medium'}
                    </span>
                  </div>

                  <div className="space-y-1.5 text-[11px]">
                    <div className="p-2 rounded bg-white border border-gray-200">
                      <div className="font-bold text-[#0b253a] text-[10px]">
                        [{conf.sourceA?.sourceId}] {srcA?.publisher || 'Source A'}: {conf.sourceA?.claimOrValue}
                      </div>
                      {conf.sourceA?.passage && (
                        <p className="text-gray-600 italic mt-0.5 text-[10px]">“{conf.sourceA.passage}”</p>
                      )}
                    </div>
                    <div className="p-2 rounded bg-white border border-gray-200">
                      <div className="font-bold text-[#0b253a] text-[10px]">
                        [{conf.sourceB?.sourceId}] {srcB?.publisher || 'Source B'}: {conf.sourceB?.claimOrValue}
                      </div>
                      {conf.sourceB?.passage && (
                        <p className="text-gray-600 italic mt-0.5 text-[10px]">“{conf.sourceB.passage}”</p>
                      )}
                    </div>
                  </div>

                  {conf.resolutionNote && (
                    <p className="text-[10px] text-orange-900 leading-relaxed">{conf.resolutionNote}</p>
                  )}

                  {conf.claimIds?.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectClaim(conf.claimIds[0])}
                      className="text-[10px] font-bold text-[#8c7233] hover:underline"
                    >
                      Inspect Disputed Claim →
                    </button>
                  )}
                </div>
              );
            })
          ) : (
            <div className="p-4 rounded-xl border border-dashed border-gray-200 text-center text-[11px] text-gray-500">
              No conflicting figures or contradictions detected across retrieved sources.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
