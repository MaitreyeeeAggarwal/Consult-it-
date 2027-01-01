import assert from 'node:assert/strict';
import {
  DISCOVERY_CONFIG,
  discoverCompetitors,
  normalizeCompanyIdentity,
} from '../services/competitorDiscoveryService.js';

// Test 1: Config defaults match specification
{
  assert.equal(DISCOVERY_CONFIG.timeBudgetMs, 90_000);
  assert.equal(DISCOVERY_CONFIG.maxCandidates, 40);
  assert.equal(DISCOVERY_CONFIG.minEnrichedCandidates, 10);
  assert.equal(DISCOVERY_CONFIG.targetShortlistSize, 8);
  assert.equal(DISCOVERY_CONFIG.maxConcurrentEnrichment, 4);
}

// Test 2: Deduplication ignores www. & corporate suffixes
{
  assert.equal(
    normalizeCompanyIdentity('Acme Corp', 'https://www.acme.com'.replace(/^https?:\/\//, '')),
    normalizeCompanyIdentity('Acme', 'acme.com')
  );
}

// Test 3: Searches ALL rounds instead of stopping at first 5 candidates,
// replaces weaker early candidates with stronger later-round discoveries,
// excludes incomplete candidates from confirmed shortlist,
// and does NOT expose internalScore in report-facing output!
{
  let fakeTime = 0;
  const roundsSeen = [];

  const result = await discoverCompetitors(
    {
      company: 'TargetCo',
      website: 'https://targetco.example',
      description: 'B2B bookkeeping outsourcing and tax compliance for SME mortgage brokers',
      geography: 'Jaipur',
      services: ['bookkeeping outsourcing', 'tax compliance', 'audit prep'],
      customers: ['SME mortgage brokers', 'accounting firms'],
      businessModel: 'monthly retainer B2B',
      scale: 'local boutique',
    },
    {
      config: { timeBudgetMs: 90_000, maxCandidates: 40, targetShortlistSize: 3, minEnrichedCandidates: 4 },
      nowFn: () => fakeTime,
      searchFn: async (_query, _geo, roundInfo) => {
        roundsSeen.push(roundInfo.round);
        fakeTime += 15_000; // advance clock per round

        if (roundInfo.round === 1) {
          return [
            { name: 'Early Weak Firm', domain: 'weak1.com', description: 'general retail store in Delhi' },
            { name: 'Early OK Firm A', domain: 'oka.com', description: 'bookkeeping outsourcing for SME mortgage brokers in Jaipur' },
            { name: 'Early OK Firm B', domain: 'okb.com', description: 'tax compliance for accounting firms in Jaipur' },
            { name: 'Large Global Benchmark', domain: 'big4.com', description: 'audit prep multinational enterprise', scale: 'large multinational enterprise' },
            { name: 'Self TargetCo', domain: 'targetco.example', description: 'should be excluded' },
          ];
        }
        if (roundInfo.round === 2) {
          return [
            { name: 'Strong Late Firm D', domain: 'strongd.com', description: 'B2B bookkeeping outsourcing and tax compliance for SME mortgage brokers in Jaipur monthly retainer' },
            { name: 'Early OK Firm A Duplicate', domain: 'www.oka.com', description: 'duplicate should dedupe' },
            { name: 'Unfinished Candidate', domain: 'unfinished.com', description: 'bookkeeping Jaipur' },
          ];
        }
        return [
          { name: 'Strong Late Firm G', domain: 'strongg.com', description: 'bookkeeping outsourcing tax compliance audit prep for SME mortgage brokers in Jaipur' },
        ];
      },
      enrichFn: async (cand) => {
        if (cand.domain === 'unfinished.com') {
          return { ...cand, enrichmentStatus: 'incomplete_deadline' };
        }
        return { ...cand, enrichmentStatus: 'complete' };
      },
    }
  );

  // Did NOT stop after round 1 even though 4+ candidates were found
  assert.ok(roundsSeen.length >= 3, 'Must continue searching across rounds');
  assert.equal(result.totalCandidatesDiscovered, 7, 'Should exclude self & deduplicate www.oka.com');

  // Unfinished candidate excluded from confirmed shortlist and marked provisional
  const confirmedNames = [
    ...result.directCompetitors,
    ...result.indirectCompetitors,
    ...result.industryBenchmarks,
  ].map((c) => c.name);
  assert.equal(confirmedNames.includes('Unfinished Candidate'), false);
  assert.ok(result.provisionalExcluded.some((c) => c.name === 'Unfinished Candidate' && c.classification === 'provisional'));

  // Strong late-round discoveries beat early weak firm
  const directNames = result.directCompetitors.map((c) => c.name);
  assert.ok(directNames.includes('Strong Late Firm D'));
  assert.ok(directNames.includes('Strong Late Firm G'));
  assert.equal(directNames.includes('Early Weak Firm'), false);

  // Internal similarity scores MUST NOT be exposed in report output
  const allPublicEntries = [
    ...result.directCompetitors,
    ...result.indirectCompetitors,
    ...result.industryBenchmarks,
    ...result.provisionalExcluded,
  ];
  for (const entry of allPublicEntries) {
    assert.equal('internalScore' in entry, false, 'Internal similarity score must never leak into report output');
  }
}

console.log('ALL_COMPETITOR_DISCOVERY_TESTS_PASSED');
