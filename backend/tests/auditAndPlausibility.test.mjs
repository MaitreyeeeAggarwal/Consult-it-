import assert from 'node:assert/strict';
import {
  classifyClaimCategory,
  applySelfReportedRatingGuard,
  groupContradictionsByRootCause,
  containsArbitraryCompetitiveScore,
} from '../services/claimVerificationService.js';
import { validateMarketSizingPlausibility } from '../services/financialValidator.js';
import { compareAuditScoringModels } from '../services/auditScoringHarness.js';

// 1. Claim classification separates FACTUAL, COMPANY_REPORTED, ANALYTICAL_JUDGMENT, ESTIMATE
{
  const companySite = { id: 1, tier: 'Company Website' };
  const secFiling = { id: 2, tier: 'Primary Filing' };

  assert.equal(classifyClaimCategory('Projected TAM is $55B (Est.)', 'estimate', null), 'ESTIMATE');
  assert.equal(classifyClaimCategory('Proowrx Mortgage Specialization score 5', 'factual', companySite), 'ANALYTICAL_JUDGMENT');
  assert.equal(classifyClaimCategory('Proowrx serves Australian mortgage brokers', 'factual', companySite), 'COMPANY_REPORTED');
  assert.equal(classifyClaimCategory('FY25 revenue was $12.4B', 'numerical', secFiling), 'FACTUAL');
  assert.equal(containsArbitraryCompetitiveScore('Pricing transparency 92/100'), true);
}

// 2. Self-reported rating guard: company website CANNOT verify arbitrary numeric competitive score
{
  const companySite = { id: 1, tier: 'Company Website' };
  const guarded = applySelfReportedRatingGuard(
    { id: 'c-29', claimText: 'Proowrx Knowledge Center: Specialization score 5', claimType: 'factual', confidence: 'verified', verificationStatus: 'supported', explanation: 'Found on site.' },
    companySite
  );
  assert.equal(guarded.confidence, 'unsupported');
  assert.equal(guarded.verificationStatus, 'unverified');
  assert.equal(guarded.claimCategory, 'ANALYTICAL_JUDGMENT');
  assert.ok(guarded.explanation.includes('cannot independently verify'));

  // Legitimate self-reported fact remains distinguished
  const selfFact = applySelfReportedRatingGuard(
    { id: 'c-30', claimText: 'Proowrx offers accounting outsourcing for AU brokers', claimType: 'factual', confidence: 'verified', verificationStatus: 'supported', explanation: 'Stated on homepage.' },
    companySite
  );
  assert.equal(selfFact.confidence, 'verified');
  assert.equal(selfFact.claimCategory, 'COMPANY_REPORTED');
  assert.ok(selfFact.explanation.includes('Company-reported fact'));
}

// 3. Contradiction grouping: 1 contradiction repeated across 3 exhibits keeps all claims disputed, groups under 1 root_cause_id
{
  const claims = [
    { id: 'c1', sectionIndex: 0, claimText: 'SOM is $2.5B by 2028E', confidence: 'disputed', sourceId: 2 },
    { id: 'c2', sectionIndex: 2, claimText: 'SOM capture of $2.5B (20%)', confidence: 'disputed', sourceId: 2 },
    { id: 'c3', sectionIndex: 4, claimText: '2028E SOM target $2.5B', confidence: 'disputed', sourceId: 2 },
    { id: 'c4', sectionIndex: 2, claimText: 'AU SAM is $12B', confidence: 'disputed', sourceId: 3 },
  ];
  const contradictions = [
    { id: 'conflict-1', topic: 'Proowrx SOM claim', severity: 'high', claimIds: ['c1', 'c2', 'c3'] },
    { id: 'conflict-2', topic: 'Australian SAM size', severity: 'medium', claimIds: ['c4'] },
  ];
  const groups = groupContradictionsByRootCause(contradictions, claims);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].affected_exhibit_ids, [0, 2, 4]);
  assert.equal(groups[0].affected_claim_ids.length, 3);
  assert.notEqual(groups[0].root_cause_id, groups[1].root_cause_id);
}

// 4. Market sizing plausibility: NO arbitrary SME dollar ceiling
{
  // Large SOM WITHOUT bottom-up support -> needs_validation (original preserved!)
  const unsupported = validateMarketSizingPlausibility({
    tam: { valueBillions: 55 },
    sam: { valueBillions: 12 },
    som: { valueBillions: 2.5 },
    marketDefinition: 'F&A BPO',
    geography: 'Australia',
    currency: 'USD',
    period: '2028E',
    methodology: 'Top-down',
  });
  assert.equal(unsupported.status, 'needs_validation');
  assert.ok(unsupported.flags.some((f) => f.code === 'HIGH_SOM_CAPTURE_UNSUPPORTED'));
  assert.equal(unsupported.originalEstimates.som.valueBillions, 2.5);

  // Large SOM WITH defensible bottom-up customer/pricing/capacity assumptions -> plausible!
  const defensible = validateMarketSizingPlausibility({
    tam: { valueBillions: 55 },
    sam: { valueBillions: 12 },
    som: { valueBillions: 2.5 },
    marketDefinition: 'F&A BPO',
    geography: 'Australia',
    currency: 'USD',
    period: '2028E',
    methodology: 'Bottom-up contract pipeline',
    bottomUpAssumptions: {
      targetCustomers: 25000,
      avgAnnualRevenuePerCustomer: 100000,
      hasDeliveryCapacityCheck: true,
    },
  });
  assert.equal(defensible.status, 'plausible');
  assert.equal(defensible.hasBottomUpAssumptions, true);
}

// 5. Scoring comparison harness shows root-cause-aware vs production formula cleanly
{
  const comparison = compareAuditScoringModels({
    sources: [{ id: 1, tier: 'Company Website' }, { id: 2, tier: 'Industry Report' }],
    claims: [
      { id: 'c1', sectionIndex: 0, claimText: 'SOM is $2.5B', claimType: 'numerical', confidence: 'disputed', sourceId: 2 },
      { id: 'c2', sectionIndex: 2, claimText: 'SOM is $2.5B in funnel', claimType: 'numerical', confidence: 'disputed', sourceId: 2 },
      { id: 'c3', sectionIndex: 4, claimText: 'SOM $2.5B projection', claimType: 'numerical', confidence: 'disputed', sourceId: 2 },
      { id: 'c4', sectionIndex: 6, claimText: 'Accenture AI Platform score 5', claimType: 'factual', confidence: 'unsupported', sourceId: 2 },
      { id: 'c5', sectionIndex: 0, claimText: 'Founded in Australia', claimType: 'factual', confidence: 'verified', sourceId: 1 },
    ],
    contradictions: [
      { id: 'cf1', topic: 'SOM implausibly large', severity: 'high', claimIds: ['c1', 'c2', 'c3'] },
    ],
  });

  assert.equal(comparison.production.disputedPenalty, -9);
  assert.equal(comparison.proposedRootCauseAware.uniqueRootCauseCount, 1);
  assert.equal(comparison.proposedRootCauseAware.uniqueContradictionPenalty, -6);
  assert.equal(comparison.proposedRootCauseAware.categoryCounts.ANALYTICAL_JUDGMENT, 1);
}

console.log('ALL_AUDIT_CLASSIFICATION_AND_PLAUSIBILITY_TESTS_PASSED');
