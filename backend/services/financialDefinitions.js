/**
 * Standardised Financial Metric Definitions, Comparability Rules,
 * Currency Normalization, and Period Normalization.
 */

export const METRIC_DEFINITIONS = {
  revenue: {
    key: 'revenue',
    displayName: 'Revenue (Recognized / Net)',
    comparabilityGroup: 'recognized_revenue',
    definition:
      'Top-line GAAP/IFRS recognized revenue (commissions, take-rate fees, subscriptions, or direct product sales). Excludes pass-through gross booking/GMV volume.',
    unitType: 'currency',
  },
  arr: {
    key: 'arr',
    displayName: 'Annual Recurring Revenue (ARR)',
    comparabilityGroup: 'recognized_revenue',
    definition: 'Annualized value of active recurring subscription contracts.',
    unitType: 'currency',
  },
  gross_bookings: {
    key: 'gross_bookings',
    displayName: 'Gross Bookings / GTV',
    comparabilityGroup: 'gross_volume',
    definition:
      'Total dollar value of travel, marketplace, or platform bookings processed before supplier payouts and taxes. NOT directly comparable to recognized net revenue.',
    unitType: 'currency',
  },
  gmv: {
    key: 'gmv',
    displayName: 'Gross Merchandise Value (GMV)',
    comparabilityGroup: 'gross_volume',
    definition:
      'Total gross sales value of goods/services transacted over a marketplace before take-rate/commission deduction. NOT directly comparable to net revenue.',
    unitType: 'currency',
  },
  take_rate: {
    key: 'take_rate',
    displayName: 'Take Rate (%)',
    comparabilityGroup: 'ratio',
    definition: 'Recognized revenue divided by Gross Bookings or GMV for the identical entity and fiscal period.',
    unitType: 'percent',
  },
  cost_of_revenue: {
    key: 'cost_of_revenue',
    displayName: 'Cost of Revenue / COGS',
    comparabilityGroup: 'expense',
    definition: 'Direct costs attributable to delivering products or services sold.',
    unitType: 'currency',
  },
  gross_profit: {
    key: 'gross_profit',
    displayName: 'Gross Profit',
    comparabilityGroup: 'profitability',
    definition: 'Recognized Revenue minus Cost of Revenue.',
    unitType: 'currency',
  },
  ebitda: {
    key: 'ebitda',
    displayName: 'EBITDA',
    comparabilityGroup: 'profitability',
    definition:
      'Earnings Before Interest, Taxes, Depreciation, and Amortization (Operating Income + D&A). Distinct from GAAP Operating Income (EBIT).',
    unitType: 'currency',
  },
  operating_income: {
    key: 'operating_income',
    displayName: 'Operating Income (EBIT)',
    comparabilityGroup: 'profitability',
    definition:
      'GAAP Operating Income after Cost of Revenue, R&D, SG&A, and Depreciation & Amortization.',
    unitType: 'currency',
  },
  net_income: {
    key: 'net_income',
    displayName: 'Net Income',
    comparabilityGroup: 'profitability',
    definition: 'Bottom-line GAAP profit after interest, taxes, and non-operating items.',
    unitType: 'currency',
  },
  rnd_expense: {
    key: 'rnd_expense',
    displayName: 'R&D Expense',
    comparabilityGroup: 'expense',
    definition: 'Research and development operating expenditure.',
    unitType: 'currency',
  },
  sga_expense: {
    key: 'sga_expense',
    displayName: 'SG&A Expense',
    comparabilityGroup: 'expense',
    definition: 'Selling, general, and administrative operating expenditure.',
    unitType: 'currency',
  },
  depreciation_amortization: {
    key: 'depreciation_amortization',
    displayName: 'Depreciation & Amortization (D&A)',
    comparabilityGroup: 'expense',
    definition: 'Non-cash depreciation and amortization expense used to bridge Operating Income to EBITDA.',
    unitType: 'currency',
  },
  cash: {
    key: 'cash',
    displayName: 'Cash & Short-Term Investments',
    comparabilityGroup: 'balance_sheet',
    definition: 'Balance-sheet cash, cash equivalents, and marketable short-term investments.',
    unitType: 'currency',
  },
  free_cash_flow: {
    key: 'free_cash_flow',
    displayName: 'Free Cash Flow',
    comparabilityGroup: 'profitability',
    definition: 'Operating Cash Flow minus Capital Expenditures.',
    unitType: 'currency',
  },
  tam: {
    key: 'tam',
    displayName: 'Total Addressable Market (TAM)',
    comparabilityGroup: 'market_sizing',
    definition: 'Total global or regional annual demand if 100% of the category were captured.',
    unitType: 'currency',
  },
  sam: {
    key: 'sam',
    displayName: 'Serviceable Addressable Market (SAM)',
    comparabilityGroup: 'market_sizing',
    definition: 'Subset of TAM aligned to the company’s product scope, business model, and reachable geographies.',
    unitType: 'currency',
  },
  som: {
    key: 'som',
    displayName: 'Serviceable Obtainable Market (SOM)',
    comparabilityGroup: 'market_sizing',
    definition: 'Realistic target share of SAM obtainable over a 3–5 year horizon. Must be strictly <= SAM <= TAM.',
    unitType: 'currency',
  },
};

export const UNIT_MULTIPLIERS_TO_BILLIONS = {
  raw: 1e-9,
  units: 1e-9,
  thousands: 1e-6,
  k: 1e-6,
  millions: 1e-3,
  m: 1e-3,
  billions: 1,
  b: 1,
  trillions: 1e3,
  t: 1e3,
};

export function normalizeMetricName(raw = '') {
  const s = String(raw || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_');
  if (!s) return 'revenue';
  if (/gross_booking|booking_volume|\bgtv\b|total_bookings/.test(s)) return 'gross_bookings';
  if (/\bgmv\b|gross_merchandise/.test(s)) return 'gmv';
  if (/take_rate|commission_rate/.test(s)) return 'take_rate';
  if (/^\barr\b|annual_recurring/.test(s)) return 'arr';
  if (/cost_of_rev|cogs|cost_of_goods|cost_of_sales/.test(s)) return 'cost_of_revenue';
  if (/gross_profit/.test(s)) return 'gross_profit';
  if (/ebitda/.test(s)) return 'ebitda';
  if (/operating_income|operating_profit|\bebit\b/.test(s)) return 'operating_income';
  if (/net_income|net_profit|net_earnings/.test(s)) return 'net_income';
  if (/r_d|research_and_dev|rnd/.test(s)) return 'rnd_expense';
  if (/sg_a|selling_general|sga/.test(s)) return 'sga_expense';
  if (/depreciation|amortization|d_a/.test(s)) return 'depreciation_amortization';
  if (/free_cash_flow|fcf/.test(s)) return 'free_cash_flow';
  if (/cash/.test(s)) return 'cash';
  if (/revenue|sales|turnover/.test(s)) return 'revenue';
  if (METRIC_DEFINITIONS[s]) return s;
  return s;
}

export function normalizeCurrency(raw = '') {
  const s = String(raw || '').trim().toUpperCase();
  if (!s || s === '$' || s === 'US$' || s === 'USD' || s === 'DOLLARS') return 'USD';
  if (s === '₹' || s === 'INR' || s === 'RS' || s === 'RS.') return 'INR';
  if (s === '€' || s === 'EUR' || s === 'EURO') return 'EUR';
  if (s === '£' || s === 'GBP') return 'GBP';
  if (s === '¥' || s === 'JPY') return 'JPY';
  if (/^[A-Z]{3}$/.test(s)) return s;
  return 'USD';
}

export function normalizeUnitScale(raw = '') {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return 'billions';
  if (s.includes('tril') || s === 't' || s === '$t') return 'trillions';
  if (s.includes('bil') || s === 'b' || s === '$b') return 'billions';
  if (s.includes('mil') || s === 'm' || s === '$m') return 'millions';
  if (s.includes('thou') || s === 'k') return 'thousands';
  if (s.includes('raw') || s === 'usd' || s === '1') return 'raw';
  if (s.includes('pct') || s.includes('percent') || s === '%') return 'percent';
  return 'billions';
}

export function toBillions(value, unitScale = 'billions') {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const mult = UNIT_MULTIPLIERS_TO_BILLIONS[normalizeUnitScale(unitScale)] ?? 1;
  return Number((n * mult).toFixed(6));
}

export function normalizePeriod(raw = '') {
  const str = String(raw || '').trim();
  if (!str) return { period: 'Unspecified', periodType: 'UNKNOWN', fiscalYear: null };

  const qtrMatch = str.match(/Q([1-4])\s*[-/]?\s*(?:FY)?(\d{2,4})/i);
  if (qtrMatch) {
    const yr = qtrMatch[2].length === 2 ? Number(`20${qtrMatch[2]}`) : Number(qtrMatch[2]);
    return { period: `Q${qtrMatch[1]} ${yr}`, periodType: 'QTR', fiscalYear: yr };
  }

  if (/ttm|ltm|trailing/i.test(str)) {
    const yrMatch = str.match(/(20\d{2})/);
    return {
      period: yrMatch ? `TTM ${yrMatch[1]}` : 'TTM',
      periodType: 'TTM',
      fiscalYear: yrMatch ? Number(yrMatch[1]) : null,
    };
  }

  const projMatch = str.match(/(?:FY)?(20\d{2})\s*E\b/i);
  if (projMatch) {
    const yr = Number(projMatch[1]);
    return { period: `${yr}E`, periodType: 'PROJECTED', fiscalYear: yr };
  }

  const fyMatch = str.match(/(?:FY\s*[-/]?\s*)?(\d{2,4})/i);
  if (fyMatch) {
    const yr = fyMatch[1].length === 2 ? Number(`20${fyMatch[1]}`) : Number(fyMatch[1]);
    if (yr >= 1990 && yr <= 2050) {
      return { period: `FY${yr}`, periodType: 'FY', fiscalYear: yr };
    }
  }

  return { period: str, periodType: 'UNKNOWN', fiscalYear: null };
}

/**
 * Checks whether two metrics belong to compatible accounting comparability groups.
 * Prevents comparing net revenue against gross bookings / GMV, or EBITDA against EBIT without distinction.
 */
export function areMetricsComparable(metricA, metricB) {
  const a = normalizeMetricName(metricA);
  const b = normalizeMetricName(metricB);
  const defA = METRIC_DEFINITIONS[a];
  const defB = METRIC_DEFINITIONS[b];

  if (!defA || !defB) {
    return { comparable: a === b, reason: a === b ? 'Exact metric match' : `Unmapped metric comparison (${a} vs ${b})` };
  }

  if (defA.comparabilityGroup !== defB.comparabilityGroup) {
    return {
      comparable: false,
      reason: `Metric mismatch: ${defA.displayName} (${defA.comparabilityGroup}) cannot be directly compared with ${defB.displayName} (${defB.comparabilityGroup}) without normalization.`,
    };
  }

  if ((a === 'ebitda' && b === 'operating_income') || (a === 'operating_income' && b === 'ebitda')) {
    return {
      comparable: false,
      reason: 'Metric mismatch: EBITDA includes D&A add-backs whereas GAAP Operating Income (EBIT) deducts D&A.',
    };
  }

  if ((a === 'tam' && b === 'som') || (a === 'som' && b === 'tam')) {
    return {
      comparable: false,
      reason: 'TAM (Total Addressable Market) cannot be substituted for SOM (Serviceable Obtainable Market).',
    };
  }

  return { comparable: true, reason: `Both metrics share comparability group "${defA.comparabilityGroup}".` };
}
