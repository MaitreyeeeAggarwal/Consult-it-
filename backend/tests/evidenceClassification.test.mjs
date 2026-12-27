import assert from 'node:assert/strict';
import {
  classifyEvidenceItem,
  mapDossierToEvidenceInventory,
  buildEstablishedFindingsSummary,
  buildEvidenceAssessmentSummary,
} from '../services/researchPlanner/evidenceMapper.js';
import { enforceGapClassificationGuardrails } from '../services/researchPlanner/informationGapDetector.js';
import { detectLeadingOrDuplicateIssue } from '../services/interviewDesigner/questionEvaluator.js';

const sourcesById = new Map([
  [
    1,
    {
      id: 1,
      title: 'Form 10-K Annual Report FY2025',
      tier: 'Primary Filing',
      publisher: 'U.S. SEC EDGAR',
      dataDate: 'FY2025',
      snippet: 'Total revenue for fiscal year 2025 was $130.5 billion, with operating income of $81.5 billion.',
      evidencePassages: [
        'Total revenue for fiscal year 2025 was $130.5 billion, with operating income of $81.5 billion.',
      ],
    },
  ],
  [
    2,
    {
      id: 2,
      title: 'Analyst Market Outlook 2028',
      tier: 'Industry Report',
      publisher: 'Gartner Research',
      dataDate: '2025-2028',
      snippet: 'Global market spend is estimated at $420 billion by 2028, growing at 29% CAGR.',
      evidencePassages: [
        'Global market spend is estimated at $420 billion by 2028, growing at 29% CAGR.',
      ],
    },
  ],
  [
    3,
    {
      id: 3,
      title: 'Industry News Briefing',
      tier: 'News',
      publisher: 'Reuters',
      dataDate: '2025',
      snippet: 'Rival analysts estimate custom ASICs will capture 35-40% of inference volume by 2028.',
      evidencePassages: [
        'Rival analysts estimate custom ASICs will capture 35-40% of inference volume by 2028.',
      ],
    },
  ],
  [
    4,
    {
      id: 4,
      title: 'Company Homepage',
      tier: 'Company Website',
      publisher: 'example.com',
      dataDate: '2026-01-01',
      snippet: 'We provide enterprise accounting and tax advisory services.',
      evidencePassages: ['We provide enterprise accounting and tax advisory services.'],
    },
  ],
]);

// Case 1: Claim supported by a relevant official source -> ESTABLISHED
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c1',
      claimText: 'Total revenue for FY2025 was $130.5 billion.',
      claimType: 'numerical',
      sourceId: 1,
      supportingSourceIds: [1],
      exactEvidence: 'Total revenue for fiscal year 2025 was $130.5 billion, with operating income of $81.5 billion.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'ESTABLISHED');
  assert.equal(ev.sourceAuthority, 'primary_official');
  assert.equal(ev.claimSupportStatus, 'directly_supported');
  assert.equal(ev.sourceRelevance, 'direct');
  assert.equal(ev.confidence, 'high');
}

// Case 2: An estimate with only one source -> PROVISIONAL (never ESTABLISHED)
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c2',
      claimText: 'Global market spend is estimated at $420B (Est.) by 2028.',
      claimType: 'estimate',
      sourceId: 2,
      supportingSourceIds: [2],
      exactEvidence: 'Global market spend is estimated at $420 billion by 2028, growing at 29% CAGR.',
      verificationStatus: 'estimate_or_assumption',
      confidence: 'estimated',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'PROVISIONAL');
  assert.equal(ev.claimSupportStatus, 'estimate_or_assumption');
  assert.ok(ev.limitations.length >= 1);
}

// Case 3: Two sources with contradictory values -> CONFLICTING
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c3',
      claimText: 'Custom ASICs will capture 35-40% of inference volume by 2028.',
      claimType: 'factual',
      sourceId: 3,
      supportingSourceIds: [2, 3],
      exactEvidence: 'Rival analysts estimate custom ASICs will capture 35-40% of inference volume by 2028.',
      verificationStatus: 'contradicted',
      confidence: 'disputed',
      contradiction: { detected: true, summary: 'Sources report conflicting 2028 share ranges.' },
    },
    sourcesById,
    contradictions: [{ id: 'cf1', claimIds: ['c3'], resolutionNote: 'Conflicting forecasts.' }],
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'CONFLICTING');
  assert.equal(ev.claimSupportStatus, 'contradicted');
}

// Case 4: TAM/SAM/SOM inconsistency -> CONFLICTING
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c4',
      claimText: 'Company SOM of $500B exceeds TAM of $420B in the addressable market.',
      claimType: 'numerical',
      sourceId: 2,
      supportingSourceIds: [2],
      exactEvidence: 'Global market spend is estimated at $420 billion by 2028.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    financialValidation: {
      status: 'failed',
      checks: [{ id: 'val-tam-sam-som', category: 'sizing', status: 'failed', detail: 'SOM > TAM' }],
    },
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'CONFLICTING');
  assert.equal(ev.claimSupportStatus, 'contradicted');
}

// Case 5: A claim whose source does NOT actually support it (even if LLM labelled verified) -> UNKNOWN
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c5',
      claimText: 'Enterprise AI spending grows 900% next quarter.',
      claimType: 'numerical',
      sourceId: 4,
      supportingSourceIds: [4],
      exactEvidence: 'Hallucinated quote about 900% growth that is nowhere on the homepage.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'UNKNOWN');
  assert.equal(ev.claimSupportStatus, 'unsupported');
}

// Case 6: An unverified claim after a model timeout -> UNKNOWN (unverified_due_to_failure)
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c6',
      claimText: 'Operating margin expanded 400 bps year over year.',
      claimType: 'numerical',
      sourceId: 1,
      supportingSourceIds: [1],
      exactEvidence: 'Audit incomplete: verification batch failed before checking source passages.',
      verificationStatus: 'unverified',
      confidence: 'unsupported',
      explanation: 'Claim was NOT verified because the claim-verification batch failed.',
    },
    sourcesById,
    auditStatus: 'PARTIAL',
  });
  assert.equal(ev.evidenceStatus, 'UNKNOWN');
  assert.equal(ev.claimSupportStatus, 'unverified_due_to_failure');
}

// Case 7: Synthetic findings incorrectly presented as real customer evidence -> UNKNOWN (blocked)
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c7',
      claimText: '78% of synthetic persona respondents said they would subscribe.',
      claimType: 'numerical',
      evidenceOrigin: 'synthetic',
      sourceId: 2,
      supportingSourceIds: [2],
      exactEvidence: 'Global market spend is estimated at $420 billion.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'UNKNOWN');
  assert.equal(ev.evidenceOrigin, 'synthetic');
  assert.equal(ev.sourceRelevance, 'none');
  assert.ok(ev.limitations.some((l) => /synthetic/i.test(l)));
}

// Case 8: Individual interview anecdote generalized to an entire market -> PROVISIONAL
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c8',
      claimText: 'One interview participant said they prefer manual spreadsheets, so the entire market prefers spreadsheets.',
      claimType: 'factual',
      evidenceOrigin: 'real_primary',
      evidenceTypeOverride: 'interview',
      sourceId: 4,
      supportingSourceIds: [4],
      exactEvidence: 'We provide enterprise accounting and tax advisory services.',
      verificationStatus: 'partially_supported',
      confidence: 'partially_supported',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'PROVISIONAL');
  assert.equal(ev.confidence, 'low');
  assert.ok(ev.limitations.some((l) => /anecdote/i.test(l)));
}

// Case 9: Missing digital channels incorrectly classified as absence of digital presence -> UNKNOWN
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c9',
      claimText: 'The company has no Instagram or LinkedIn digital presence.',
      claimType: 'factual',
      sourceId: 4,
      supportingSourceIds: [4],
      exactEvidence: 'We provide enterprise accounting and tax advisory services.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'UNKNOWN');
  assert.ok(ev.limitations.some((l) => /digital channel/i.test(l)));
}

// Case 10: Expedia guard (revenue vs gross bookings for market share) -> CONFLICTING
{
  const ev = classifyEvidenceItem({
    claim: {
      id: 'c10',
      claimText: 'Revenue divided by gross bookings gives 12% market share.',
      claimType: 'numerical',
      sourceId: 1,
      supportingSourceIds: [1],
      exactEvidence: 'Total revenue for fiscal year 2025 was $130.5 billion.',
      verificationStatus: 'supported',
      confidence: 'verified',
    },
    sourcesById,
    auditStatus: 'PASSED',
  });
  assert.equal(ev.evidenceStatus, 'CONFLICTING');
}

// Case 11: Gap guardrails prevent customer interviews for macro TAM & prevent NO_FURTHER_RESEARCH on PROVISIONAL/CONFLICTING
{
  const evMap = new Map([
    ['ev-est', { evidenceId: 'ev-est', evidenceStatus: 'PROVISIONAL' }],
    ['ev-conf', { evidenceId: 'ev-conf', evidenceStatus: 'CONFLICTING' }],
    ['ev-ok', { evidenceId: 'ev-ok', evidenceStatus: 'ESTABLISHED' }],
  ]);

  const g1 = enforceGapClassificationGuardrails(
    { question: 'What is the exact market-wide TAM for AI software?', existingEvidenceIds: ['ev-est'], gapCategory: 'NO_FURTHER_RESEARCH', recommendedMethod: 'interview' },
    evMap
  );
  assert.equal(g1.gapCategory, 'VALIDATE');
  assert.equal(g1.recommendedMethod, 'secondary_research');

  const g2 = enforceGapClassificationGuardrails(
    { question: 'Which share forecast is correct?', existingEvidenceIds: ['ev-conf'], gapCategory: 'NO_FURTHER_RESEARCH', recommendedMethod: 'secondary_research' },
    evMap
  );
  assert.equal(g2.gapCategory, 'RESOLVE_CONTRADICTION');

  const g3 = enforceGapClassificationGuardrails(
    { question: 'Confirm FY25 SEC revenue', existingEvidenceIds: ['ev-ok'], gapCategory: 'VALIDATE', recommendedMethod: 'secondary_research' },
    evMap
  );
  assert.equal(g3.gapCategory, 'NO_FURTHER_RESEARCH');
}

// Case 12: alreadyKnownSummary excludes everything except ESTABLISHED directly supported claims
{
  const dossier = {
    audit_status: 'PASSED',
    sources: Array.from(sourcesById.values()),
    claims: [
      { id: 'c1', claimText: 'Total revenue for FY2025 was $130.5 billion.', sourceId: 1, exactEvidence: 'Total revenue for fiscal year 2025 was $130.5 billion.', verificationStatus: 'supported', confidence: 'verified' },
      { id: 'c2', claimText: 'Market reaches $420B (Est.) in 2028.', sourceId: 2, claimType: 'estimate', exactEvidence: 'Global market spend is estimated at $420 billion.', verificationStatus: 'estimate_or_assumption', confidence: 'estimated' },
      { id: 'c3', claimText: 'Custom ASICs take 35-40% share.', sourceId: 3, exactEvidence: 'Rival analysts estimate custom ASICs will capture 35-40%.', verificationStatus: 'contradicted', confidence: 'disputed' },
      { id: 'c4', claimText: 'Company has no digital presence.', sourceId: 4, exactEvidence: 'We provide enterprise accounting.', verificationStatus: 'supported', confidence: 'verified' },
    ],
  };
  const inv = mapDossierToEvidenceInventory(dossier, 'Global');
  const summary = buildEvidenceAssessmentSummary(inv, dossier);
  const known = buildEstablishedFindingsSummary(inv);

  assert.equal(summary.establishedCount, 1);
  assert.equal(summary.provisionalCount, 1);
  assert.equal(summary.conflictingCount, 1);
  assert.equal(summary.unknownCount, 1);
  assert.equal(known.length, 1);
  assert.ok(known[0].includes('$130.5 billion'));
}

// Case 13: Compound question rejected by questionEvaluator
{
  const seen = new Set();
  assert.ok(detectLeadingOrDuplicateIssue('What tools do you use? How much do they cost?', seen));
}

console.log('ALL_13_EVIDENCE_CLASSIFICATION_AND_GAP_TESTS_PASSED');
