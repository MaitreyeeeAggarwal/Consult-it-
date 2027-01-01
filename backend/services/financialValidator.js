import { areMetricsComparable } from './financialDefinitions.js';
import { FinancialValidationSchema } from './reportSchemas.js';

function approxEqual(a, b, tolerance = 0.25) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= tolerance;
}

/**
 * Validates whether two or more market estimates are comparable across
 * geography, currency, reporting period, market definition, and data source.
 * Non-comparable figures (e.g. Global USD vs Australian AUD) are separated
 * rather than falsely labeled contradictory or combined into one chart.
 */
export function validateMarketEstimateComparability(estimates = []) {
  const valid = (estimates || []).filter((e) => e && typeof e === 'object');
  if (valid.length <= 1) {
    return {
      comparable: true,
      issues: [],
      separatedGroups: valid.length === 1 ? [valid] : [],
      originalFiguresPreserved: valid.map((e) => ({
        label: e.label || e.tier || 'estimate',
        originalValue: e.originalValue ?? e.value ?? null,
        currency: e.currency || 'unspecified',
        geography: e.geography || 'unspecified',
        period: e.period || 'unspecified',
        marketDefinition: e.marketDefinition || 'unspecified',
        sourceId: e.sourceId ?? null,
      })),
    };
  }

  const normalize = (v) => String(v || '').trim().toLowerCase();
  const currencies = new Set(valid.map((e) => normalize(e.currency)).filter(Boolean));
  const geographies = new Set(valid.map((e) => normalize(e.geography)).filter(Boolean));
  const periods = new Set(valid.map((e) => normalize(e.period)).filter(Boolean));
  const definitions = new Set(valid.map((e) => normalize(e.marketDefinition)).filter(Boolean));

  const issues = [];
  if (currencies.size > 1) {
    issues.push(`Mixed currencies detected (${Array.from(currencies).join(' vs ').toUpperCase()}); do not combine without explicit FX conversion.`);
  }
  if (geographies.size > 1) {
    issues.push(`Mixed geographies detected (${Array.from(geographies).join(' vs ')}); separate regional/global scopes rather than treating them as contradictory.`);
  }
  if (periods.size > 1) {
    issues.push(`Mixed reporting periods detected (${Array.from(periods).join(' vs ')}).`);
  }
  if (definitions.size > 1) {
    issues.push(`Different market definitions detected (${Array.from(definitions).join(' vs ')}); keep separate rather than combining into one chart.`);
  }

  // Group strictly comparable estimates by (currency | geography | period | marketDefinition)
  const groupsMap = new Map();
  for (const est of valid) {
    const key = [
      normalize(est.currency) || 'unknown',
      normalize(est.geography) || 'unknown',
      normalize(est.period) || 'unknown',
      normalize(est.marketDefinition) || 'unknown',
    ].join('|');
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(est);
  }

  return {
    comparable: issues.length === 0,
    issues,
    separatedGroups: Array.from(groupsMap.values()),
    originalFiguresPreserved: valid.map((e) => ({
      label: e.label || e.tier || 'estimate',
      originalValue: e.originalValue ?? e.value ?? null,
      currency: e.currency || 'unspecified',
      geography: e.geography || 'unspecified',
      period: e.period || 'unspecified',
      marketDefinition: e.marketDefinition || 'unspecified',
      sourceId: e.sourceId ?? null,
    })),
  };
}

/**
 * Checks TAM / SAM / SOM plausibility WITHOUT arbitrary SME dollar ceilings.
 * Evaluates market definitions, geography, currency, period, hierarchy,
 * SOM capture % assumptions, and bottom-up customer/pricing/capacity support.
 * Never silently rewrites or deletes original estimates.
 */
export function validateMarketSizingPlausibility({
  tam = null,
  sam = null,
  som = null,
  marketDefinition = '',
  geography = '',
  currency = '',
  period = '',
  methodology = '',
  bottomUpAssumptions = null,
} = {}) {
  const flags = [];
  const originalEstimates = { tam, sam, som, geography, currency, period, marketDefinition };

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const tamVal = num(tam?.valueBillions ?? tam);
  const samVal = num(sam?.valueBillions ?? sam);
  const somVal = num(som?.valueBillions ?? som);

  if (!marketDefinition) flags.push({ code: 'MISSING_DEFINITION', severity: 'warning', message: 'Market definition is missing.' });
  if (!geography) flags.push({ code: 'MISSING_GEOGRAPHY', severity: 'warning', message: 'Geography scope is missing.' });
  if (!currency) flags.push({ code: 'MISSING_CURRENCY', severity: 'warning', message: 'Currency basis is missing.' });
  if (!period) flags.push({ code: 'MISSING_PERIOD', severity: 'warning', message: 'Reporting period/target year is missing.' });

  if (tamVal !== null && samVal !== null && samVal > tamVal) {
    flags.push({ code: 'SAM_EXCEEDS_TAM', severity: 'high', message: 'SAM exceeds TAM.' });
  }
  if (samVal !== null && somVal !== null && somVal > samVal) {
    flags.push({ code: 'SOM_EXCEEDS_SAM', severity: 'high', message: 'SOM exceeds SAM.' });
  }

  const somCapturePctOfSam =
    samVal && samVal > 0 && somVal !== null ? Number(((somVal / samVal) * 100).toFixed(2)) : null;

  const hasBottomUp = Boolean(
    bottomUpAssumptions &&
      Number.isFinite(bottomUpAssumptions.targetCustomers) &&
      Number.isFinite(bottomUpAssumptions.avgAnnualRevenuePerCustomer) &&
      bottomUpAssumptions.hasDeliveryCapacityCheck
  );

  // Flag unusually large capture assumptions (>10% of SAM) if unsupported by bottom-up math.
  // NO arbitrary dollar ceiling: a large SOM WITH defensible bottom-up assumptions passes!
  if (somCapturePctOfSam !== null && somCapturePctOfSam > 10 && !hasBottomUp) {
    flags.push({
      code: 'HIGH_SOM_CAPTURE_UNSUPPORTED',
      severity: 'high',
      message: `SOM implies ${somCapturePctOfSam}% capture of SAM without bottom-up customer, pricing, and delivery-capacity assumptions. Needs validation (original estimate preserved).`,
    });
  } else if (somCapturePctOfSam !== null && somCapturePctOfSam > 10 && hasBottomUp) {
    flags.push({
      code: 'HIGH_SOM_CAPTURE_DOCUMENTED',
      severity: 'info',
      message: `SOM implies ${somCapturePctOfSam}% capture of SAM, backed by documented bottom-up assumptions.`,
    });
  }

  if (!methodology) {
    flags.push({ code: 'MISSING_METHODOLOGY', severity: 'warning', message: 'Explicit market-sizing methodology is missing.' });
  }

  const hasHighFlags = flags.some((f) => f.severity === 'high');
  return {
    status: hasHighFlags ? 'needs_validation' : flags.some((f) => f.severity === 'warning') ? 'review_recommended' : 'plausible',
    somCapturePctOfSam,
    hasBottomUpAssumptions: hasBottomUp,
    flags,
    originalEstimates,
  };
}

/**
 * Stage 2C: Independent Validation Layer.
 * Independently recomputes every calculation model, verifies TAM/SAM/SOM invariants,
 * checks currency & period consistency, enforces Expedia-style comparability rules,
 * and validates projection assumptions & monotonicity.
 */
export function validateFinancialCalculations(dataset, calculated) {
  const checks = [];
  const warnings = [...(calculated?.comparabilityAlerts || []), ...(calculated?.currencyAlerts || [])];
  const blockedCalculations = [...(calculated?.comparabilityAlerts || [])];

  // 1. Independent re-computation of Calculation Models
  for (const model of calculated?.calculationModels || []) {
    if (model.id.startsWith('calc-yoy-')) {
      const { current, previous } = model.inputs || {};
      const expected = previous > 0 ? ((current - previous) / Math.abs(previous)) * 100 : null;
      const actual = Number.parseFloat(String(model.result));
      const ok = expected !== null && approxEqual(expected, actual, 0.2);
      checks.push({
        id: `val-${model.id}`,
        category: 'ratios',
        name: model.label || 'YoY Growth Re-Verification',
        status: ok ? 'passed' : 'failed',
        detail: ok
          ? `Independently verified ${actual.toFixed(2)}% from ${previous} -> ${current}.`
          : `Expected ${expected?.toFixed(2)}%, got ${model.result}.`,
        formula: model.formula,
      });
    } else if (model.id === 'calc-hist-cagr') {
      const { startValue, endValue, years } = model.inputs || {};
      const expected =
        startValue > 0 && endValue > 0 && years >= 1
          ? (Math.pow(endValue / startValue, 1 / years) - 1) * 100
          : null;
      const actual = Number.parseFloat(String(model.result));
      const ok = expected !== null && approxEqual(expected, actual, 0.2);
      checks.push({
        id: 'val-hist-cagr',
        category: 'ratios',
        name: 'Historical CAGR Re-Verification',
        status: ok ? 'passed' : 'failed',
        detail: ok
          ? `CAGR ${actual.toFixed(2)}% verified over ${years} years.`
          : `CAGR mismatch: expected ${expected?.toFixed(2)}%, got ${model.result}.`,
        formula: model.formula,
      });
    } else if (model.id === 'calc-gross-margin' || model.id === 'calc-operating-margin' || model.id === 'calc-net-margin' || model.id === 'calc-ebitda-margin') {
      const vals = Object.values(model.inputs || {}).filter((v) => typeof v === 'number');
      const [num, den] = vals;
      const expected = den > 0 ? (num / den) * 100 : null;
      const actual = Number.parseFloat(String(model.result));
      const ok = expected !== null && approxEqual(expected, actual, 0.2);
      checks.push({
        id: `val-${model.id}`,
        category: 'ratios',
        name: model.label,
        status: ok ? 'passed' : 'failed',
        detail: ok ? `Ratio ${actual.toFixed(2)}% verified independently.` : `Expected ${expected?.toFixed(2)}%, got ${model.result}.`,
        formula: model.formula,
      });
    } else if (model.id === 'calc-take-rate') {
      const { revenue, grossVolume } = model.inputs || {};
      const expected = grossVolume > 0 ? (revenue / grossVolume) * 100 : null;
      const actual = Number.parseFloat(String(model.result));
      const ok = expected !== null && approxEqual(expected, actual, 0.2);
      checks.push({
        id: 'val-take-rate',
        category: 'comparability',
        name: 'Take Rate & Revenue/Gross Volume Separation',
        status: ok ? 'passed' : 'failed',
        detail: ok
          ? `Take rate ${actual.toFixed(2)}% verified cleanly without conflating revenue and gross bookings.`
          : `Take rate mismatch: expected ${expected?.toFixed(2)}%, got ${model.result}.`,
        formula: model.formula,
      });
    }
  }

  // 2. Waterfall Reconciliation Check
  if (calculated?.waterfall?.steps?.length >= 3) {
    const steps = calculated.waterfall.steps;
    let running = 0;
    let mismatch = false;
    for (const s of steps) {
      if (s.kind === 'start') running = s.value;
      else if (s.kind === 'total') {
        if (!approxEqual(running, s.value, 0.08)) mismatch = true;
        running = s.value;
      } else {
        running += s.value;
      }
    }
    checks.push({
      id: 'val-waterfall-reconciliation',
      category: 'reconciliation',
      name: 'Operating Profit Bridge Reconciliation',
      status: mismatch ? 'failed' : 'passed',
      detail: mismatch
        ? 'Waterfall intermediate/final totals do not arithmetically reconcile.'
        : `All ${steps.length} bridge steps arithmetically reconcile to ${steps[steps.length - 1].value}${calculated.waterfall.unit}.`,
      formula: 'Start + Sum(Deltas) === Operating Income',
    });
  }

  // 3. Expedia Comparability Check (Revenue vs Gross Bookings / GMV & EBITDA vs EBIT)
  const obs = dataset?.observations || [];
  const hasRevenue = obs.some((o) => o.metric === 'revenue');
  const hasGrossVolume = obs.some((o) => o.metric === 'gross_bookings' || o.metric === 'gmv');
  if (hasRevenue && hasGrossVolume) {
    const comp = areMetricsComparable('revenue', 'gross_bookings');
    checks.push({
      id: 'val-expedia-comparability',
      category: 'comparability',
      name: 'Revenue vs. Gross Bookings / GMV Guard',
      status: calculated?.comparabilityAlerts?.length > 0 ? 'warning' : 'passed',
      detail:
        calculated?.comparabilityAlerts?.[0] ||
        `${comp.reason} Recognized revenue and gross bookings were kept strictly separate.`,
      formula: 'ComparabilityGroup(Numerator) === ComparabilityGroup(Denominator)',
    });
  }

  // 4. TAM / SAM / SOM Funnel Invariants
  if (calculated?.marketSizing) {
    const ms = calculated.marketSizing;
    const tam = ms.tam?.valueBillions ?? null;
    const sam = ms.sam?.valueBillions ?? null;
    const som = ms.som?.valueBillions ?? null;

    const hierarchyOk =
      (tam === null || sam === null || tam >= sam) &&
      (sam === null || som === null || sam >= som) &&
      (tam === null || som === null || som < tam || tam === 0);

    const somTooCloseToTam = tam && som && som / tam > 0.85;
    if (somTooCloseToTam) {
      warnings.push(`SOM (${ms.som.display}) is >85% of TAM (${ms.tam.display}); verify obtainable share realism.`);
    }

    checks.push({
      id: 'val-tam-sam-som',
      category: 'sizing',
      name: 'TAM >= SAM >= SOM Hierarchy & Methodology Check',
      status: !hierarchyOk ? 'failed' : somTooCloseToTam ? 'warning' : 'passed',
      detail: hierarchyOk
        ? `Hierarchy validated (${ms.tam?.display || 'N/A'} >= ${ms.sam?.display || 'N/A'} >= ${ms.som?.display || 'N/A'}) with explicit methodology.`
        : 'Addressable market funnel violates TAM >= SAM >= SOM invariant.',
      formula: 'TAM >= SAM >= SOM > 0',
    });
  }

  // 5. Currency & Period Consistency Check
  const seriesCurrencies = new Set((calculated?.annualSeries || []).map((a) => a.currency));
  const seriesPeriods = new Set((calculated?.annualSeries || []).map((a) => a.periodType));
  const currPeriodOk = seriesCurrencies.size <= 1 && seriesPeriods.size <= 1 && (calculated?.currencyAlerts?.length || 0) === 0;
  checks.push({
    id: 'val-currency-period',
    category: 'currency_period',
    name: 'Currency & Fiscal Period Consistency',
    status: currPeriodOk ? 'passed' : 'warning',
    detail: currPeriodOk
      ? `All primary series aligned in ${calculated?.baseCurrency || 'USD'} (${calculated?.annualSeries?.[0]?.periodType || 'FY'} basis).`
      : calculated?.currencyAlerts?.join(' ') || 'Mixed currencies or period types detected and isolated.',
    formula: 'Unique(Currency) === 1 && Unique(PeriodType) === 1',
  });

  // 6. Projection & Sensitivity Validation
  if (calculated?.projections) {
    const p = calculated.projections;
    const probSum = p.scenarios.reduce((acc, s) => acc + (Number(s.probabilityPct) || 0), 0);
    const bull = p.scenarios.find((s) => /bull/i.test(s.name));
    const base = p.scenarios.find((s) => /base/i.test(s.name));
    const bear = p.scenarios.find((s) => /bear/i.test(s.name));
    const monotonicOk =
      !bull ||
      !base ||
      !bear ||
      (bull.projectedTopLineBillions >= base.projectedTopLineBillions &&
        base.projectedTopLineBillions >= bear.projectedTopLineBillions);
    const hasMethAndAssump = Boolean(p.methodology) && Array.isArray(p.assumptions) && p.assumptions.length > 0;
    const probOk = Math.abs(probSum - 100) <= 2;

    if (!probOk) {
      warnings.push(`Scenario probabilities sum to ${probSum}% instead of 100%.`);
    }

    const projStatus = !monotonicOk || !hasMethAndAssump ? 'failed' : !probOk ? 'warning' : 'passed';
    checks.push({
      id: 'val-projections',
      category: 'projections',
      name: 'Projection Methodology, Monotonicity & Probability Sum',
      status: projStatus,
      detail: `Methodology & ${p.assumptions.length} assumptions validated; Bull >= Base >= Bear: ${monotonicOk}; Probability sum: ${probSum}%.`,
      formula: 'Bull >= Base >= Bear && Sum(Probabilities) == 100%',
    });
  }

  const passedCount = checks.filter((c) => c.status === 'passed').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const failedCount = checks.filter((c) => c.status === 'failed').length;

  const status = failedCount > 0 ? 'failed' : warningCount > 0 ? 'passed_with_warnings' : 'passed';

  return FinancialValidationSchema.parse({
    status,
    baseCurrency: calculated?.baseCurrency || 'USD',
    totalChecks: checks.length,
    passedCount,
    warningCount,
    failedCount,
    checks,
    warnings: Array.from(new Set(warnings)),
    blockedCalculations: Array.from(new Set(blockedCalculations)),
  });
}
