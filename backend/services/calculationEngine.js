import { areMetricsComparable, toBillions } from './financialDefinitions.js';

function round2(n) {
  return Number(Number(n).toFixed(2));
}

function formatCompactCurrency(billionsVal, currency = 'USD') {
  if (typeof billionsVal !== 'number' || !Number.isFinite(billionsVal)) return 'N/A';
  const sym = currency === 'INR' ? '₹' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  const abs = Math.abs(billionsVal);
  const sign = billionsVal < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}${sym}${round2(abs / 1000)}T`;
  if (abs >= 1) return `${sign}${sym}${round2(abs)}B`;
  if (abs >= 0.001) return `${sign}${sym}${round2(abs * 1000)}M`;
  return `${sign}${sym}${round2(abs * 1e9).toLocaleString('en-US')}`;
}

export function currencySymbolFor(currency = 'USD') {
  if (currency === 'INR') return '₹';
  if (currency === 'EUR') return '€';
  if (currency === 'GBP') return '£';
  return '$';
}

function pickPrimaryMetricSeries(observations, company, metricCandidates) {
  const companyLower = String(company || '').toLowerCase();
  for (const metric of metricCandidates) {
    const matches = observations.filter(
      (o) =>
        o.metric === metric &&
        o.periodType === 'FY' &&
        Number.isInteger(o.fiscalYear) &&
        typeof o.normalizedBillions === 'number' &&
        (o.entity.toLowerCase().includes(companyLower) || companyLower.includes(o.entity.toLowerCase()))
    );
    if (matches.length > 0) {
      return { metric, rows: matches };
    }
  }
  return { metric: metricCandidates[0], rows: [] };
}

function deduplicateByYear(rows, baseCurrency) {
  const byYear = new Map();
  const currencyMismatches = [];

  for (const row of rows) {
    if (row.currency !== baseCurrency) {
      currencyMismatches.push(row);
      continue;
    }
    const existing = byYear.get(row.fiscalYear);
    if (!existing || (existing.isEstimate && !row.isEstimate) || (existing.basis !== 'GAAP' && row.basis === 'GAAP')) {
      byYear.set(row.fiscalYear, row);
    }
  }
  const sorted = Array.from(byYear.values()).sort((a, b) => a.fiscalYear - b.fiscalYear);
  return { sorted, currencyMismatches };
}

function findMetricForYear(observations, company, metric, year, baseCurrency) {
  const companyLower = String(company || '').toLowerCase();
  const matches = observations.filter(
    (o) =>
      o.metric === metric &&
      o.periodType === 'FY' &&
      o.fiscalYear === year &&
      o.currency === baseCurrency &&
      typeof o.normalizedBillions === 'number' &&
      (o.entity.toLowerCase().includes(companyLower) || companyLower.includes(o.entity.toLowerCase()))
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => (a.basis === 'GAAP' ? -1 : 1) - (b.basis === 'GAAP' ? -1 : 1));
  return matches[0];
}

/**
 * Stage 2B: Deterministic Calculation Engine.
 * Performs all financial ratios, YoY growth, CAGRs, waterfall bridges,
 * Expedia-safe market-share checks, TAM/SAM/SOM math, and 2D sensitivity modeling.
 */
export function runCalculationEngine(dataset, secData = null) {
  const {
    company,
    observations = [],
    marketSizingInputs = {},
    projectionInputs = {},
    positioningInputs = [],
  } = dataset || {};

  const calculationModels = [];
  const comparabilityAlerts = [];
  const currencyAlerts = [];

  // Determine base currency from primary GAAP/reported observations
  const targetObs = observations.filter((o) => {
    const e = o.entity.toLowerCase();
    const c = String(company || '').toLowerCase();
    return e.includes(c) || c.includes(e);
  });
  const primaryBaseObs = targetObs.find((o) => o.basis === 'GAAP') || targetObs[0] || observations[0];
  const baseCurrency = primaryBaseObs?.currency || marketSizingInputs?.currency || 'USD';

  // 1. Primary Annual Top-Line Series (prefer recognized revenue; fall back to gross_bookings/gmv only explicitly tagged)
  const { metric: topLineMetric, rows: rawTopLine } = pickPrimaryMetricSeries(observations, company, [
    'revenue',
    'arr',
    'gross_bookings',
    'gmv',
  ]);
  const { sorted: annualSeries, currencyMismatches } = deduplicateByYear(rawTopLine, baseCurrency);

  if (currencyMismatches.length > 0) {
    currencyAlerts.push(
      `Excluded ${currencyMismatches.length} ${topLineMetric} datapoint(s) in non-base currency (${[
        ...new Set(currencyMismatches.map((m) => m.currency)),
      ].join(', ')}) from ${baseCurrency} time series.`
    );
  }

  // Check if both recognized revenue AND gross_bookings/gmv exist (e.g., Expedia, Uber, Airbnb)
  const latestTopLine = annualSeries[annualSeries.length - 1] || null;
  const latestYear = latestTopLine?.fiscalYear || null;

  const revObs = latestYear ? findMetricForYear(observations, company, 'revenue', latestYear, baseCurrency) : null;
  const bookingsObs = latestYear
    ? findMetricForYear(observations, company, 'gross_bookings', latestYear, baseCurrency) ||
      findMetricForYear(observations, company, 'gmv', latestYear, baseCurrency)
    : null;

  // 2. Deterministic YoY Growth & Historical CAGR
  const yoySeries = [];
  for (let i = 1; i < annualSeries.length; i++) {
    const prev = annualSeries[i - 1];
    const curr = annualSeries[i];
    if (curr.fiscalYear - prev.fiscalYear === 1 && prev.normalizedBillions > 0) {
      const yoyPct = round2(((curr.normalizedBillions - prev.normalizedBillions) / Math.abs(prev.normalizedBillions)) * 100);
      const modelId = `calc-yoy-${curr.fiscalYear}`;
      yoySeries.push({ year: curr.fiscalYear, period: curr.period, yoyPct, modelId });
      calculationModels.push({
        id: modelId,
        metric: `${topLineMetric}_yoy_growth`,
        label: `${curr.period} YoY ${topLineMetric.replace(/_/g, ' ')} Growth`,
        formula: `((${curr.period} - ${prev.period}) / |${prev.period}|) * 100`,
        inputs: {
          current: curr.normalizedBillions,
          previous: prev.normalizedBillions,
          unit: `${baseCurrency}B`,
        },
        result: `${yoyPct}%`,
        unit: '%',
        period: curr.period,
        sourceIds: [curr.sourceId, prev.sourceId].filter(Boolean),
        validated: true,
      });
    }
  }

  let historicalCagrPct = null;
  if (annualSeries.length >= 2) {
    const first = annualSeries[0];
    const last = annualSeries[annualSeries.length - 1];
    const spanYears = last.fiscalYear - first.fiscalYear;
    if (spanYears >= 1 && first.normalizedBillions > 0 && last.normalizedBillions > 0) {
      historicalCagrPct = round2((Math.pow(last.normalizedBillions / first.normalizedBillions, 1 / spanYears) - 1) * 100);
      calculationModels.push({
        id: 'calc-hist-cagr',
        metric: `${topLineMetric}_historical_cagr`,
        label: `${first.period}–${last.period} Historical CAGR`,
        formula: `((End / Start)^(1 / Years) - 1) * 100`,
        inputs: {
          startValue: first.normalizedBillions,
          endValue: last.normalizedBillions,
          years: spanYears,
          unit: `${baseCurrency}B`,
        },
        result: `${historicalCagrPct}%`,
        unit: '%',
        period: `${first.period}–${last.period}`,
        sourceIds: [first.sourceId, last.sourceId].filter(Boolean),
        validated: true,
      });
    }
  }

  // 3. Standardised Latest-Year Ratios, Take Rate, EBITDA & Waterfall Bridge
  const ratios = {};
  let waterfall = null;

  if (latestYear && revObs && revObs.normalizedBillions > 0) {
    const revB = revObs.normalizedBillions;
    const costObs = findMetricForYear(observations, company, 'cost_of_revenue', latestYear, baseCurrency);
    let gpObs = findMetricForYear(observations, company, 'gross_profit', latestYear, baseCurrency);
    const opObs = findMetricForYear(observations, company, 'operating_income', latestYear, baseCurrency);
    const netObs = findMetricForYear(observations, company, 'net_income', latestYear, baseCurrency);
    const rndObs = findMetricForYear(observations, company, 'rnd_expense', latestYear, baseCurrency);
    const sgaObs = findMetricForYear(observations, company, 'sga_expense', latestYear, baseCurrency);
    const daObs = findMetricForYear(observations, company, 'depreciation_amortization', latestYear, baseCurrency);
    let ebitdaObs = findMetricForYear(observations, company, 'ebitda', latestYear, baseCurrency);

    // Derive Gross Profit deterministically if Revenue & Cost of Revenue exist without explicit Gross Profit
    let derivedGpBillions = gpObs?.normalizedBillions ?? null;
    if (derivedGpBillions === null && costObs) {
      derivedGpBillions = round2(revB - costObs.normalizedBillions);
      calculationModels.push({
        id: 'calc-gross-profit',
        metric: 'gross_profit',
        label: `FY${latestYear} Gross Profit`,
        formula: 'Revenue - Cost of Revenue',
        inputs: { revenue: revB, costOfRevenue: costObs.normalizedBillions, unit: `${baseCurrency}B` },
        result: formatCompactCurrency(derivedGpBillions, baseCurrency),
        unit: `${baseCurrency}B`,
        period: `FY${latestYear}`,
        sourceIds: [revObs.sourceId, costObs.sourceId].filter(Boolean),
        validated: true,
      });
    }

    if (derivedGpBillions !== null) {
      const gmPct = round2((derivedGpBillions / revB) * 100);
      ratios.grossMarginPct = gmPct;
      calculationModels.push({
        id: 'calc-gross-margin',
        metric: 'gross_margin',
        label: `FY${latestYear} Gross Margin`,
        formula: '(Gross Profit / Revenue) * 100',
        inputs: { grossProfit: derivedGpBillions, revenue: revB },
        result: `${gmPct}%`,
        unit: '%',
        period: `FY${latestYear}`,
        sourceIds: [gpObs?.sourceId || revObs.sourceId, revObs.sourceId].filter(Boolean),
        validated: true,
      });
    }

    if (opObs) {
      const opMarginPct = round2((opObs.normalizedBillions / revB) * 100);
      ratios.operatingMarginPct = opMarginPct;
      calculationModels.push({
        id: 'calc-operating-margin',
        metric: 'operating_margin',
        label: `FY${latestYear} Operating Margin (EBIT)`,
        formula: '(Operating Income / Revenue) * 100',
        inputs: { operatingIncome: opObs.normalizedBillions, revenue: revB },
        result: `${opMarginPct}%`,
        unit: '%',
        period: `FY${latestYear}`,
        sourceIds: [opObs.sourceId, revObs.sourceId].filter(Boolean),
        validated: true,
      });

      // Deterministic EBITDA bridge (Operating Income + D&A) if not separately reported
      if (!ebitdaObs && daObs) {
        const ebitdaVal = round2(opObs.normalizedBillions + daObs.normalizedBillions);
        const ebitdaMarginPct = round2((ebitdaVal / revB) * 100);
        ratios.ebitdaBillions = ebitdaVal;
        ratios.ebitdaMarginPct = ebitdaMarginPct;
        calculationModels.push({
          id: 'calc-ebitda',
          metric: 'ebitda',
          label: `FY${latestYear} EBITDA`,
          formula: 'Operating Income (EBIT) + Depreciation & Amortization',
          inputs: {
            operatingIncome: opObs.normalizedBillions,
            depreciationAmortization: daObs.normalizedBillions,
            unit: `${baseCurrency}B`,
          },
          result: formatCompactCurrency(ebitdaVal, baseCurrency),
          unit: `${baseCurrency}B`,
          period: `FY${latestYear}`,
          sourceIds: [opObs.sourceId, daObs.sourceId].filter(Boolean),
          validated: true,
        });
      }
    }

    if (ebitdaObs) {
      const ebitdaMarginPct = round2((ebitdaObs.normalizedBillions / revB) * 100);
      ratios.ebitdaBillions = ebitdaObs.normalizedBillions;
      ratios.ebitdaMarginPct = ebitdaMarginPct;
      calculationModels.push({
        id: 'calc-ebitda-margin',
        metric: 'ebitda_margin',
        label: `FY${latestYear} EBITDA Margin`,
        formula: '(EBITDA / Revenue) * 100',
        inputs: { ebitda: ebitdaObs.normalizedBillions, revenue: revB },
        result: `${ebitdaMarginPct}%`,
        unit: '%',
        period: `FY${latestYear}`,
        sourceIds: [ebitdaObs.sourceId, revObs.sourceId].filter(Boolean),
        validated: true,
      });
    }

    if (netObs) {
      const netMarginPct = round2((netObs.normalizedBillions / revB) * 100);
      ratios.netMarginPct = netMarginPct;
      calculationModels.push({
        id: 'calc-net-margin',
        metric: 'net_margin',
        label: `FY${latestYear} Net Profit Margin`,
        formula: '(Net Income / Revenue) * 100',
        inputs: { netIncome: netObs.normalizedBillions, revenue: revB },
        result: `${netMarginPct}%`,
        unit: '%',
        period: `FY${latestYear}`,
        sourceIds: [netObs.sourceId, revObs.sourceId].filter(Boolean),
        validated: true,
      });
    }

    if (bookingsObs && bookingsObs.normalizedBillions > 0) {
      const takeRatePct = round2((revB / bookingsObs.normalizedBillions) * 100);
      ratios.takeRatePct = takeRatePct;
      calculationModels.push({
        id: 'calc-take-rate',
        metric: 'take_rate',
        label: `FY${latestYear} Implied Take Rate`,
        formula: `(Recognized Revenue / ${bookingsObs.metric === 'gmv' ? 'GMV' : 'Gross Bookings'}) * 100`,
        inputs: { revenue: revB, grossVolume: bookingsObs.normalizedBillions },
        result: `${takeRatePct}%`,
        unit: '%',
        period: `FY${latestYear}`,
        sourceIds: [revObs.sourceId, bookingsObs.sourceId].filter(Boolean),
        validated: true,
      });
    }

    // Build mathematically exact Waterfall Bridge if Revenue + (Gross Profit or Cost) + Operating Income exist
    const cogsVal = costObs
      ? round2(costObs.normalizedBillions)
      : derivedGpBillions !== null
      ? round2(revB - derivedGpBillions)
      : null;

    if (cogsVal !== null && derivedGpBillions !== null && opObs) {
      const steps = [
        { label: `Total Revenue (FY${latestYear})`, value: round2(revB), kind: 'start' },
        { label: 'Cost of Revenue', value: round2(-Math.abs(cogsVal)), kind: 'negative' },
        { label: 'Gross Profit', value: round2(revB - Math.abs(cogsVal)), kind: 'total' },
      ];
      let running = round2(revB - Math.abs(cogsVal));
      if (rndObs) {
        const v = round2(-Math.abs(rndObs.normalizedBillions));
        steps.push({ label: 'R&D Expense', value: v, kind: 'negative' });
        running = round2(running + v);
      }
      if (sgaObs) {
        const v = round2(-Math.abs(sgaObs.normalizedBillions));
        steps.push({ label: 'SG&A Expense', value: v, kind: 'negative' });
        running = round2(running + v);
      }
      const residual = round2(opObs.normalizedBillions - running);
      if (Math.abs(residual) >= 0.02) {
        steps.push({
          label: residual < 0 ? 'Other OpEx' : 'Other Op. Items',
          value: residual,
          kind: residual < 0 ? 'negative' : 'positive',
        });
      }
      steps.push({ label: 'Operating Income', value: round2(opObs.normalizedBillions), kind: 'total' });

      waterfall = {
        unit: `${currencySymbolFor(baseCurrency)}B`,
        period: `FY${latestYear}`,
        steps,
        sourceIds: [revObs.sourceId, opObs.sourceId].filter(Boolean),
        modelId: 'calc-waterfall-bridge',
      };

      calculationModels.push({
        id: 'calc-waterfall-bridge',
        metric: 'operating_income_bridge',
        label: `FY${latestYear} Operating Profit Bridge`,
        formula: 'Revenue - COGS = Gross Profit; Gross Profit - OpEx = Operating Income',
        inputs: {
          revenue: round2(revB),
          costOfRevenue: round2(cogsVal),
          operatingIncome: round2(opObs.normalizedBillions),
        },
        result: formatCompactCurrency(opObs.normalizedBillions, baseCurrency),
        unit: `${baseCurrency}B`,
        period: `FY${latestYear}`,
        sourceIds: waterfall.sourceIds,
        validated: true,
      });
    }
  }

  // 4. TAM / SAM / SOM & Expedia-Safe Market Share
  const mCurrency = marketSizingInputs?.currency || baseCurrency;
  const mUnitScale = marketSizingInputs?.unitScale || 'billions';
  const mSym = currencySymbolFor(mCurrency);
  const resolveTierBillions = (t) =>
    typeof t?.normalizedBillions === 'number'
      ? t.normalizedBillions
      : typeof t?.value === 'number'
      ? toBillions(t.value, mUnitScale)
      : null;
  const rawTam = resolveTierBillions(marketSizingInputs?.tam);
  const rawSam = resolveTierBillions(marketSizingInputs?.sam);
  const rawSom = resolveTierBillions(marketSizingInputs?.som);

  let marketSizing = null;
  if (rawTam || rawSam || rawSom) {
    // Enforce funnel ordering deterministically if an LLM input violated TAM >= SAM >= SOM
    const tamB = rawTam;
    let samB = rawSam;
    let somB = rawSom;

    if (tamB && samB && samB > tamB) {
      comparabilityAlerts.push(`Corrected SAM (${samB}B) > TAM (${tamB}B) mismatch; capped SAM to TAM.`);
      samB = tamB;
    }
    if (samB && somB && somB > samB) {
      comparabilityAlerts.push(`Corrected SOM (${somB}B) > SAM (${samB}B) mismatch; capped SOM to SAM.`);
      somB = samB;
    }

    const samPctOfTam = tamB && samB ? round2((samB / tamB) * 100) : null;
    const somPctOfSam = samB && somB ? round2((somB / samB) * 100) : null;

    // Expedia Rule: check comparability between target company's primary metric and marketSizing metric basis
    const marketBasisMetric = marketSizingInputs.marketMetricBasis === 'gross_volume' ? 'gross_bookings' : 'revenue';
    const compCheck = areMetricsComparable(topLineMetric, marketBasisMetric);
    let impliedMarketSharePct = null;

    if (!compCheck.comparable) {
      comparabilityAlerts.push(
        `Expedia Comparability Guard: ${compCheck.reason} Direct market share (${topLineMetric} / ${marketSizingInputs.marketMetricBasis}) was blocked.`
      );
    } else if (latestTopLine && samB && latestTopLine.currency === mCurrency) {
      impliedMarketSharePct = round2((latestTopLine.normalizedBillions / samB) * 100);
      calculationModels.push({
        id: 'calc-market-share',
        metric: 'implied_market_share',
        label: `Implied Share of SAM (${latestTopLine.period})`,
        formula: `(${topLineMetric} / SAM) * 100`,
        inputs: {
          companyMetric: latestTopLine.normalizedBillions,
          metricBasis: topLineMetric,
          sam: samB,
          currency: mCurrency,
        },
        result: `${impliedMarketSharePct}%`,
        unit: '%',
        period: latestTopLine.period,
        sourceIds: [latestTopLine.sourceId, marketSizingInputs?.sam?.sourceId].filter(Boolean),
        validated: true,
      });
    }

    const methodology =
      marketSizingInputs.methodology ||
      (samPctOfTam !== null && somPctOfSam !== null
        ? `Top-down & serviceable funnel: SAM = ${samPctOfTam}% of TAM; SOM = ${somPctOfSam}% of SAM`
        : 'Bottom-up & top-down addressable market triangulation');

    const assumptions =
      marketSizingInputs.assumptions?.length > 0
        ? marketSizingInputs.assumptions
        : [
            `Market figures normalized to ${mCurrency} billions (${marketSizingInputs.marketMetricBasis || 'recognized_revenue'} basis).`,
            samPctOfTam !== null ? `Serviceable scope represents ${samPctOfTam}% of TAM.` : 'Scope constrained by active geographic & product footprint.',
          ];

    marketSizing = {
      currency: mCurrency,
      unit: `${mSym}B`,
      marketMetricBasis: marketSizingInputs.marketMetricBasis || 'recognized_revenue',
      targetYear: marketSizingInputs.targetYear || '2028E',
      tam: tamB ? { valueBillions: round2(tamB), display: formatCompactCurrency(tamB, mCurrency), description: marketSizingInputs.tam?.description || '' } : null,
      sam: samB ? { valueBillions: round2(samB), display: formatCompactCurrency(samB, mCurrency), description: marketSizingInputs.sam?.description || '' } : null,
      som: somB ? { valueBillions: round2(somB), display: formatCompactCurrency(somB, mCurrency), description: marketSizingInputs.som?.description || '' } : null,
      samPctOfTam,
      somPctOfSam,
      cagrPct: marketSizingInputs.reportedCagrPct,
      impliedMarketSharePct,
      methodology,
      assumptions,
      sourceIds: [
        marketSizingInputs?.tam?.sourceId,
        marketSizingInputs?.sam?.sourceId,
        marketSizingInputs?.som?.sourceId,
      ].filter(Boolean),
      modelId: 'calc-tam-sam-som',
    };

    calculationModels.push({
      id: 'calc-tam-sam-som',
      metric: 'tam_sam_som_funnel',
      label: `TAM / SAM / SOM Funnel (${marketSizing.targetYear})`,
      formula: 'SOM <= SAM <= TAM; SAM Share = (SAM/TAM)*100; SOM Share = (SOM/SAM)*100',
      inputs: {
        tamBillions: tamB,
        samBillions: samB,
        somBillions: somB,
        basis: marketSizing.marketMetricBasis,
        currency: mCurrency,
      },
      result: `${marketSizing.tam?.display || 'N/A'} / ${marketSizing.sam?.display || 'N/A'} / ${marketSizing.som?.display || 'N/A'}`,
      unit: `${mCurrency}B`,
      period: marketSizing.targetYear,
      sourceIds: marketSizing.sourceIds,
      validated: true,
    });
  }

  // 5. Deterministic Projections & 2D Sensitivity Analysis
  let projections = null;
  const projBaseVal =
    latestTopLine?.normalizedBillions ??
    (typeof projectionInputs.baseValue === 'number' && projectionInputs.baseValue > 0
      ? projectionInputs.baseValue
      : null);

  if (projBaseVal && Array.isArray(projectionInputs.scenarios) && projectionInputs.scenarios.length >= 2) {
    const baseYear = latestYear || projectionInputs.baseYear || new Date().getFullYear();
    const targetYear = Math.max(baseYear + 1, projectionInputs.targetYear || baseYear + 3);
    const horizonYears = targetYear - baseYear;

    const computedScenarios = projectionInputs.scenarios.map((sc) => {
      const cagr = Number(sc.cagrPct ?? 12);
      const margin = Number(sc.targetMarginPct ?? ratios.operatingMarginPct ?? 18);
      const prob = Number(sc.probabilityPct ?? 33);
      const projectedTopLine = round2(projBaseVal * Math.pow(1 + cagr / 100, horizonYears));
      const projectedProfit = round2(projectedTopLine * (margin / 100));

      return {
        name: sc.name || 'Scenario',
        probabilityPct: prob,
        probability: `${prob}% (Est.)`,
        cagrPct: round2(cagr),
        targetMarginPct: round2(margin),
        projectedTopLineBillions: projectedTopLine,
        projectedProfitBillions: projectedProfit,
        keyDrivers: Array.isArray(sc.keyDrivers) ? sc.keyDrivers : [],
        financialOutcome: `${topLineMetric === 'gross_bookings' ? 'Gross Bookings' : 'Revenue'} ~${formatCompactCurrency(
          projectedTopLine,
          baseCurrency
        )} (${round2(cagr)}% CAGR), Margin ~${round2(margin)}% (~${formatCompactCurrency(projectedProfit, baseCurrency)} Op. Profit) (Est.)`,
        strategicImplication: sc.strategicImplication || '',
      };
    });

    // Build 3x3 Sensitivity Matrix around Base Case
    const baseScenario =
      computedScenarios.find((s) => /base/i.test(s.name)) ||
      computedScenarios[Math.floor(computedScenarios.length / 2)];
    const cagrGrid = [
      round2(baseScenario.cagrPct - 5),
      round2(baseScenario.cagrPct),
      round2(baseScenario.cagrPct + 5),
    ];
    const marginGrid = [
      round2(Math.max(1, baseScenario.targetMarginPct - 4)),
      round2(baseScenario.targetMarginPct),
      round2(baseScenario.targetMarginPct + 4),
    ];

    const sensitivityMatrix = {
      rowLabel: `${horizonYears}-Yr ${topLineMetric.replace(/_/g, ' ')} CAGR`,
      colLabel: 'Target Operating Margin',
      baseValueDisplay: formatCompactCurrency(projBaseVal, baseCurrency),
      baseYear: `FY${baseYear}`,
      targetYear: `${targetYear}E`,
      columns: marginGrid.map((m) => `${m}% Margin`),
      rows: cagrGrid.map((g) => {
        const revProj = round2(projBaseVal * Math.pow(1 + g / 100, horizonYears));
        return {
          cagrLabel: `${g}% CAGR (${formatCompactCurrency(revProj, baseCurrency)})`,
          cells: marginGrid.map((m) => ({
            topLine: formatCompactCurrency(revProj, baseCurrency),
            profit: formatCompactCurrency(round2(revProj * (m / 100)), baseCurrency),
          })),
        };
      }),
    };

    projections = {
      baseYear,
      targetYear,
      horizonYears,
      baseValueBillions: round2(projBaseVal),
      currency: baseCurrency,
      methodology:
        projectionInputs.methodology ||
        `Compound ${horizonYears}-year projection: Value(${targetYear}E) = Base(${baseYear}) * (1 + CAGR)^${horizonYears}; Profit = Projected Top-Line * Target Margin`,
      assumptions:
        projectionInputs.assumptions?.length > 0
          ? projectionInputs.assumptions
          : [`Anchored to FY${baseYear} baseline of ${formatCompactCurrency(projBaseVal, baseCurrency)}.`],
      scenarios: computedScenarios,
      sensitivityMatrix,
      modelId: 'calc-scenario-projections',
    };

    calculationModels.push({
      id: 'calc-scenario-projections',
      metric: 'scenario_projections',
      label: `FY${baseYear}–${targetYear}E Scenario & Sensitivity Model`,
      formula: `Projected = Base * (1 + CAGR)^${horizonYears}; OpProfit = Projected * Margin`,
      inputs: {
        baseValueBillions: round2(projBaseVal),
        horizonYears,
        baseCagrPct: baseScenario.cagrPct,
        baseMarginPct: baseScenario.targetMarginPct,
      },
      result: `${formatCompactCurrency(baseScenario.projectedTopLineBillions, baseCurrency)} Base (${targetYear}E)`,
      unit: `${baseCurrency}B`,
      period: `${baseYear}–${targetYear}E`,
      sourceIds: [latestTopLine?.sourceId].filter(Boolean),
      validated: true,
    });
  }

  return {
    company,
    baseCurrency,
    unit: `${currencySymbolFor(baseCurrency)}B`,
    topLineMetric,
    annualSeries,
    yoySeries,
    historicalCagrPct,
    ratios,
    waterfall,
    marketSizing,
    projections,
    positioningInputs,
    calculationModels,
    comparabilityAlerts,
    currencyAlerts,
  };
}
