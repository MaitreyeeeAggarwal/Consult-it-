import assert from 'node:assert/strict';
import { isLikelyArticleOrReportTitle, discoverCompetitors } from '../services/competitorDiscoveryService.js';
import { validateMarketSizingPlausibility } from '../services/financialValidator.js';
import { validateAndNormalizeSections } from '../services/reportSchemas.js';
import { reconcileBarChartNarrative, lockValidatedChartsIntoSections } from '../services/chartBuilder.js';
import { readFileSync } from 'node:fs';

// 1. Report / article titles are filtered out of competitor discovery
assert.equal(isLikelyArticleOrReportTitle('ISG Provider Lens: Finance and Accounting Outsourcing (FAO) Services 2026'), true);
assert.equal(isLikelyArticleOrReportTitle('Enterprise Times: Global Leaders in Business Process Services and Outsourcing'), true);
assert.equal(isLikelyArticleOrReportTitle('Gartner Magic Quadrant for Finance and Accounting BPO'), true);
assert.equal(isLikelyArticleOrReportTitle('Deloitte'), false);
assert.equal(isLikelyArticleOrReportTitle('Proowrx'), false);
assert.equal(isLikelyArticleOrReportTitle('Hammerjack'), false);

{
  let clock = 0;
  const res = await discoverCompetitors(
    {
      company: 'Proowrx',
      description: 'Australian SME finance and accounting outsourcing',
      geography: 'Australia',
      services: ['accounting outsourcing'],
      customers: ['Australian SMEs'],
    },
    {
      config: { timeBudgetMs: 30_000, maxCandidates: 20 },
      nowFn: () => clock,
      searchFn: async () => {
        clock += 10_000;
        return [
          { name: 'ISG Provider Lens: Finance and Accounting Outsourcing (FAO) Services 2026', domain: 'isg-one.com' },
          { name: 'Enterprise Times: Global Leaders in Business Process Services and Outsourcing', domain: 'enterprisetimes.co.uk' },
          { name: 'Hammerjack', domain: 'hammerjack.com.au', description: 'Australian SME accounting outsourcing', geography: 'Australia' },
        ];
      },
      enrichFn: async (c) => ({ ...c, enrichmentStatus: 'complete' }),
    }
  );
  const allNames = [...res.directCompetitors, ...res.indirectCompetitors, ...res.industryBenchmarks].map((c) => c.name);
  assert.equal(allNames.some((n) => /ISG Provider Lens/i.test(n)), false);
  assert.equal(allNames.some((n) => /Enterprise Times/i.test(n)), false);
  assert.ok(allNames.includes('Hammerjack'));
}

// 2. Deterministic CAGR validation & narrative reconciliation catches the $4.2B -> $42B typo!
{
  const reconciled = reconcileBarChartNarrative({
    type: 'bar_chart',
    unit: '$B',
    chartData: [
      { label: 'FY2024', value: 42 },
      { label: 'FY2025', value: 48 },
      { label: 'FY2026E', value: 55 },
      { label: 'FY2027E', value: 63 },
      { label: 'FY2028E', value: 72 },
    ],
    insight: 'The market is projected to grow from $4.2B in 2024 to $72B by 2028E at a CAGR of ~14%.',
  });
  assert.ok(reconciled.insight.includes('$42B'), 'Narrative must be reconciled from $4.2B to $42B');
  assert.equal(reconciled.insight.includes('$4.2B'), false);
  assert.ok(Math.abs(reconciled.computedCagrPct - 14.4) < 0.2, 'Computed CAGR must be ~14.4%');
  assert.equal(reconciled.narrativeCorrections?.length, 1);

  const lockedOut = lockValidatedChartsIntoSections([reconciled], { charts: {} });
  assert.ok(lockedOut[0].insight.includes('$42B'));
}

// 3. Export source appendix label distinguishes retrieved sources from verified claims,
//    and PDF export strips #access_token fragments from URL before printing
{
  const exportCode = readFileSync('backend/services/../../frontend/src/utils/reportExport.js', 'utf8');
  assert.ok(exportCode.includes('Retrieved Sources &amp; Citation Registry'));
  assert.ok(exportCode.includes('window.history.replaceState'));
  assert.equal(exportCode.includes('Verified Sources &amp; Citation Registry'), false);
}

// 4. Charts include data labels, animations disabled for PDF snapshot safety, and supporting data tables
{
  const rv = readFileSync('frontend/src/components/ReportView.jsx', 'utf8');
  assert.ok(rv.includes('isAnimationActive={false}'));
  assert.ok(rv.includes('Supporting Data Table'));
  assert.ok(rv.includes('Supporting Coordinates Table'));
  assert.ok(rv.includes('% of Prior Tier'));
  assert.ok(rv.includes('Forecast (Est.)'));
}

// 5. Market sizing plausibility flags ungrounded large SOM while preserving original values
{
  const check = validateMarketSizingPlausibility({
    tam: { valueBillions: 110 },
    sam: { valueBillions: 40 },
    som: { valueBillions: 8 },
    marketDefinition: 'Global F&A BPO',
    geography: 'Global',
    currency: 'USD',
    period: '2028E',
    methodology: 'Top-down',
  });
  assert.equal(check.status, 'needs_validation');
  assert.equal(check.somCapturePctOfSam, 20);
  assert.equal(check.originalEstimates.som.valueBillions, 8);
}

// 6. Existing report schemas still normalize cleanly
{
  const sections = validateAndNormalizeSections([
    {
      type: 'bar_chart',
      title: 'Market Growth 2024-2028E',
      unit: '$B',
      chartData: [{ label: 'FY2024', value: 42 }, { label: 'FY2028E', value: 72 }],
      citations: [1],
    },
  ]);
  assert.equal(sections[0].type, 'bar_chart');
  assert.equal(sections[0].chartData[0].value, 42);
}

console.log('ALL_EXPORT_CHART_AND_DEPTH_REGRESSION_TESTS_PASSED');
