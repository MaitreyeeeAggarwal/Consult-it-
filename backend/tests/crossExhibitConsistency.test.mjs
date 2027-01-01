import assert from 'node:assert/strict';
import {
  validateArrArithmeticInText,
  sanitizeZeroCounterPlaceholders,
  validateCrossExhibitConsistency,
} from '../services/crossExhibitValidator.js';
import { validateStrategicOptionsExhibit } from '../services/strategicDecisionService.js';
import { readFileSync } from 'node:fs';

// 1. ARR arithmetic check catches the exact CI-20270101-5248 error (3-5 * $15K-$30K != $500K)
{
  const bad = validateArrArithmeticInText(
    'By securing 3–5 enterprise clients at $15K–$30K ARR each, Proowrx can achieve $500K ARR within 18 months.'
  );
  assert.equal(bad.checked, true);
  assert.equal(bad.ok, false);
  assert.equal(bad.expectedRange, '$45K–$150K ARR');

  const good = validateArrArithmeticInText(
    'Securing 3–5 enterprise clients at $15K–$30K ARR each yields $45K–$150K ARR within 18 months.'
  );
  assert.equal(good.ok, true);
}

// 1b. Monthly pricing (MRR × 12) check catches mismatch without rewriting claim
{
  const badMonthly = validateArrArithmeticInText(
    'Signing 10 clients at $2K/month will deliver $500K ARR in year one.'
  );
  assert.equal(badMonthly.checked, true);
  assert.equal(badMonthly.ok, false);
  assert.equal(badMonthly.basis, 'monthly_x12');
  assert.equal(badMonthly.expectedRange, '$240K ARR');
}

// 2. Zero-valued animated counter placeholders become "Not Disclosed"
{
  const res = sanitizeZeroCounterPlaceholders(
    'Badges show (0+ Years Leadership, 0% Australian Business Compliant, 0+ Dedicated Professionals).'
  );
  assert.equal(res.replaced, true);
  assert.equal(res.text.includes('0+'), false);
  assert.equal(res.text.includes('0%'), false);
  assert.ok(res.text.includes('Not Disclosed'));
}

// 3. Strategic options validator FLAGS the Option B (recommended + Rejected!) vs Option C rationale bug
//    WITHOUT silently rewriting the original rationale or verdict!
{
  const originalRationale = 'Option C outperforms because it balances high upside against unknown delivery capacity.';
  const originalVerdict = 'Rejected: margin sharing diminishes benefit.';
  const exhibit = validateStrategicOptionsExhibit(
    {
      type: 'strategic_options',
      title: 'Strategic Options',
      decisions: [
        {
          decisionTitle: 'Go-to-Market Strategy',
          recommendedOptionName: 'Option B: Partnership / Ecosystem Alliance Route',
          recommendationRationale: originalRationale,
          alternatives: [
            { optionName: 'Option A: Aggressive Direct', impactScore: 9, feasibilityScore: 3, recommended: false, verdict: 'Rejected: too risky.' },
            { optionName: 'Option B: Partnership / Ecosystem Alliance Route', impactScore: 7, feasibilityScore: 6, recommended: true, verdict: originalVerdict },
            { optionName: 'Option D: Defer', impactScore: 4, feasibilityScore: 9, recommended: false, verdict: 'Rejected: too low impact.' },
          ],
        },
      ],
    },
    [{ id: 1, title: 'Source 1' }],
    'Proowrx'
  );

  const d = exhibit.decisions[0];
  const recAlt = d.alternatives.find((a) => a.recommended);
  assert.equal(d.consistencyStatus, 'invalid', 'Contradictory decision MUST be flagged invalid');
  assert.ok(d.consistencyIssues.length >= 2, 'Must report BOTH verdict and rationale contradictions');
  assert.equal(recAlt.verdict, originalVerdict, 'Original verdict must be preserved (never silently rewritten)');
  assert.equal(d.recommendationRationale, originalRationale, 'Original rationale must be preserved (never fabricated)');
}

// 3b. CAGR check MUST NOT falsely flag two different geographies/currencies
{
  const diffScope = validateCrossExhibitConsistency({
    sections: [
      { type: 'market_sizing', title: 'Global TAM', cagr: '9.5% (Est.)', geography: 'Global', unit: 'USD $B' },
      { type: 'bar_chart', title: 'AU Segment', chartData: [{ label: 'FY2023', value: 42 }, { label: 'FY2028E', value: 55 }], computedCagrPct: 5.5, geography: 'Australia', unit: 'AUD $B' },
    ],
  });
  assert.equal(diffScope.issues.some((i) => i.code === 'CAGR_SERIES_MISMATCH'), false);
}

// 4. Cross-exhibit validator catches all CI-20270101-5248 failures together
{
  const check = validateCrossExhibitConsistency({
    sections: [
      {
        type: 'executive_summary',
        title: 'Exec Summary',
        answer: 'Securing 3–5 enterprise clients at $15K–$30K ARR each yields $500K ARR.',
      },
      {
        type: 'market_sizing',
        title: 'Market Sizing',
        cagr: '9.5% (Est.)',
      },
      {
        type: 'bar_chart',
        title: 'Market Growth',
        chartData: [{ label: 'FY2023', value: 42 }, { label: 'FY2028E', value: 55 }],
        computedCagrPct: 5.5,
      },
      {
        type: 'competitor_table',
        title: 'Competitor Table',
        rows: [['Proowrx'], ['Genpact'], ['Accenture']],
      },
      {
        type: 'competitor_deep_dives',
        title: 'No Direct Competitors',
        competitors: [],
      },
      {
        type: 'content_plan',
        title: 'Content Plan',
        channelAudit: [{ channel: 'Website', whatWorks: 'Shows 0+ Years Leadership' }],
      },
    ],
    marketSizingPlausibility: {
      status: 'needs_validation',
      flags: [{ code: 'HIGH_SOM_CAPTURE_UNSUPPORTED', severity: 'high', message: 'SOM is 20% of SAM without bottom-up support.' }],
    },
  });

  assert.equal(check.status, 'failed');
  const codes = new Set(check.issues.map((i) => i.code));
  assert.ok(codes.has('ARR_ARITHMETIC_MISMATCH'));
  assert.ok(codes.has('CAGR_SERIES_MISMATCH'));
  assert.ok(codes.has('COMPETITOR_EXHIBIT_MISMATCH'));
  assert.ok(codes.has('MARKET_SIZING_NEEDS_VALIDATION'));
  assert.ok(codes.has('ZERO_COUNTER_PLACEHOLDER'));
}

// 5. PDF export strips BOTH window.location.search (bad_oauth_state) and hash (access_token)
{
  const exportCode = readFileSync('frontend/src/utils/reportExport.js', 'utf8');
  assert.ok(exportCode.includes('window.location?.search'));
  assert.ok(exportCode.includes('window.history.replaceState(null, \'\', window.location.pathname)'));
}

console.log('ALL_CROSS_EXHIBIT_CONSISTENCY_TESTS_PASSED');
