import assert from 'node:assert/strict';
import { validateAndNormalizeSections } from '../services/reportSchemas.js';
import { enforceVerificationGuardrails } from '../services/claimVerificationService.js';
import { discoverCompetitors } from '../services/competitorDiscoveryService.js';
import { validateMarketEstimateComparability } from '../services/financialValidator.js';

// Regression 1: Schema coercion preserves exhibit types & structured objects
{
  const out = validateAndNormalizeSections([
    {
      type: 'competitor_deep_dives',
      title: 'Competitor Landscape',
      whitespaceSummary: 'Dedicated SME service gap.',
      competitors: [
        {
          name: 'Local Peer A',
          swot: {
            strengths: 'Strong technical team', // single string -> ["Strong technical team"]
            weaknesses: 'Limited marketing',
            opportunities: ['Automation'],
            threats: '',
          },
        },
      ],
    },
    {
      type: 'content_plan',
      title: 'Content Plan (New Structured Objects)',
      influencerTargets: [{ handle: '@au_broker', platform: 'LinkedIn', reason: 'Reaches SME brokers' }],
      repeatBookingIdeas: [{ idea: 'Quarterly review', impact: 'Reduces churn' }],
      contentPillars: 'Broker compliance',
    },
    {
      type: 'content_plan',
      title: 'Content Plan (Legacy Strings Still Supported)',
      influencerTargets: ['@legacy_creator'],
      repeatBookingIdeas: ['Referral bonus'],
      contentPillars: ['Tax prep'],
    },
  ]);

  assert.equal(out[0].type, 'competitor_deep_dives');
  assert.deepEqual(out[0].competitors[0].swot.strengths, ['Strong technical team']);
  assert.deepEqual(out[0].competitors[0].swot.weaknesses, ['Limited marketing']);
  assert.deepEqual(out[0].competitors[0].swot.threats, []);

  assert.equal(out[1].type, 'content_plan');
  assert.equal(typeof out[1].influencerTargets[0], 'object');
  assert.equal(out[1].influencerTargets[0].handle, '@au_broker');
  assert.equal(out[1].influencerTargets[0].reason, 'Reaches SME brokers');
  assert.deepEqual(out[1].contentPillars, ['Broker compliance']);

  assert.equal(out[2].type, 'content_plan');
  assert.equal(out[2].influencerTargets[0], '@legacy_creator');
  assert.equal(out[2].repeatBookingIdeas[0], 'Referral bonus');
}

// Regression 2: Missing required field (title) is NOT silently filled with fake data
{
  const out = validateAndNormalizeSections([
    {
      type: 'competitor_deep_dives',
      // title intentionally missing!
      competitors: [{ name: 'No Title Co' }],
    },
  ]);
  // Should fall back to readable summary rather than raw JSON
  assert.equal(out[0].type, 'text_section');
  assert.equal(String(out[0].body || '').startsWith('{'), false);
}

// Regression 3: Claim verification audit is strictly READ-ONLY on sections[]
{
  const sections = validateAndNormalizeSections([
    {
      type: 'executive_summary',
      title: 'Executive Summary',
      answer: 'Revenue was $10B in FY25 [1].',
      citations: [1],
    },
  ]);
  const snapshotBefore = JSON.stringify(sections);
  const sources = [
    { id: 1, title: '10-K', url: 'https://sec.gov/1', publisher: 'SEC', tier: 'Primary Filing', snippet: 'Revenue was $10B in FY25.' },
  ];
  const rawClaims = [
    { sectionIndex: 0, sectionTitle: 'Executive Summary', claimText: 'Revenue was $10B in FY25', claimType: 'numerical', citedIds: [1] },
  ];
  const verifications = new Map([
    [0, { tempId: 0, sourceId: 1, evidenceType: 'data_point', exactEvidence: 'Revenue was $10B in FY25.', verificationStatus: 'supported', confidence: 'verified', explanation: 'Matches filing' }],
  ]);

  enforceVerificationGuardrails(rawClaims, verifications, [], sources, sections, []);
  assert.equal(JSON.stringify(sections), snapshotBefore, 'Audit MUST NOT mutate sections[]');
}

// Regression 4: Competitor discovery never forces 5 competitors, separates benchmarks, leaks no internalScore
{
  let clock = 0;
  const res = await discoverCompetitors(
    {
      company: 'ProWrxs',
      website: 'https://prowrxs.com',
      description: 'Specialized finance and accounting outsourcing for Australian SME mortgage brokers',
      geography: 'Australia',
      services: ['bookkeeping outsourcing', 'mortgage broker support'],
      customers: ['SME mortgage brokers', 'accounting firms'],
      businessModel: 'B2B retainer',
      scale: 'boutique SME',
    },
    {
      config: { timeBudgetMs: 20_000, maxCandidates: 20, targetShortlistSize: 8 },
      nowFn: () => clock,
      searchFn: async (_q, _g, round) => {
        clock += 10_000;
        if (round.round === 1) {
          return [
            { name: 'Boutique AU Peer', domain: 'aupeer.com.au', description: 'bookkeeping outsourcing for Australian SME mortgage brokers B2B retainer', geography: 'Australia' },
            { name: 'Accenture', domain: 'accenture.com', description: 'global enterprise transformation consulting', scale: 'large global enterprise' },
          ];
        }
        return [];
      },
      enrichFn: async (c) => ({ ...c, enrichmentStatus: 'complete' }),
    }
  );

  // Never forces 5 competitors
  assert.ok(res.directCompetitors.length < 5);
  // Accenture classified as benchmark, NOT direct competitor
  assert.equal(res.directCompetitors.some((c) => c.name === 'Accenture'), false);
  assert.ok(res.industryBenchmarks.some((c) => c.name === 'Accenture'));
  // Zero internalScore leakage
  for (const item of [...res.directCompetitors, ...res.indirectCompetitors, ...res.industryBenchmarks]) {
    assert.equal('internalScore' in item, false);
  }
}

// Regression 5: Market estimates with different geography/currency are separated & preserve originals
{
  const check = validateMarketEstimateComparability([
    { label: 'Global BPO TAM', originalValue: '$65B', currency: 'USD', geography: 'Global', period: '2025', marketDefinition: 'F&A BPO', sourceId: 3 },
    { label: 'AU Accounting SAM', originalValue: 'AUD 28.4B', currency: 'AUD', geography: 'Australia', period: 'FY25', marketDefinition: 'Accounting Services', sourceId: 2 },
  ]);

  assert.equal(check.comparable, false);
  assert.equal(check.separatedGroups.length, 2, 'Incompatible estimates must be separated, not combined');
  assert.ok(check.issues.some((i) => i.toLowerCase().includes('currencies')));
  assert.ok(check.issues.some((i) => i.toLowerCase().includes('geographies')));
  assert.equal(check.originalFiguresPreserved[0].originalValue, '$65B');
  assert.equal(check.originalFiguresPreserved[1].originalValue, 'AUD 28.4B');
}

console.log('ALL_REPORT_QUALITY_REGRESSION_TESTS_PASSED');
