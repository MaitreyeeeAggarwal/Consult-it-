import { EvidenceItemSchema, EvidenceAssessmentSummarySchema } from './researchPlannerSchemas.js';
import { areMetricsComparable } from '../financialDefinitions.js';

function mapSourceTierToEvidenceType(tier = '') {
  const t = String(tier).toLowerCase();
  if (t.includes('filing')) return 'financial_data';
  if (t.includes('company website')) return 'company_data';
  if (t.includes('industry report')) return 'market_report';
  if (t.includes('news')) return 'news';
  return 'other';
}

export function classifySourceAuthority(tier = '') {
  const t = String(tier).toLowerCase();
  if (t.includes('primary filing') || t.includes('sec') || t.includes('official')) return 'primary_official';
  if (t.includes('industry report') || t.includes('gartner') || t.includes('mckinsey')) return 'institutional_report';
  if (t.includes('news')) return 'reputable_news';
  if (t.includes('company website')) return 'company_disclosed';
  if (t.includes('reference') || t.includes('wikipedia')) return 'reference';
  if (t.includes('web')) return 'web_unverified';
  return 'none';
}

function isPlaceholderEvidence(passage = '') {
  const p = String(passage || '').trim().toLowerCase();
  if (!p || p.length < 12) return true;
  return (
    p.includes('no supporting passage found') ||
    p.includes('modeled estimate / assumption') ||
    p.includes('audit incomplete:') ||
    p.includes('verification batch failed') ||
    p.includes('no full text passage retrieved')
  );
}

function detectBatchFailureClaim(claim) {
  const exp = String(claim?.explanation || '').toLowerCase();
  const ev = String(claim?.exactEvidence || '').toLowerCase();
  return (
    exp.includes('verification batch failed') ||
    ev.includes('audit incomplete:') ||
    ev.includes('verification batch failed')
  );
}

function isNegativeChannelAbsenceClaim(claimText = '') {
  return /\b(no|absent|lack(?:s|ing)?|zero|without|missing)\b[\s\w,-]{0,30}\b(digital presence|online presence|social media|instagram|linkedin|youtube|twitter|website|app|channel)/i.test(
    String(claimText || '')
  );
}

function isMarketWideGeneralizationFromAnecdote(claim) {
  const text = String(claim?.claimText || '').toLowerCase();
  const origin = claim?.evidenceOrigin || 'secondary';
  const type = String(claim?.evidenceType || '').toLowerCase();
  const isSingleInterview =
    type === 'interview' ||
    /\b(one|single|1)\s+(interview|participant|consultant|customer|respondent)\b/.test(text) ||
    /\b(anecdote|participant said|interviewee said)\b/.test(text);
  const generalizesToMarket =
    /\b(entire market|all customers|most companies|industry-wide|market-wide|universally|every firm|the market prefers)\b/.test(
      text
    );
  return (isSingleInterview && generalizesToMarket) || (origin === 'real_primary' && isSingleInterview && generalizesToMarket);
}

function hasTextOverlap(passage = '', corpus = '') {
  const tokenize = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9.%$+-]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
  const pTokens = tokenize(passage);
  if (pTokens.length === 0) return false;
  const cSet = new Set(tokenize(corpus));
  let hits = 0;
  for (const tok of pTokens) {
    if (cSet.has(tok)) hits++;
  }
  return hits / pTokens.length >= 0.4;
}

/**
 * Classifies a single claim + its mapped sources + verification context into
 * strict, deterministic evidence status: ESTABLISHED | PROVISIONAL | CONFLICTING | UNKNOWN.
 *
 * Critical rules:
 * - Existence in the dossier NEVER makes a claim ESTABLISHED.
 * - LLM label "verified" alone NEVER makes a claim ESTABLISHED without traceable passage support.
 * - Synthetic evidence can NEVER be classified as ESTABLISHED or real customer evidence.
 * - Failed verification / timeout -> UNKNOWN (never silently ESTABLISHED).
 * - Material contradiction / failed financial invariant -> CONFLICTING.
 * - Single-source estimate or indirect support -> PROVISIONAL.
 */
export function classifyEvidenceItem({
  claim,
  sourcesById,
  contradictions = [],
  financialValidation = null,
  calculationModelsById = new Map(),
  auditStatus = 'NOT_RUN',
  defaultGeography = '',
}) {
  const limitations = [];
  const sourceIds = Array.from(
    new Set([
      ...(claim.sourceId ? [claim.sourceId] : []),
      ...(Array.isArray(claim.supportingSourceIds) ? claim.supportingSourceIds : []),
    ])
  ).filter((id) => sourcesById.has(id));

  const primarySource = claim.sourceId ? sourcesById.get(claim.sourceId) : (sourceIds[0] ? sourcesById.get(sourceIds[0]) : null);
  const sourceAuthority = primarySource ? classifySourceAuthority(primarySource.tier) : 'none';
  const evidenceType = claim.evidenceTypeOverride || (primarySource ? mapSourceTierToEvidenceType(primarySource.tier) : 'other');
  const evidenceOrigin = claim.evidenceOrigin || 'secondary';

  const rawPassage = String(claim.exactEvidence || '').trim();
  const hasRealPassage = !isPlaceholderEvidence(rawPassage);
  const exactPassages = hasRealPassage ? [rawPassage] : [];

  // Validate passage traceability against retrieved source corpus if source provides snippet/passages
  let passageTraceable = hasRealPassage;
  if (hasRealPassage && primarySource) {
    const corpus = [
      primarySource.title || '',
      primarySource.snippet || '',
      ...(Array.isArray(primarySource.evidencePassages) ? primarySource.evidencePassages : []),
    ].join('\n');
    if (corpus.trim().length > 20 && !claim.calculationModelId) {
      if (!hasTextOverlap(rawPassage, corpus)) {
        passageTraceable = false;
        limitations.push('Quoted passage could not be traced back to the mapped source excerpt.');
      }
    }
  }

  // Check linked contradictions
  const linkedContradiction =
    claim.contradiction?.detected ||
    contradictions.some((cf) => Array.isArray(cf.claimIds) && cf.claimIds.includes(claim.id));

  // Check TAM/SAM/SOM or comparability failures from financialValidation
  const isMarketSizingClaim = /\b(tam|sam|som|addressable market|market share)\b/i.test(claim.claimText || '');
  const hasSizingFailure =
    isMarketSizingClaim &&
    Array.isArray(financialValidation?.checks) &&
    financialValidation.checks.some(
      (chk) => (chk.category === 'sizing' || chk.category === 'comparability') && chk.status === 'failed'
    );
  const hasBlockedComparability =
    isMarketSizingClaim &&
    Array.isArray(financialValidation?.blockedCalculations) &&
    financialValidation.blockedCalculations.length > 0 &&
    /\brevenue\b/i.test(claim.claimText || '') &&
    /\b(booking|gmv|share)\b/i.test(claim.claimText || '');

  // Check deterministic metric comparability guard if claim explicitly compares two metrics
  const revVsBookingsMatch =
    /\brevenue\b/i.test(claim.claimText || '') &&
    /\b(gross bookings|gmv)\b/i.test(claim.claimText || '') &&
    /\bmarket share\b/i.test(claim.claimText || '');
  const directComparabilityFail = revVsBookingsMatch && !areMetricsComparable('revenue', 'gross_bookings').comparable;

  const isBatchFailed = detectBatchFailureClaim(claim) || auditStatus === 'FAILED';
  const isSynthetic = evidenceOrigin === 'synthetic';
  const isNegativeChannel = isNegativeChannelAbsenceClaim(claim.claimText);
  const isAnecdoteGeneralization = isMarketWideGeneralizationFromAnecdote({
    ...claim,
    evidenceOrigin,
    evidenceType,
  });
  const isEstimate =
    claim.claimType === 'estimate' ||
    claim.claimType === 'assumption' ||
    claim.verificationStatus === 'estimate_or_assumption' ||
    claim.confidence === 'estimated' ||
    /\(est\.?\)|\bestimated?\b|\bprojected?\b|\bforecast|\bassum/i.test(claim.claimText || '');

  const linkedModel = claim.calculationModelId ? calculationModelsById.get(claim.calculationModelId) : null;
  const hasValidatedModel = Boolean(linkedModel && linkedModel.validated);

  // Determine claimSupportStatus, sourceRelevance, and evidenceStatus strictly
  let claimSupportStatus = 'missing_verification';
  let sourceRelevance = primarySource ? 'indirect' : 'none';
  let evidenceStatus = 'UNKNOWN';
  let confidence = 'unknown';
  let methodology = linkedModel ? `Calculation model ${linkedModel.id}: ${linkedModel.formula}` : '';

  if (isSynthetic) {
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'unsupported';
    sourceRelevance = 'none';
    confidence = 'unknown';
    limitations.push('Synthetic evidence cannot establish real customer or market facts; use only to propose untested hypotheses.');
  } else if (linkedContradiction || claim.verificationStatus === 'contradicted' || claim.confidence === 'disputed') {
    evidenceStatus = 'CONFLICTING';
    claimSupportStatus = 'contradicted';
    sourceRelevance = primarySource ? 'direct' : 'indirect';
    confidence = 'low';
    limitations.push(
      claim.contradiction?.summary || 'Conflicting evidence detected across retrieved sources or calculations.'
    );
  } else if (hasSizingFailure || hasBlockedComparability || directComparabilityFail) {
    evidenceStatus = 'CONFLICTING';
    claimSupportStatus = 'contradicted';
    sourceRelevance = 'indirect';
    confidence = 'low';
    limitations.push(
      directComparabilityFail
        ? 'Invalid metric comparison: recognized revenue cannot be directly compared with gross bookings/GMV to compute market share.'
        : 'Financial validation flagged a TAM/SAM/SOM hierarchy or comparability failure for this claim.'
    );
  } else if (isBatchFailed) {
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'unverified_due_to_failure';
    sourceRelevance = primarySource ? 'indirect' : 'none';
    confidence = 'unknown';
    limitations.push('Verification failed or timed out before this claim could be audited against retrieved source passages.');
  } else if (isNegativeChannel) {
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'unsupported';
    sourceRelevance = primarySource ? 'indirect' : 'none';
    confidence = 'unknown';
    limitations.push('Not detecting a digital channel during automated crawling does not prove absence of digital presence; verify directly.');
  } else if (isAnecdoteGeneralization) {
    evidenceStatus = 'PROVISIONAL';
    claimSupportStatus = 'partially_supported';
    sourceRelevance = 'indirect';
    confidence = 'low';
    limitations.push('Individual interview anecdote cannot be generalized to an entire market without broader primary corroboration.');
  } else if (claim.verificationStatus === 'unverified' && !claim.confidence) {
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'missing_verification';
    confidence = 'unknown';
    limitations.push('Verification has not been run for this claim.');
  } else if (isEstimate) {
    evidenceStatus = 'PROVISIONAL';
    claimSupportStatus = 'estimate_or_assumption';
    sourceRelevance = primarySource ? 'indirect' : 'none';
    confidence = 'low';
    limitations.push(
      sourceIds.length <= 1
        ? 'Single-source or modeled estimate/assumption; validate before treating as established fact.'
        : 'Modeled estimate/assumption; underlying methodology requires validation.'
    );
  } else if (claim.verificationStatus === 'supported' && passageTraceable && primarySource) {
    const authoritative =
      sourceAuthority === 'primary_official' ||
      sourceAuthority === 'institutional_report' ||
      sourceAuthority === 'company_disclosed' ||
      sourceAuthority === 'reputable_news';

    if (authoritative || hasValidatedModel || sourceIds.length >= 2) {
      evidenceStatus = 'ESTABLISHED';
      claimSupportStatus = 'directly_supported';
      sourceRelevance = 'direct';
      confidence = sourceAuthority === 'primary_official' || sourceIds.length >= 2 || hasValidatedModel ? 'high' : 'medium';
    } else {
      evidenceStatus = 'PROVISIONAL';
      claimSupportStatus = 'directly_supported';
      sourceRelevance = 'indirect';
      confidence = 'medium';
      limitations.push(`Single ${sourceAuthority} source; seek corroboration from an authoritative or primary source.`);
    }
  } else if (claim.verificationStatus === 'partially_supported' && primarySource && passageTraceable) {
    evidenceStatus = 'PROVISIONAL';
    claimSupportStatus = 'partially_supported';
    sourceRelevance = 'indirect';
    confidence = 'medium';
    limitations.push('Source supports qualitative context or part of the claim, but specific figures/scope remain provisional.');
  } else if (claim.confidence === 'verified' && (!primarySource || !passageTraceable)) {
    // Critical anti-hallucination rule: LLM saying "verified" WITHOUT a traceable passage does NOT establish a finding
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'unsupported';
    sourceRelevance = primarySource ? 'tangential' : 'none';
    confidence = 'unknown';
    limitations.push('Claim was labelled verified, but lacks a traceable supporting passage from a relevant source.');
  } else if (claim.confidence === 'unsupported' || claim.verificationStatus === 'unverified') {
    evidenceStatus = 'UNKNOWN';
    claimSupportStatus = 'unsupported';
    sourceRelevance = primarySource ? 'tangential' : 'none';
    confidence = 'unknown';
    limitations.push(
      primarySource
        ? 'Referenced source does not actually substantiate this claim.'
        : 'Insufficient evidence retrieved to establish this claim.'
    );
  } else {
    evidenceStatus = 'PROVISIONAL';
    claimSupportStatus = 'partially_supported';
    sourceRelevance = primarySource ? 'indirect' : 'none';
    confidence = 'low';
    limitations.push('Indirectly supported finding; requires further validation.');
  }

  return EvidenceItemSchema.parse({
    evidenceId: claim.id || 'ev-1',
    claim: claim.claimText,
    sourceIds: sourceIds.map((id) => `src-${id}`),
    exactPassages,
    evidenceType,
    evidenceOrigin,
    evidenceStatus,
    sourceRelevance,
    sourceAuthority,
    claimSupportStatus,
    verificationStatus: claim.verificationStatus || 'missing_verification',
    confidence,
    geography: claim.geography || defaultGeography || '',
    timePeriod: claim.dataDate || primarySource?.dataDate || primarySource?.publicationDate || '',
    methodology,
    calculationModelId: claim.calculationModelId || '',
    limitations,
  });
}

/**
 * Deterministically maps a ConsultIt secondary research dossier into structured
 * EvidenceInventory items + summary counts.
 */
export function mapDossierToEvidenceInventory(dossier = null, geography = '') {
  if (!dossier || typeof dossier !== 'object') return [];

  const sourcesById = new Map((dossier.sources || []).map((s) => [s.id, s]));
  const contradictions = Array.isArray(dossier.contradictions) ? dossier.contradictions : [];
  const financialValidation = dossier.financialValidation || null;
  const calculationModelsById = new Map(
    (dossier.calculationModels || []).map((m) => [m.id, m])
  );
  const auditStatus = dossier.audit_status || dossier.credibility?.auditStatus || 'NOT_RUN';
  const defaultGeo = geography || dossier?.meta?.geography || '';

  const items = [];
  const claims = Array.isArray(dossier.claims) ? dossier.claims : [];

  if (claims.length > 0) {
    for (const claim of claims) {
      const classified = classifyEvidenceItem({
        claim: {
          ...claim,
          id: `ev-${items.length + 1}`,
        },
        sourcesById,
        contradictions,
        financialValidation,
        calculationModelsById,
        auditStatus,
        defaultGeography: defaultGeo,
      });
      items.push(classified);
    }
  } else {
    // No audited claims available -> source metadata alone can NEVER be ESTABLISHED
    for (const src of dossier.sources || []) {
      const authority = classifySourceAuthority(src.tier);
      const passage = src.evidencePassages?.[0] || src.snippet || '';
      const hasPassage = !isPlaceholderEvidence(passage);
      items.push(
        EvidenceItemSchema.parse({
          evidenceId: `ev-${items.length + 1}`,
          claim: src.snippet || src.title,
          sourceIds: [`src-${src.id}`],
          exactPassages: hasPassage ? [passage] : [],
          evidenceType: mapSourceTierToEvidenceType(src.tier),
          evidenceOrigin: 'secondary',
          evidenceStatus: 'PROVISIONAL',
          sourceRelevance: hasPassage ? 'indirect' : 'tangential',
          sourceAuthority: authority,
          claimSupportStatus: 'missing_verification',
          verificationStatus: 'missing_verification',
          confidence: authority === 'primary_official' ? 'medium' : 'low',
          geography: defaultGeo,
          timePeriod: src.dataDate || src.publicationDate || src.date || '',
          methodology: '',
          limitations: ['Secondary source metadata only; claim-level verification has not been executed.'],
        })
      );
    }
  }

  return items;
}

export function buildEvidenceAssessmentSummary(evidenceInventory = [], dossier = null) {
  return EvidenceAssessmentSummarySchema.parse({
    establishedCount: evidenceInventory.filter((e) => e.evidenceStatus === 'ESTABLISHED').length,
    provisionalCount: evidenceInventory.filter((e) => e.evidenceStatus === 'PROVISIONAL').length,
    conflictingCount: evidenceInventory.filter((e) => e.evidenceStatus === 'CONFLICTING').length,
    unknownCount: evidenceInventory.filter((e) => e.evidenceStatus === 'UNKNOWN').length,
    syntheticBlockedCount: evidenceInventory.filter((e) => e.evidenceOrigin === 'synthetic').length,
    auditStatus: dossier?.audit_status || dossier?.credibility?.auditStatus || 'NOT_RUN',
    financialValidationStatus: dossier?.financialValidation?.status || 'not_run',
  });
}

/**
 * Only genuinely ESTABLISHED items may be placed in alreadyKnownSummary.
 * Estimates, provisional, conflicting, synthetic, and unknown claims are strictly excluded.
 */
export function buildEstablishedFindingsSummary(evidenceInventory = []) {
  return evidenceInventory
    .filter(
      (e) =>
        e.evidenceStatus === 'ESTABLISHED' &&
        e.evidenceOrigin !== 'synthetic' &&
        e.claimSupportStatus === 'directly_supported'
    )
    .map((e) => `${e.claim} [${e.evidenceId}]`);
}
