/**
 * Stage 2D: Deterministic Chart Builder & Post-Synthesis Chart Lock.
 * Builds chart datasets strictly from validated calculationEngine outputs
 * so the LLM writer never invents or alters chart numbers.
 */

export function buildValidatedCharts(calculated, validation) {
  if (!calculated) return { charts: {}, factSheetText: '' };

  const charts = {};

  // 1. Annual Financial Trend Bar Chart
  if (Array.isArray(calculated.annualSeries) && calculated.annualSeries.length >= 2) {
    const metricLabel =
      calculated.topLineMetric === 'gross_bookings'
        ? 'Gross Bookings'
        : calculated.topLineMetric === 'gmv'
        ? 'GMV'
        : 'GAAP Revenue';

    const sourceIds = Array.from(
      new Set(calculated.annualSeries.map((a) => a.sourceId).filter(Boolean))
    );
    const modelIds = calculated.yoySeries.map((y) => y.modelId);
    if (calculated.historicalCagrPct !== null) modelIds.push('calc-hist-cagr');

    charts.bar_chart = {
      type: 'bar_chart',
      unit: calculated.unit,
      chartData: calculated.annualSeries.map((a) => ({
        label: a.period,
        value: Number(a.normalizedBillions.toFixed(2)),
      })),
      sourceNote: `Validated ${metricLabel} (${calculated.baseCurrency})${sourceIds.length ? ` [${sourceIds.join('][')}]` : ''}`,
      citations: sourceIds,
      validatedChart: true,
      calculationModelIds: modelIds,
    };
  }

  // 2. Operating Profit Waterfall Bridge
  if (calculated.waterfall?.steps?.length >= 3) {
    charts.waterfall_chart = {
      type: 'waterfall_chart',
      unit: calculated.waterfall.unit,
      steps: calculated.waterfall.steps,
      citations: calculated.waterfall.sourceIds,
      validatedChart: true,
      calculationModelIds: [calculated.waterfall.modelId],
    };
  }

  // 3. Validated TAM / SAM / SOM Market Sizing Funnel
  if (calculated.marketSizing?.tam || calculated.marketSizing?.sam || calculated.marketSizing?.som) {
    const ms = calculated.marketSizing;
    const chartData = [];
    if (ms.tam) chartData.push({ label: `TAM (${ms.targetYear})`, value: ms.tam.valueBillions });
    if (ms.sam) chartData.push({ label: `SAM (${ms.targetYear})`, value: ms.sam.valueBillions });
    if (ms.som) chartData.push({ label: `SOM (${ms.targetYear})`, value: ms.som.valueBillions });

    charts.market_sizing = {
      type: 'market_sizing',
      tam: ms.tam ? { value: `${ms.tam.display} (Est.)`, description: ms.tam.description } : undefined,
      sam: ms.sam ? { value: `${ms.sam.display} (Est.)`, description: ms.sam.description } : undefined,
      som: ms.som ? { value: `${ms.som.display} (Est.)`, description: ms.som.description } : undefined,
      cagr: ms.cagrPct !== null ? `${ms.cagrPct}% (Est.)` : '',
      methodology: ms.methodology,
      assumptions: ms.assumptions,
      chartData,
      unit: ms.unit,
      citations: ms.sourceIds,
      validatedChart: true,
      calculationModelIds: [ms.modelId, ...(ms.impliedMarketSharePct !== null ? ['calc-market-share'] : [])],
    };
  }

  // 4. Validated Scenario & Sensitivity Table
  if (calculated.projections?.scenarios?.length >= 2) {
    const p = calculated.projections;
    charts.scenario_table = {
      type: 'scenario_table',
      description: `${p.horizonYears}-year deterministic sensitivity model (FY${p.baseYear}–${p.targetYear}E). Methodology: ${p.methodology}`,
      scenarios: p.scenarios.map((sc) => ({
        name: sc.name,
        probability: sc.probability,
        keyDrivers: sc.keyDrivers,
        financialOutcome: sc.financialOutcome,
        strategicImplication: sc.strategicImplication,
      })),
      sensitivityMatrix: p.sensitivityMatrix,
      validatedChart: true,
      calculationModelIds: [p.modelId],
    };
  }

  // Build strict Validated Quantitative Fact Sheet for Stage 3 LLM Writer
  const lines = [
    `BASE CURRENCY: ${calculated.baseCurrency} | TOP-LINE METRIC: ${calculated.topLineMetric}`,
    `VALIDATION STATUS: ${validation.status.toUpperCase()} (${validation.passedCount}/${validation.totalChecks} checks passed)`,
  ];

  if (calculated.annualSeries.length > 0) {
    lines.push(
      `VALIDATED ANNUAL ${calculated.topLineMetric.toUpperCase()} SERIES (${calculated.unit}): ` +
        calculated.annualSeries.map((a) => `${a.period}=${a.normalizedBillions}`).join(', ')
    );
  }
  if (calculated.yoySeries.length > 0) {
    lines.push(
      `VALIDATED YOY GROWTH: ` + calculated.yoySeries.map((y) => `${y.period}=${y.yoyPct}%`).join(', ')
    );
  }
  if (calculated.historicalCagrPct !== null) {
    lines.push(`VALIDATED HISTORICAL CAGR: ${calculated.historicalCagrPct}%`);
  }
  if (Object.keys(calculated.ratios).length > 0) {
    lines.push(`VALIDATED RATIOS: ${JSON.stringify(calculated.ratios)}`);
  }
  if (calculated.waterfall) {
    lines.push(`VALIDATED WATERFALL STEPS (${calculated.waterfall.unit}): ${JSON.stringify(calculated.waterfall.steps)}`);
  }
  if (calculated.marketSizing) {
    lines.push(
      `VALIDATED TAM/SAM/SOM (${calculated.marketSizing.unit}, basis=${calculated.marketSizing.marketMetricBasis}): ` +
        JSON.stringify({
          tam: calculated.marketSizing.tam?.display,
          sam: calculated.marketSizing.sam?.display,
          som: calculated.marketSizing.som?.display,
          cagr: calculated.marketSizing.cagrPct ? `${calculated.marketSizing.cagrPct}%` : null,
          samPctOfTam: calculated.marketSizing.samPctOfTam,
          somPctOfSam: calculated.marketSizing.somPctOfSam,
          impliedMarketSharePct: calculated.marketSizing.impliedMarketSharePct,
          methodology: calculated.marketSizing.methodology,
          assumptions: calculated.marketSizing.assumptions,
        })
    );
  }
  if (calculated.projections) {
    lines.push(
      `VALIDATED SCENARIO OUTPUTS: ` +
        calculated.projections.scenarios
          .map((s) => `${s.name} (${s.probability}): ${s.financialOutcome}`)
          .join(' | ')
    );
  }
  if (validation.blockedCalculations?.length > 0) {
    lines.push(`BLOCKED / FORBIDDEN COMPARISONS (DO NOT COMPUTE OR CLAIM): ${validation.blockedCalculations.join(' ; ')}`);
  }

  return {
    charts,
    factSheetText: lines.join('\n'),
  };
}

/**
 * Reconciles bar_chart narrative insight figures against the authoritative chartData series
 * and deterministically verifies CAGR math.
 * Example: fixes decimal typos like "$4.2B ... to $72B" when chartData starts at 42 and ends at 72.
 */
export function reconcileBarChartNarrative(section = {}) {
  const data = Array.isArray(section?.chartData) ? section.chartData : [];
  if (data.length < 2) return section;

  const firstVal = Number(data[0]?.value);
  const lastVal = Number(data[data.length - 1]?.value);
  if (!Number.isFinite(firstVal) || !Number.isFinite(lastVal) || firstVal <= 0 || lastVal <= 0) {
    return section;
  }

  const years = data.length - 1;
  const computedCagrPct = Number(((Math.pow(lastVal / firstVal, 1 / years) - 1) * 100).toFixed(1));
  const unit = String(section.unit || '$B').trim();
  const unitPrefix = unit.startsWith('$') ? '$' : '';
  const unitSuffix = unit.startsWith('$') ? unit.slice(1) : ` ${unit}`;

  let nextInsight = String(section.insight || '');
  const corrections = [];

  if (nextInsight) {
    // Detect exact 10x decimal shift typos (e.g., 4.2 when authoritative value is 42)
    const tenthFirst = Number((firstVal / 10).toFixed(2));
    if (tenthFirst > 0 && Number.isInteger(firstVal)) {
      const escaped = String(tenthFirst).replace('.', '\\.');
      const re = new RegExp(`\\$${escaped}\\s*${unitSuffix.trim()}\\b`, 'gi');
      if (re.test(nextInsight)) {
        const replacement = `${unitPrefix}${firstVal}${unitSuffix}`;
        nextInsight = nextInsight.replace(re, replacement);
        corrections.push(`Reconciled narrative decimal typo ($${tenthFirst}${unitSuffix.trim()} → ${replacement}) to match chart dataset.`);
      }
    }
  }

  return {
    ...section,
    insight: nextInsight,
    computedCagrPct,
    narrativeCorrections: corrections.length > 0 ? corrections : undefined,
  };
}

/**
 * Post-Synthesis Chart Lock:
 * Locks validated deterministic datasets into the synthesized sections so LLM prose
 * cannot override validated chart figures, waterfall math, TAM/SAM/SOM tiers, or scenario outcomes.
 */
export function lockValidatedChartsIntoSections(sections = [], validatedCharts = {}) {
  if (!Array.isArray(sections)) return [];
  const charts = validatedCharts?.charts || {};

  return sections.map((sec) => {
    if (!sec || typeof sec !== 'object') return sec;

    if (sec.type === 'bar_chart') {
      const merged = charts.bar_chart
        ? {
            ...sec,
            unit: charts.bar_chart.unit,
            chartData: charts.bar_chart.chartData,
            sourceNote: charts.bar_chart.sourceNote,
            citations: Array.from(new Set([...(sec.citations || []), ...charts.bar_chart.citations])),
            validatedChart: true,
            calculationModelIds: charts.bar_chart.calculationModelIds,
          }
        : sec;
      return reconcileBarChartNarrative(merged);
    }

    if (sec.type === 'waterfall_chart' && charts.waterfall_chart) {
      return {
        ...sec,
        unit: charts.waterfall_chart.unit,
        steps: charts.waterfall_chart.steps,
        citations: Array.from(new Set([...(sec.citations || []), ...charts.waterfall_chart.citations])),
        validatedChart: true,
        calculationModelIds: charts.waterfall_chart.calculationModelIds,
      };
    }

    if (sec.type === 'market_sizing' && charts.market_sizing) {
      return {
        ...sec,
        tam: charts.market_sizing.tam || sec.tam,
        sam: charts.market_sizing.sam || sec.sam,
        som: charts.market_sizing.som || sec.som,
        cagr: charts.market_sizing.cagr || sec.cagr,
        methodology: charts.market_sizing.methodology || sec.methodology,
        assumptions: charts.market_sizing.assumptions?.length ? charts.market_sizing.assumptions : sec.assumptions,
        chartData: charts.market_sizing.chartData?.length ? charts.market_sizing.chartData : sec.chartData,
        unit: charts.market_sizing.unit || sec.unit,
        citations: Array.from(new Set([...(sec.citations || []), ...(charts.market_sizing.citations || [])])),
        validatedChart: true,
        calculationModelIds: charts.market_sizing.calculationModelIds,
      };
    }

    if (sec.type === 'scenario_table' && charts.scenario_table) {
      return {
        ...sec,
        description: sec.description || charts.scenario_table.description,
        scenarios: charts.scenario_table.scenarios,
        sensitivityMatrix: charts.scenario_table.sensitivityMatrix,
        validatedChart: true,
        calculationModelIds: charts.scenario_table.calculationModelIds,
      };
    }

    return sec;
  });
}
