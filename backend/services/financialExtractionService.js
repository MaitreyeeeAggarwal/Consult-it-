import { callUnifiedLLM } from './llmRouter.js';
import {
  normalizeMetricName,
  normalizeCurrency,
  normalizeUnitScale,
  normalizePeriod,
  toBillions,
} from './financialDefinitions.js';

function pushSecSeries(observations, series, metricKey, entityName, sourceId) {
  if (!Array.isArray(series)) return;
  for (const item of series) {
    if (typeof item?.value !== 'number' || !Number.isFinite(item.value)) continue;
    const yearNum = Number(item.year);
    observations.push({
      entity: entityName,
      metric: metricKey,
      value: item.value,
      unitScale: 'raw',
      normalizedBillions: Number((item.value / 1e9).toFixed(4)),
      currency: 'USD',
      period: `FY${item.year}`,
      periodType: 'FY',
      fiscalYear: Number.isFinite(yearNum) ? yearNum : null,
      basis: 'GAAP',
      sourceId: sourceId ?? null,
      isEstimate: false,
      note: `SEC EDGAR XBRL 10-K (ended ${item.end || item.year}, filed ${item.filed || 'N/A'})`,
    });
  }
}

function sanitizeObservation(raw, validSourceIds, defaultEntity) {
  if (!raw || typeof raw !== 'object') return null;
  const numericVal = typeof raw.value === 'number' ? raw.value : Number.parseFloat(String(raw.value || '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(numericVal)) return null;

  const metric = normalizeMetricName(raw.metric);
  const currency = normalizeCurrency(raw.currency);
  const unitScale = normalizeUnitScale(raw.unitScale || raw.unit);
  const { period, periodType, fiscalYear } = normalizePeriod(raw.period);
  const sourceId = Number.isInteger(raw.sourceId) && validSourceIds.has(raw.sourceId) ? raw.sourceId : null;
  const normalizedBillions = unitScale === 'percent' ? null : toBillions(numericVal, unitScale);

  return {
    entity: String(raw.entity || defaultEntity).trim(),
    metric,
    value: numericVal,
    unitScale,
    normalizedBillions,
    currency,
    period,
    periodType,
    fiscalYear,
    basis: raw.basis || (raw.isEstimate ? 'Modeled' : 'Reported'),
    sourceId,
    isEstimate: Boolean(raw.isEstimate || !sourceId),
    note: String(raw.note || '').trim(),
  };
}

/**
 * Stage 2A: Structured Financial Data Extraction Layer.
 * Extracts raw, uncalculated observations, market sizing inputs, and projection inputs
 * from SEC EDGAR + grounded web dossiers. Never relies on LLM arithmetic.
 */
export async function extractStructuredFinancialDataset({
  company,
  type,
  geography,
  secData,
  sources,
  fullGroundedDossier,
  competitorNames = [],
}) {
  const validSourceIds = new Set(sources.map((s) => s.id));
  const observations = [];

  // 1. Deterministic primary extraction from SEC EDGAR XBRL
  const secSource = secData
    ? sources.find((s) => s.url === secData.url || (s.tier === 'Primary Filing' && s.publisher === 'U.S. SEC EDGAR'))
    : null;
  const secSourceId = secSource?.id ?? null;

  if (secData?.rawAnnualSeries) {
    const entityName = secData.entityName || company;
    const raw = secData.rawAnnualSeries;
    pushSecSeries(observations, raw.revenues, 'revenue', entityName, secSourceId);
    pushSecSeries(observations, raw.costOfRevenue, 'cost_of_revenue', entityName, secSourceId);
    pushSecSeries(observations, raw.grossProfit, 'gross_profit', entityName, secSourceId);
    pushSecSeries(observations, raw.operatingIncome, 'operating_income', entityName, secSourceId);
    pushSecSeries(observations, raw.netIncome, 'net_income', entityName, secSourceId);
    pushSecSeries(observations, raw.rnd, 'rnd_expense', entityName, secSourceId);
    pushSecSeries(observations, raw.sga, 'sga_expense', entityName, secSourceId);
    pushSecSeries(observations, raw.depreciationAmortization, 'depreciation_amortization', entityName, secSourceId);
    pushSecSeries(observations, raw.cash, 'cash', entityName, secSourceId);
  }

  // 2. LLM Structured Raw Extraction from non-SEC research (extracts ONLY raw figures, NEVER derived ratios/charts)
  const system = `You are a Financial Data Extraction Specialist.
Extract ONLY raw observed numerical inputs from the provided research dossier.
DO NOT compute ratios, margins, YoY growth rates, CAGRs, market shares, or waterfall subtotals yourself—a deterministic calculation engine will compute them.

CRITICAL METRIC DISTINCTIONS:
- Distinguish "revenue" (recognized net/take-rate revenue) from "gross_bookings" (travel/platform gross volume) and "gmv" (marketplace merchandise volume).
- Distinguish "ebitda" from "operating_income" (EBIT).
- For market sizing, specify whether the market figure represents "recognized_revenue" or "gross_volume", and extract explicit methodology and assumptions.
- Every item with a source must reference an integer "sourceId" from the Verified Citation Registry. Mark modeled/unverified figures with "isEstimate": true.

Return ONLY valid JSON:
{
  "observations": [
    {
      "entity": "string",
      "metric": "revenue" | "gross_bookings" | "gmv" | "gross_profit" | "ebitda" | "operating_income" | "net_income" | "cost_of_revenue" | "rnd_expense" | "sga_expense" | "cash",
      "value": 12.5,
      "unitScale": "billions" | "millions" | "thousands" | "raw",
      "currency": "USD" | "INR" | "EUR" | "GBP",
      "period": "FY2025" | "Q4 2025" | "2028E",
      "basis": "GAAP" | "Non-GAAP" | "Reported" | "Modeled",
      "sourceId": 1,
      "isEstimate": false,
      "note": "short provenance note"
    }
  ],
  "marketSizingInputs": {
    "marketMetricBasis": "recognized_revenue" | "gross_volume",
    "currency": "USD",
    "unitScale": "billions" | "millions",
    "targetYear": "2028E",
    "baseYear": "2025",
    "tam": { "value": 100, "description": "Total market definition", "sourceId": 2, "isEstimate": true },
    "sam": { "value": 40, "description": "Serviceable addressable subset", "sourceId": 2, "isEstimate": true },
    "som": { "value": 8, "description": "3-5 yr obtainable target", "sourceId": null, "isEstimate": true },
    "reportedCagrPct": 18.5,
    "methodology": "Explicit top-down or bottom-up sizing formula",
    "assumptions": ["assumption 1", "assumption 2"]
  },
  "projectionInputs": {
    "metric": "revenue",
    "currency": "USD",
    "unitScale": "billions",
    "baseYear": 2025,
    "targetYear": 2028,
    "baseValue": 10.0,
    "methodology": "Explicit growth + margin bridge methodology",
    "assumptions": ["Explicit driver assumption"],
    "scenarios": [
      {
        "name": "Bull Case",
        "probabilityPct": 25,
        "cagrPct": 28,
        "targetMarginPct": 30,
        "keyDrivers": ["Driver 1", "Driver 2"],
        "strategicImplication": "Strategic response"
      },
      {
        "name": "Base Case",
        "probabilityPct": 50,
        "cagrPct": 18,
        "targetMarginPct": 25,
        "keyDrivers": ["Driver 1", "Driver 2"],
        "strategicImplication": "Strategic response"
      },
      {
        "name": "Bear Case",
        "probabilityPct": 25,
        "cagrPct": 6,
        "targetMarginPct": 18,
        "keyDrivers": ["Driver 1", "Driver 2"],
        "strategicImplication": "Strategic response"
      }
    ]
  },
  "positioningInputs": [
    { "name": "${company}", "executionScore": 80, "moatScore": 82, "highlight": true }
  ]
}`;

  const prompt = `TARGET: "${company}" | FOCUS: "${type}" | REGION: "${geography}"
COMPETITORS: ${competitorNames.join(', ') || 'None specified'}
ALREADY EXTRACTED FROM SEC EDGAR (${observations.length} datapoints): ${secData ? `${secData.entityName} FY${secData.latestYear} GAAP` : 'None (private or non-US)'}

DOSSIER TO EXTRACT RAW INPUTS FROM:
${fullGroundedDossier.slice(0, 14000)}`;

  let extracted = {};
  try {
    const res = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.1,
      maxTokens: 3500,
    });
    extracted = res.data || {};
  } catch (err) {
    console.warn(`[FinancialExtraction] LLM extraction fallback: ${err.message}`);
  }

  // Merge non-SEC observations while avoiding duplicating exact SEC datapoints
  const secKeys = new Set(observations.map((o) => `${o.metric}|${o.period}|${o.entity.toLowerCase()}`));
  for (const rawObs of Array.isArray(extracted.observations) ? extracted.observations : []) {
    const clean = sanitizeObservation(rawObs, validSourceIds, company);
    if (!clean) continue;
    const key = `${clean.metric}|${clean.period}|${clean.entity.toLowerCase()}`;
    if (secData && secKeys.has(key) && clean.basis === 'GAAP') continue;
    observations.push(clean);
  }

  // Normalize market sizing inputs
  const mRaw = extracted.marketSizingInputs || {};
  const mCurrency = normalizeCurrency(mRaw.currency);
  const mUnitScale = normalizeUnitScale(mRaw.unitScale || 'billions');
  const sanitizeTier = (t) => {
    if (!t || typeof t !== 'object') return null;
    const val = typeof t.value === 'number' ? t.value : Number.parseFloat(String(t.value || '').replace(/[^0-9.-]/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    const srcId = Number.isInteger(t.sourceId) && validSourceIds.has(t.sourceId) ? t.sourceId : null;
    return {
      value: val,
      normalizedBillions: toBillions(val, mUnitScale),
      description: String(t.description || '').trim(),
      sourceId: srcId,
      isEstimate: Boolean(t.isEstimate ?? true),
    };
  };

  const marketSizingInputs = {
    marketMetricBasis: mRaw.marketMetricBasis === 'gross_volume' ? 'gross_volume' : 'recognized_revenue',
    currency: mCurrency,
    unitScale: mUnitScale,
    baseYear: String(mRaw.baseYear || new Date().getFullYear()),
    targetYear: String(mRaw.targetYear || `${new Date().getFullYear() + 3}E`),
    tam: sanitizeTier(mRaw.tam),
    sam: sanitizeTier(mRaw.sam),
    som: sanitizeTier(mRaw.som),
    reportedCagrPct: Number.isFinite(Number(mRaw.reportedCagrPct)) ? Number(mRaw.reportedCagrPct) : null,
    methodology: String(mRaw.methodology || '').trim(),
    assumptions: Array.isArray(mRaw.assumptions) ? mRaw.assumptions.map(String).filter(Boolean) : [],
  };

  // Normalize projection inputs
  const pRaw = extracted.projectionInputs || {};
  const projectionInputs = {
    metric: normalizeMetricName(pRaw.metric || 'revenue'),
    currency: normalizeCurrency(pRaw.currency || mCurrency),
    unitScale: normalizeUnitScale(pRaw.unitScale || 'billions'),
    baseYear: Number.isFinite(Number(pRaw.baseYear)) ? Number(pRaw.baseYear) : new Date().getFullYear(),
    targetYear: Number.isFinite(Number(pRaw.targetYear)) ? Number(pRaw.targetYear) : new Date().getFullYear() + 3,
    baseValue: Number.isFinite(Number(pRaw.baseValue)) ? Number(pRaw.baseValue) : null,
    methodology: String(pRaw.methodology || '').trim(),
    assumptions: Array.isArray(pRaw.assumptions) ? pRaw.assumptions.map(String).filter(Boolean) : [],
    scenarios: Array.isArray(pRaw.scenarios) ? pRaw.scenarios : [],
  };

  const positioningInputs = Array.isArray(extracted.positioningInputs) ? extracted.positioningInputs : [];

  return {
    company,
    observations,
    marketSizingInputs,
    projectionInputs,
    positioningInputs,
  };
}
