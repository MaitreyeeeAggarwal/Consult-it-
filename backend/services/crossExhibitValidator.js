/**
 * Deterministic Cross-Exhibit Consistency Validator.
 * Runs right before runPublicationGate() to catch contradictions across exhibits
 * BEFORE a report is published — without inventing or deleting source numbers.
 */

const ZERO_PLACEHOLDER_PATTERNS = [
  /\b0\+\s*(?:years?|dedicated|leadership|professionals?|clients?|projects?|experts?|staff|team|specialists?)\b/gi,
  /\b0%\s*(?:australian|business|compliance|compliant|verified|accuracy|retention|cost reduction)\b/gi,
];

export function sanitizeZeroCounterPlaceholders(text = '') {
  let out = String(text || '');
  let replaced = false;
  for (const re of ZERO_PLACEHOLDER_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(out)) {
      re.lastIndex = 0;
      out = out.replace(re, 'Not Disclosed');
      replaced = true;
    }
  }
  return { text: out, replaced };
}

/**
 * Deterministically checks client-count * contract-value statements (annual ARR or monthly MRR × 12)
 * across common currencies ($, USD, AUD, £, €) — WITHOUT rewriting the claim.
 */
export function validateArrArithmeticInText(text = '') {
  const s = String(text || '');
  // Matches: "3–5 clients at $15K–$30K ARR ... $500K ARR" OR "10 clients at $2K/month ... $500K ARR"
  const m = s.match(
    /(\d+)(?:\s*[–\-to]+\s*(\d+))?\s+(?:\w+\s+){0,3}clients?\s+at\s+(?:US\$|A\$|AUD\s*|USD\s*|[$£€])(\d+(?:\.\d+)?)\s*([KM]?)(?:\s*[–\-to]+\s*(?:US\$|A\$|AUD\s*|USD\s*|[$£€])?(\d+(?:\.\d+)?)\s*([KM]?))?\s*(ARR|MRR|\/\s*mo(?:nth)?|per\s+month|annually|\/\s*yr|per\s+year)?[\s\S]{0,90}?(?:US\$|A\$|AUD\s*|USD\s*|[$£€])(\d+(?:\.\d+)?)\s*([KM])\s*ARR/i
  );
  if (!m) return { checked: false, ok: true, issue: null, expectedRange: null };

  const toThousands = (numStr, unitStr) => {
    const n = Number(numStr);
    const u = String(unitStr || '').toUpperCase();
    if (u === 'M') return n * 1000;
    if (u === 'K') return n;
    return n >= 1000 ? n / 1000 : n;
  };

  const minClients = Number(m[1]);
  const maxClients = m[2] ? Number(m[2]) : minClients;
  const minValK = toThousands(m[3], m[4]);
  const maxValK = m[5] ? toThousands(m[5], m[6] || m[4]) : minValK;
  const periodWord = String(m[7] || 'ARR').toLowerCase();
  const isMonthly = /mrr|mo|month/.test(periodWord);
  const mult = isMonthly ? 12 : 1;

  const statedK = toThousands(m[8], m[9]);
  const expectedMinK = minClients * minValK * mult;
  const expectedMaxK = maxClients * maxValK * mult;
  const ok = statedK >= expectedMinK * 0.85 && statedK <= expectedMaxK * 1.15;

  const fmt = (k) => (k >= 1000 ? `$${(k / 1000).toFixed(2)}M` : `$${Math.round(k)}K`);
  const expectedRange =
    expectedMinK === expectedMaxK
      ? `${fmt(expectedMinK)} ARR`
      : `${fmt(expectedMinK)}–${fmt(expectedMaxK)} ARR`;

  return {
    checked: true,
    ok,
    expectedRange,
    stated: `${fmt(statedK)} ARR`,
    basis: isMonthly ? 'monthly_x12' : 'annual',
    issue: ok
      ? null
      : `ARR arithmetic mismatch: ${minClients}${maxClients !== minClients ? `–${maxClients}` : ''} clients × ${fmt(minValK)}${maxValK !== minValK ? `–${fmt(maxValK)}` : ''} (${isMonthly ? 'monthly × 12' : 'annual'}) equals ${expectedRange}, not ${fmt(statedK)} ARR.`,
  };
}

export function validateCrossExhibitConsistency({ sections = [], marketSizingPlausibility = null } = {}) {
  const issues = [];
  const list = Array.isArray(sections) ? sections : [];

  const exec = list.find((s) => s?.type === 'executive_summary');
  const marketSizing = list.find((s) => s?.type === 'market_sizing');
  const barCharts = list.filter((s) => s?.type === 'bar_chart');
  const compTable = list.find((s) => s?.type === 'competitor_table');
  const compDeep = list.find((s) => s?.type === 'competitor_deep_dives');
  const strat = list.find((s) => s?.type === 'strategic_options');

  // 1. Canonical ARR arithmetic check in executive summary
  if (exec) {
    const execText = [exec.answer, exec.body, exec.situation, exec.complication].filter(Boolean).join(' ');
    const arrCheck = validateArrArithmeticInText(execText);
    if (!arrCheck.ok && arrCheck.issue) {
      issues.push({
        code: 'ARR_ARITHMETIC_MISMATCH',
        severity: 'high',
        exhibits: ['executive_summary'],
        message: arrCheck.issue,
      });
    }
  }

  // 2. Market Sizing vs Growth Bar Chart CAGR consistency (ONLY when scope matches!)
  if (marketSizing && barCharts.length > 0) {
    const statedCagrMatch = String(marketSizing.cagr || '').match(/(\d+(?:\.\d+)?)\s*%/);
    const statedCagr = statedCagrMatch ? Number(statedCagrMatch[1]) : null;
    const growthChart = barCharts.find((b) => Number.isFinite(b.computedCagrPct));
    if (statedCagr !== null && growthChart) {
      const msGeo = String(marketSizing.geography || '').trim().toLowerCase();
      const chGeo = String(growthChart.geography || '').trim().toLowerCase();
      const msCurr = String(marketSizing.unit || '').trim().toLowerCase();
      const chCurr = String(growthChart.unit || '').trim().toLowerCase();
      const comparableScope =
        (!msGeo || !chGeo || msGeo === chGeo) &&
        (!msCurr || !chCurr || msCurr === chCurr);

      if (comparableScope && Math.abs(statedCagr - growthChart.computedCagrPct) > 2.0) {
        issues.push({
          code: 'CAGR_SERIES_MISMATCH',
          severity: 'high',
          exhibits: ['market_sizing', 'bar_chart'],
          message: `Market Sizing CAGR (${statedCagr}%) disagrees with Bar Chart implied CAGR (${growthChart.computedCagrPct}% from ${growthChart.chartData?.[0]?.label} to ${growthChart.chartData?.[growthChart.chartData.length - 1]?.label}).`,
        });
      }
    }
  }

  // 3. Propagate Market Plausibility high flags
  if (marketSizingPlausibility?.status === 'needs_validation') {
    const highFlags = (marketSizingPlausibility.flags || []).filter((f) => f.severity === 'high');
    if (highFlags.length > 0) {
      issues.push({
        code: 'MARKET_SIZING_NEEDS_VALIDATION',
        severity: 'medium',
        exhibits: ['market_sizing', 'executive_summary'],
        message: highFlags.map((f) => f.message).join(' '),
      });
    }
  }

  // 4. Competitor Table vs Competitor Deep Dives consistency
  const tablePlayers = (compTable?.rows || [])
    .map((r) => (Array.isArray(r) ? r[0] : ''))
    .filter(Boolean);
  const deepCount = (compDeep?.competitors || []).length;
  if (compTable && compDeep && tablePlayers.length >= 2 && deepCount === 0) {
    issues.push({
      code: 'COMPETITOR_EXHIBIT_MISMATCH',
      severity: 'high',
      exhibits: ['competitor_table', 'competitor_deep_dives'],
      message: `Competitor Table lists ${tablePlayers.length} players, but Competitor Deep Dives is empty ("${compDeep.title || 'Untitled'}").`,
    });
  }

  // 5. Strategic Options canonical recommendation consistency
  if (strat?.decisions?.length > 0) {
    for (const d of strat.decisions) {
      const recAlt = (d.alternatives || []).find((a) => a.recommended);
      if (recAlt && /^\s*rejected\b/i.test(recAlt.verdict || '')) {
        issues.push({
          code: 'STRATEGIC_VERDICT_CONTRADICTION',
          severity: 'high',
          exhibits: ['strategic_options'],
          message: `Recommended option "${recAlt.optionName}" carries a contradictory verdict starting with "Rejected".`,
        });
      }
      const rationaleOptMatch = String(d.recommendationRationale || '').match(/\b(Option\s+[A-Z])\b/i);
      if (
        rationaleOptMatch &&
        d.recommendedOptionName &&
        !d.recommendedOptionName.toLowerCase().includes(rationaleOptMatch[1].toLowerCase())
      ) {
        issues.push({
          code: 'STRATEGIC_RATIONALE_MISMATCH',
          severity: 'high',
          exhibits: ['strategic_options'],
          message: `Recommended option is "${d.recommendedOptionName}", but rationale cites "${rationaleOptMatch[1]}".`,
        });
      }
    }
  }

  // 6. Zero-valued animated counter placeholder detection
  for (const s of list) {
    const serialized = JSON.stringify(s);
    const check = sanitizeZeroCounterPlaceholders(serialized);
    if (check.replaced) {
      issues.push({
        code: 'ZERO_COUNTER_PLACEHOLDER',
        severity: 'medium',
        exhibits: [s.type || 'section'],
        message: `Section "${s.title || s.type}" contains a zero-valued placeholder metric (e.g. "0+" or "0%"), likely from an unrendered web counter.`,
      });
    }
  }

  const highCount = issues.filter((i) => i.severity === 'high').length;
  return {
    status: highCount > 0 ? 'failed' : issues.length > 0 ? 'warnings' : 'passed',
    totalChecks: 6,
    issueCount: issues.length,
    highSeverityCount: highCount,
    issues,
  };
}
