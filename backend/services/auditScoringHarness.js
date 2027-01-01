import { classifyClaimCategory, groupContradictionsByRootCause } from './claimVerificationService.js';

/**
 * Read-only comparison harness evaluating:
 *   1. CURRENT production scoring formula (unchanged in agentEngine.js)
 *   2. PROPOSED root-cause-aware scoring model:
 *        - Counts each unique contradiction root_cause_id ONCE (preserves disputed status on all affected claims)
 *        - Excludes ANALYTICAL_JUDGMENT from the verifiable factual denominator
 *        - Keeps COMPANY_REPORTED distinct from independently verified claims
 */
export function compareAuditScoringModels({
  claims = [],
  sources = [],
  contradictions = [],
  primaryFilingCount = null,
}) {
  const primCount =
    primaryFilingCount ?? (sources || []).filter((s) => s.tier === 'Primary Filing').length;
  const sourcesById = new Map((sources || []).map((s) => [s.id, s]));

  // --- 1. CURRENT PRODUCTION FORMULA (exact mirror of agentEngine.js) ---
  const totalClaims = claims.length;
  const verifiedCount = claims.filter((c) => c.confidence === 'verified').length;
  const partialCount = claims.filter((c) => c.confidence === 'partially_supported').length;
  const estimatedCount = claims.filter((c) => c.confidence === 'estimated').length;
  const disputedCount = claims.filter((c) => c.confidence === 'disputed').length;
  const unsupportedCount = claims.filter((c) => c.confidence === 'unsupported').length;
  const unverifiedCount = claims.filter((c) => c.verificationStatus === 'unverified' && c._batchFailed).length;

  const prodWeight = verifiedCount + partialCount * 0.55;
  const prodDenom = Math.max(1, totalClaims - estimatedCount);
  const prodRatio = totalClaims > 0 ? prodWeight / prodDenom : 0;
  const prodRaw =
    40 +
    prodRatio * 38 +
    Math.min(sources.length, 12) * 1.2 +
    primCount * 4 -
    unsupportedCount * 2.5 -
    unverifiedCount * 2.5 -
    disputedCount * 3;
  const productionScore = Math.min(98, Math.max(20, Math.round(prodRaw)));

  // --- 2. PROPOSED ROOT-CAUSE-AWARE MODEL ---
  const categorized = claims.map((c) => ({
    ...c,
    _category: classifyClaimCategory(c.claimText, c.claimType, sourcesById.get(c.sourceId)),
  }));

  const categoryCounts = {
    FACTUAL: categorized.filter((c) => c._category === 'FACTUAL').length,
    COMPANY_REPORTED: categorized.filter((c) => c._category === 'COMPANY_REPORTED').length,
    ANALYTICAL_JUDGMENT: categorized.filter((c) => c._category === 'ANALYTICAL_JUDGMENT').length,
    ESTIMATE: categorized.filter((c) => c._category === 'ESTIMATE').length,
  };

  // Verifiable factual pool excludes ESTIMATE and ANALYTICAL_JUDGMENT
  const verifiablePool = categorized.filter(
    (c) => c._category === 'FACTUAL' || c._category === 'COMPANY_REPORTED'
  );
  const propVerified = verifiablePool.filter((c) => c.confidence === 'verified').length;
  const propPartial = verifiablePool.filter((c) => c.confidence === 'partially_supported').length;
  const propUnsupported = verifiablePool.filter((c) => c.confidence === 'unsupported').length;

  const groups = groupContradictionsByRootCause(contradictions, claims);
  const uniqueRootCauses = new Map();
  for (const g of groups) {
    const prev = uniqueRootCauses.get(g.root_cause_id);
    if (!prev || (g.severity === 'high' && prev !== 'high')) {
      uniqueRootCauses.set(g.root_cause_id, g.severity);
    }
  }
  const uniqueContradictionPenalty = Array.from(uniqueRootCauses.values()).reduce(
    (sum, sev) => sum + (sev === 'high' ? 6 : sev === 'medium' ? 3 : 1.5),
    0
  );

  const propDenom = Math.max(1, verifiablePool.length);
  const propRatio = (propVerified + propPartial * 0.55) / propDenom;
  const propRaw =
    40 +
    propRatio * 38 +
    Math.min(sources.length, 12) * 1.2 +
    primCount * 4 -
    propUnsupported * 2.5 -
    uniqueContradictionPenalty;
  const proposedScore = Math.min(98, Math.max(20, Math.round(propRaw)));

  return {
    production: {
      rawUnclamped: Number(prodRaw.toFixed(2)),
      score: productionScore,
      verifiableDenominator: prodDenom,
      disputedPenalty: -(disputedCount * 3),
      unsupportedPenalty: -(unsupportedCount * 2.5),
    },
    proposedRootCauseAware: {
      rawUnclamped: Number(propRaw.toFixed(2)),
      score: proposedScore,
      verifiableDenominator: propDenom,
      uniqueRootCauseCount: uniqueRootCauses.size,
      uniqueContradictionPenalty: -Number(uniqueContradictionPenalty.toFixed(2)),
      unsupportedFactualPenalty: -(propUnsupported * 2.5),
      categoryCounts,
    },
    deltaScore: proposedScore - productionScore,
    contradictionGroups: groups,
  };
}
