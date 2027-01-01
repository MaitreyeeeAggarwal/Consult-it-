import assert from 'node:assert/strict';
import {
  buildCanonicalCompetitors,
  formatCanonicalCompetitorsBlock,
  validateCrossExhibitConsistency,
} from '../services/crossExhibitValidator.js';

// Test 1: buildCanonicalCompetitors preserves classifications, skips self, and marks missing enrichment honestly
{
  const canonical = buildCanonicalCompetitors({
    company: 'Proowrx',
    competitorTargets: [
      { name: 'Hammerjack', website: 'https://hammerjack.com.au', classification: 'direct_competitor', reasoning: 'Same AU SME accounting segment' },
      { name: 'Unenriched Peer', website: 'https://peer.example', classification: 'direct_competitor', reasoning: 'Found in round 2' },
      { name: 'Proowrx', website: 'https://proowrx.com', classification: 'direct_competitor' }, // self should be excluded
    ],
    competitorDossiers: [
      { name: 'Hammerjack', website: 'https://hammerjack.com.au', brief: 'Australian SME accounting outsourcing.', citations: [{ id: 1 }] },
    ],
    discoverySummary: {
      industryBenchmarks: [
        { name: 'Accenture', domain: 'accenture.com', reasoning: 'Global enterprise benchmark' },
      ],
    },
  });

  assert.equal(canonical.length, 3);
  assert.equal(canonical[0].name, 'Hammerjack');
  assert.equal(canonical[0].classification, 'direct_competitor');
  assert.equal(canonical[0].enrichmentStatus, 'complete');

  // Missing enrichment MUST stay 'missing' / unavailable for detailed analysis with empty brief
  assert.equal(canonical[1].name, 'Unenriched Peer');
  assert.equal(canonical[1].enrichmentStatus, 'missing');
  assert.equal(canonical[1].analysisAvailability, 'unavailable_insufficient_evidence');
  assert.equal(canonical[1].brief, '');

  // Deterministic IDs: same competitor gets the EXACT same ID regardless of discovery order
  const reordered = buildCanonicalCompetitors({
    company: 'Proowrx',
    competitorTargets: [
      { name: 'Unenriched Peer', website: 'https://peer.example', classification: 'direct_competitor' },
      { name: 'Hammerjack', website: 'https://hammerjack.com.au', classification: 'direct_competitor' },
    ],
    competitorDossiers: [
      { name: 'Hammerjack', website: 'https://hammerjack.com.au', brief: 'Australian SME accounting outsourcing.', citations: [{ id: 1 }] },
    ],
  });
  const hammerId1 = canonical.find((c) => c.name === 'Hammerjack').id;
  const hammerId2 = reordered.find((c) => c.name === 'Hammerjack').id;
  assert.equal(hammerId1, hammerId2, 'Competitor ID must be deterministic regardless of input order');

  // Industry benchmark preserved distinctly
  assert.equal(canonical[2].name, 'Accenture');
  assert.equal(canonical[2].classification, 'industry_benchmark');

  const block = formatCanonicalCompetitorsBlock(canonical);
  assert.ok(block.includes(`[${hammerId1}] Hammerjack`));
  assert.ok(block.includes('Industry Benchmark (NOT a direct competitor)'));
  assert.ok(block.includes('unavailable for detailed analysis'));
}

// Test 2: Zero direct competitors is valid — never forces a minimum count
{
  const empty = buildCanonicalCompetitors({ company: 'NicheCo', competitorTargets: [], competitorDossiers: [] });
  assert.equal(empty.length, 0);
  const block = formatCanonicalCompetitorsBlock(empty);
  assert.ok(block.includes('do NOT invent competitors'));
}

// Test 3: Consistent direct competitor in BOTH exhibits passes validation
{
  const canonical = buildCanonicalCompetitors({
    company: 'Proowrx',
    competitorTargets: [
      { name: 'Hammerjack', classification: 'direct_competitor' },
    ],
    competitorDossiers: [{ name: 'Hammerjack', brief: 'Real brief' }],
    discoverySummary: {
      industryBenchmarks: [{ name: 'Accenture', reasoning: 'Global benchmark' }],
    },
  });

  const okCheck = validateCrossExhibitConsistency({
    canonicalCompetitors: canonical,
    sections: [
      {
        type: 'competitor_table',
        title: 'Competitor Table',
        columns: ['Player', 'Classification'],
        rows: [
          ['Hammerjack', 'Direct Competitor'],
          ['Accenture', 'Industry Benchmark'],
        ],
      },
      {
        type: 'competitor_deep_dives',
        title: 'Deep Dives',
        competitors: [{ name: 'Hammerjack' }, { name: 'Accenture' }],
      },
    ],
  });
  assert.equal(okCheck.issues.length, 0);
}

// Test 4: Misclassified industry benchmark & missing direct competitor in deep dives are caught!
{
  const canonical = buildCanonicalCompetitors({
    company: 'Proowrx',
    competitorTargets: [{ name: 'Hammerjack', classification: 'direct_competitor' }],
    competitorDossiers: [{ name: 'Hammerjack', brief: 'Real brief' }],
    discoverySummary: {
      industryBenchmarks: [{ name: 'Accenture', reasoning: 'Global benchmark' }],
    },
  });

  const badCheck = validateCrossExhibitConsistency({
    canonicalCompetitors: canonical,
    sections: [
      {
        type: 'competitor_table',
        title: 'Competitor Table',
        columns: ['Player', 'Classification'],
        rows: [
          ['Hammerjack', 'Direct Competitor'],
          ['Accenture', 'Direct Competitor'], // <-- misclassified!
        ],
      },
      {
        type: 'competitor_deep_dives',
        title: 'No Direct Competitors',
        competitors: [], // <-- empty deep dives despite populated direct row!
      },
    ],
  });

  const codes = new Set(badCheck.issues.map((i) => i.code));
  assert.ok(codes.has('BENCHMARK_MISCLASSIFIED_AS_DIRECT'));
  assert.ok(codes.has('COMPETITOR_MISSING_FROM_DEEP_DIVE'));
  assert.ok(codes.has('COMPETITOR_EXHIBIT_MISMATCH'));
}

console.log('ALL_CANONICAL_COMPETITOR_TESTS_PASSED');
