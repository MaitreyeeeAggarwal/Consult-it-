import { z } from 'zod';

/**
 * Zod schemas for institutional Sequoia / McKinsey consulting exhibits
 * and runtime validation/normalization.
 */

export const SourceSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  url: z.string().optional().default(''),
  publisher: z.string().optional().default('Web Source'),
  date: z.string().optional().default(''),
  publicationDate: z.string().optional().default(''),
  dataDate: z.string().optional().default(''),
  tier: z
    .enum(['Primary Filing', 'Company Website', 'Industry Report', 'News', 'Reference', 'Web Research', 'Estimate'])
    .catch('Web Research'),
  snippet: z.string().optional().default(''),
  evidencePassages: z.array(z.string()).optional().default([]),
});

export const ClaimConfidenceEnum = z.enum([
  'verified',
  'partially_supported',
  'estimated',
  'disputed',
  'unsupported',
]);

export const VerificationStatusEnum = z.enum([
  'supported',
  'partially_supported',
  'contradicted',
  'estimate_or_assumption',
  'unverified',
]);

export const ClaimSchema = z.object({
  id: z.string().min(1),
  sectionIndex: z.number().int().nonnegative(),
  sectionTitle: z.string().optional().default(''),
  claimText: z.string().min(1),
  claimType: z.enum(['numerical', 'factual', 'estimate', 'assumption']).catch('factual'),
  sourceId: z.number().int().positive().nullable().default(null),
  supportingSourceIds: z.array(z.number().int().positive()).optional().default([]),
  evidenceType: z.enum(['passage', 'table', 'data_point', 'none']).catch('passage'),
  exactEvidence: z.string().optional().default(''),
  dataDate: z.string().optional().default(''),
  verificationStatus: VerificationStatusEnum.catch('unverified'),
  confidence: ClaimConfidenceEnum.catch('unsupported'),
  explanation: z.string().optional().default(''),
  calculationModelId: z.string().optional().default(''),
  contradiction: z
    .object({
      detected: z.boolean().default(false),
      conflictingSourceId: z.number().int().positive().nullable().optional().default(null),
      conflictingPassage: z.string().optional().default(''),
      summary: z.string().optional().default(''),
    })
    .optional(),
});

export const ContradictionSchema = z.object({
  id: z.string().min(1),
  topic: z.string().min(1),
  claimIds: z.array(z.string()).optional().default([]),
  sourceA: z.object({
    sourceId: z.number().int().positive(),
    claimOrValue: z.string().optional().default(''),
    passage: z.string().optional().default(''),
  }),
  sourceB: z.object({
    sourceId: z.number().int().positive(),
    claimOrValue: z.string().optional().default(''),
    passage: z.string().optional().default(''),
  }),
  severity: z.enum(['high', 'medium', 'low']).catch('medium'),
  resolutionNote: z.string().optional().default(''),
});

const CitationIdsSchema = z.array(z.number().int().positive()).optional().default([]);

const CoercedNumber = z.union([z.number(), z.string()]).transform((v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v).replace(/[^0-9.-]/g, '');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
});

/**
 * Information-preserving coercion: accepts a single non-empty string and wraps
 * it in a 1-element array instead of failing the entire exhibit.
 * Never coerces missing/invalid required fields into fake data.
 */
const CoercedStringArray = z
  .union([z.array(z.string()), z.string()])
  .transform((v) => {
    if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
    const s = String(v || '').trim();
    return s ? [s] : [];
  });

const InfluencerTargetItemSchema = z.union([
  z.string(),
  z
    .object({
      handle: z.string().optional(),
      name: z.string().optional(),
      platform: z.string().optional(),
      reason: z.string().optional(),
      audience: z.string().optional(),
    })
    .passthrough(),
]);

const RepeatBookingIdeaItemSchema = z.union([
  z.string(),
  z
    .object({
      idea: z.string().optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      impact: z.string().optional(),
    })
    .passthrough(),
]);

const ExecutiveSummarySchema = z
  .object({
    type: z.literal('executive_summary'),
    title: z.string(),
    situation: z.string().optional().default(''),
    complication: z.string().optional().default(''),
    question: z.string().optional().default(''),
    answer: z.string().optional().default(''),
    pullQuote: z.string().optional().default(''),
    body: z.string().optional().default(''),
    quickStats: z
      .array(
        z.object({
          label: z.string(),
          value: z.union([z.string(), z.number()]).transform(String),
        })
      )
      .optional()
      .default([]),
    confidence: z.enum(['HIGH', 'MEDIUM', 'LOW']).catch('MEDIUM'),
    citations: CitationIdsSchema,
  })
  .passthrough();

const WhyNowSchema = z
  .object({
    type: z.literal('why_now'),
    title: z.string(),
    catalyst: z.string().optional().default(''),
    timingAssessment: z.string().optional().default(''),
    drivers: z
      .array(
        z.object({
          title: z.string(),
          category: z.string().optional().default('Inflection'),
          evidence: z.string(),
          citationIds: CitationIdsSchema,
        })
      )
      .optional()
      .default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

const MarketSizingSchema = z
  .object({
    type: z.literal('market_sizing'),
    title: z.string(),
    tam: z.object({ value: z.string(), description: z.string().optional().default('') }).optional(),
    sam: z.object({ value: z.string(), description: z.string().optional().default('') }).optional(),
    som: z.object({ value: z.string(), description: z.string().optional().default('') }).optional(),
    cagr: z.string().optional().default(''),
    methodology: z.string().optional().default('Bottom-up & Top-down triangulation'),
    assumptions: z.array(z.string()).optional().default([]),
    chartData: z
      .array(
        z.object({
          label: z.string(),
          value: CoercedNumber,
        })
      )
      .optional()
      .default([]),
    unit: z.string().optional().default('$B'),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const BarChartSchema = z
  .object({
    type: z.literal('bar_chart'),
    title: z.string(),
    description: z.string().optional().default(''),
    unit: z.string().optional().default(''),
    seriesKeys: z.array(z.string()).optional().default([]),
    chartData: z
      .array(
        z
          .object({
            label: z.union([z.string(), z.number()]).transform(String),
            value: CoercedNumber.optional(),
          })
          .passthrough()
      )
      .optional()
      .default([]),
    sourceNote: z.string().optional().default(''),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const WaterfallChartSchema = z
  .object({
    type: z.literal('waterfall_chart'),
    title: z.string(),
    description: z.string().optional().default(''),
    unit: z.string().optional().default('$B'),
    steps: z
      .array(
        z.object({
          label: z.string(),
          value: CoercedNumber,
          kind: z.enum(['start', 'positive', 'negative', 'total']).catch('positive'),
        })
      )
      .optional()
      .default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const DonutChartSchema = z
  .object({
    type: z.literal('donut_chart'),
    title: z.string(),
    description: z.string().optional().default(''),
    segments: z
      .array(
        z.object({
          label: z.string(),
          value: CoercedNumber,
          color: z.string().optional(),
        })
      )
      .optional()
      .default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const PositioningMatrixSchema = z
  .object({
    type: z.literal('positioning_matrix'),
    title: z.string(),
    description: z.string().optional().default(''),
    xAxisLabel: z.string().optional().default('Execution & GTM Velocity →'),
    yAxisLabel: z.string().optional().default('Product Depth & Moat →'),
    quadrants: z
      .object({
        topRight: z.string().optional().default('Category Leaders'),
        topLeft: z.string().optional().default('Niche Innovators'),
        bottomRight: z.string().optional().default('Scale Challengers'),
        bottomLeft: z.string().optional().default('Emerging / Legacy'),
      })
      .optional(),
    points: z
      .array(
        z.object({
          name: z.string(),
          x: CoercedNumber,
          y: CoercedNumber,
          highlight: z.boolean().optional().default(false),
        })
      )
      .optional()
      .default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const CompetitorCellSchema = z.union([
  z.string(),
  z.number(),
  z.object({
    label: z.string().optional().default(''),
    score: z.number().min(0).max(5).optional(),
  }),
]);

const CompetitorTableSchema = z
  .object({
    type: z.literal('competitor_table'),
    title: z.string(),
    columns: z.array(z.string()).optional().default([]),
    rows: z.array(z.array(CompetitorCellSchema)).optional().default([]),
    sevenPowersSummary: z.string().optional().default(''),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const ScenarioTableSchema = z
  .object({
    type: z.literal('scenario_table'),
    title: z.string(),
    description: z.string().optional().default(''),
    scenarios: z
      .array(
        z.object({
          name: z.string(),
          probability: z.string().optional().default(''),
          keyDrivers: z.array(z.string()).optional().default([]),
          financialOutcome: z.string().optional().default(''),
          strategicImplication: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const InsightCardsSchema = z
  .object({
    type: z.literal('insight_cards'),
    title: z.string(),
    cards: z
      .array(
        z.object({
          title: z.string(),
          description: z.string(),
          highlighted: z.boolean().optional().default(false),
          ctaLabel: z.string().optional().default('Strategic Pillar'),
          horizon: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

const OpportunitiesRisksSchema = z
  .object({
    type: z.literal('opportunities_risks'),
    title: z.string(),
    opportunities: z
      .array(
        z.object({
          title: z.string(),
          description: z.string(),
          impact: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    risks: z
      .array(
        z.object({
          title: z.string(),
          description: z.string(),
          severity: z.string().optional().default(''),
          mitigation: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

const PersonaCardsSchema = z
  .object({
    type: z.literal('persona_cards'),
    title: z.string(),
    personas: z
      .array(
        z.object({
          name: z.string(),
          segment: z.string().optional().default('Core ICP'),
          painPoints: z.array(z.string()).optional().default([]),
          motivation: z.string().optional().default(''),
          willingnessToPay: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

const StatHighlightSchema = z
  .object({
    type: z.literal('stat_highlight'),
    title: z.string(),
    stats: z
      .array(
        z.object({
          label: z.string(),
          value: z.union([z.string(), z.number()]).transform(String),
          trend: z.enum(['up', 'down', 'flat']).catch('up'),
          change: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    context: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const CompetitorDeepDivesSchema = z
  .object({
    type: z.literal('competitor_deep_dives'),
    title: z.string(),
    whitespaceSummary: z.string().optional().default(''),
    competitors: z
      .array(
        z.object({
          name: z.string(),
          website: z.string().optional().default(''),
          servicesOffered: z.string().optional().default(''),
          pricing: z.string().optional().default('Not publicly disclosed'),
          marketPositioning: z.string().optional().default(''),
          marketingChannels: z.string().optional().default(''),
          salesStrategy: z.string().optional().default(''),
          customerFeedback: z.string().optional().default(''),
          customerJourney: z.string().optional().default(''),
          swot: z
            .object({
              strengths: CoercedStringArray.optional().default([]),
              weaknesses: CoercedStringArray.optional().default([]),
              opportunities: CoercedStringArray.optional().default([]),
              threats: CoercedStringArray.optional().default([]),
            })
            .optional(),
          comparisonVsUs: z.string().optional().default(''),
          takeawayForUs: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

const ContentPlanSchema = z
  .object({
    type: z.literal('content_plan'),
    title: z.string(),
    channelAudit: z
      .array(
        z.object({
          channel: z.string(),
          whatWorks: z.string().optional().default(''),
          whatIsMissing: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    brandStoryAndTone: z.string().optional().default(''),
    contentPillars: CoercedStringArray.optional().default([]),
    threeMonthCalendar: z
      .array(
        z.object({
          month: z.string(),
          theme: z.string(),
          formats: z.string().optional().default(''),
          platforms: z.string().optional().default(''),
          cadence: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    influencerTargets: z
      .union([z.array(InfluencerTargetItemSchema), z.string()])
      .transform((v) => (Array.isArray(v) ? v : v.trim() ? [v.trim()] : []))
      .optional()
      .default([]),
    repeatBookingIdeas: z
      .union([z.array(RepeatBookingIdeaItemSchema), z.string()])
      .transform((v) => (Array.isArray(v) ? v : v.trim() ? [v.trim()] : []))
      .optional()
      .default([]),
    platformPlan: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const GtmExpansionSchema = z
  .object({
    type: z.literal('gtm_expansion'),
    title: z.string(),
    geographicExpansion: z
      .array(
        z.object({
          area: z.string(),
          demandSignal: z.string().optional().default(''),
          competitionLevel: z.string().optional().default(''),
          entryPlaybook: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    localAcquisitionChannels: z
      .array(
        z.object({
          channel: z.string(),
          tactic: z.string(),
          expectedImpact: z.string().optional().default(''),
        })
      )
      .optional()
      .default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const StrategicAlternativeSchema = z.object({
  optionName: z.string(),
  evaluationFocus: z.string().optional().default(''),
  summary: z.string().optional().default(''),
  recommended: z.boolean().optional().default(false),
  impactScore: CoercedNumber.transform((n) => Math.max(1, Math.min(10, Math.round(Number.isFinite(n) ? n : 5)))),
  feasibilityScore: CoercedNumber.transform((n) => Math.max(1, Math.min(10, Math.round(Number.isFinite(n) ? n : 5)))),
  upside: z.string().optional().default(''),
  costAndInvestment: z.string().optional().default(''),
  netBenefitAssessment: z.string().optional().default(''),
  keyRisksAndDependencies: z.array(z.string()).optional().default([]),
  opportunityCost: z.string().optional().default(''),
  verdict: z.string().optional().default(''),
});

const StrategicDecisionSchema = z.object({
  id: z.string().optional().default('decision-1'),
  decisionTitle: z.string(),
  opportunitySummary: z.string().optional().default(''),
  recommendedOptionName: z.string().optional().default(''),
  consistencyStatus: z.enum(['valid', 'invalid']).optional().default('valid'),
  consistencyIssues: z.array(z.string()).optional().default([]),
  recommendationRationale: z.string().optional().default(''),
  supportingAssumptions: z.array(z.string()).optional().default([]),
  reversalTriggers: z.array(z.string()).optional().default([]),
  alternatives: z.array(StrategicAlternativeSchema).optional().default([]),
  executionSequence: z
    .array(
      z.object({
        phase: z.string(),
        timeframe: z.string().optional().default(''),
        action: z.string(),
        owner: z.string().optional().default('Leadership'),
        dependencies: z.array(z.string()).optional().default([]),
        gateCriteria: z.string().optional().default(''),
      })
    )
    .optional()
    .default([]),
  expectedOutcomesAndKpis: z
    .array(
      z.object({
        kpi: z.string(),
        baseline: z.string().optional().default('Current baseline'),
        target: z.string(),
        timeframe: z.string().optional().default('12 months'),
        measurementMethod: z.string().optional().default('Quarterly tracking'),
      })
    )
    .optional()
    .default([]),
  citationIds: CitationIdsSchema,
});

export const StrategicOptionsSchema = z
  .object({
    type: z.literal('strategic_options'),
    title: z.string(),
    opportunitiesIdentified: z
      .array(
        z.object({
          id: z.string().optional().default('opp-1'),
          opportunity: z.string(),
          evidenceSummary: z.string().optional().default(''),
          urgency: z.enum(['Immediate', 'High', 'Medium']).catch('High'),
          citationIds: CitationIdsSchema,
        })
      )
      .optional()
      .default([]),
    decisions: z.array(StrategicDecisionSchema).optional().default([]),
    insight: z.string().optional().default(''),
    citations: CitationIdsSchema,
  })
  .passthrough();

const TextSectionSchema = z
  .object({
    type: z.literal('text_section'),
    title: z.string(),
    body: z.string().optional().default(''),
    bulletPoints: z.array(z.string()).optional().default([]),
    citations: CitationIdsSchema,
  })
  .passthrough();

export const SectionSchema = z.discriminatedUnion('type', [
  ExecutiveSummarySchema,
  WhyNowSchema,
  MarketSizingSchema,
  BarChartSchema,
  WaterfallChartSchema,
  DonutChartSchema,
  PositioningMatrixSchema,
  CompetitorTableSchema,
  ScenarioTableSchema,
  InsightCardsSchema,
  OpportunitiesRisksSchema,
  PersonaCardsSchema,
  CompetitorDeepDivesSchema,
  ContentPlanSchema,
  GtmExpansionSchema,
  StrategicOptionsSchema,
  StatHighlightSchema,
  TextSectionSchema,
]);

export const SectionsArraySchema = z.array(SectionSchema).min(1);

export const CalculationModelSchema = z.object({
  id: z.string().min(1),
  metric: z.string().min(1),
  label: z.string().optional().default(''),
  formula: z.string().min(1),
  inputs: z.record(z.string(), z.any()).optional().default({}),
  result: z.union([z.string(), z.number()]).transform(String),
  unit: z.string().optional().default(''),
  period: z.string().optional().default(''),
  sourceIds: z.array(z.number().int().positive()).optional().default([]),
  validated: z.boolean().optional().default(true),
});

export const FinancialValidationCheckSchema = z.object({
  id: z.string().min(1),
  category: z.enum(['comparability', 'sizing', 'currency_period', 'ratios', 'projections', 'reconciliation']).catch('ratios'),
  name: z.string().min(1),
  status: z.enum(['passed', 'warning', 'failed']).catch('passed'),
  detail: z.string().optional().default(''),
  formula: z.string().optional().default(''),
});

export const FinancialValidationSchema = z.object({
  status: z.enum(['passed', 'passed_with_warnings', 'failed']).catch('passed'),
  baseCurrency: z.string().optional().default('USD'),
  totalChecks: z.number().int().nonnegative().default(0),
  passedCount: z.number().int().nonnegative().default(0),
  warningCount: z.number().int().nonnegative().default(0),
  failedCount: z.number().int().nonnegative().default(0),
  checks: z.array(FinancialValidationCheckSchema).optional().default([]),
  warnings: z.array(z.string()).optional().default([]),
  blockedCalculations: z.array(z.string()).optional().default([]),
});

export const ResearchStatusEnum = z.enum(['SUCCESS', 'PARTIAL', 'FAILED']);
export const AuditStatusEnum = z.enum(['PASSED', 'PARTIAL', 'FAILED', 'NOT_RUN']);
export const PersistenceStatusEnum = z.enum(['SAVED', 'PENDING', 'FAILED']);

export const PublicationGateSchema = z.object({
  decision: z.enum(['PUBLISH', 'PUBLISH_WITH_WARNINGS', 'BLOCK']),
  passed: z.boolean(),
  blockingIssues: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  checkedAt: z.string(),
});

export const CredibilitySchema = z.object({
  score: z.number().min(0).max(100),
  sourceCount: z.number().int().nonnegative(),
  primaryFilingCount: z.number().int().nonnegative(),
  verifiedFactCount: z.number().int().nonnegative(),
  estimateCount: z.number().int().nonnegative(),
  methodologyNote: z.string(),
  totalClaims: z.number().int().nonnegative().optional().default(0),
  extractedClaimsCount: z.number().int().nonnegative().optional().default(0),
  verifiedCount: z.number().int().nonnegative().optional().default(0),
  partiallySupportedCount: z.number().int().nonnegative().optional().default(0),
  estimatedCount: z.number().int().nonnegative().optional().default(0),
  disputedCount: z.number().int().nonnegative().optional().default(0),
  unsupportedCount: z.number().int().nonnegative().optional().default(0),
  unverifiedCount: z.number().int().nonnegative().optional().default(0),
  contradictionCount: z.number().int().nonnegative().optional().default(0),
  totalBatches: z.number().int().nonnegative().optional().default(0),
  succeededBatches: z.number().int().nonnegative().optional().default(0),
  failedBatches: z.number().int().nonnegative().optional().default(0),
  extractionMode: z.enum(['llm', 'fallback', 'none']).optional().default('llm'),
  contradictionScanStatus: z.enum(['passed', 'failed', 'skipped']).optional().default('passed'),
  auditStatus: AuditStatusEnum.optional().default('NOT_RUN'),
});

function humanizeFallbackKey(key) {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function summarizeMalformedSectionToReadableFallback(raw) {
  const bullets = [];
  let body = String(
    raw.body ||
      raw.content ||
      raw.answer ||
      raw.insight ||
      raw.whitespaceSummary ||
      raw.brandStoryAndTone ||
      raw.description ||
      ''
  ).trim();

  if (raw.type === 'competitor_deep_dives' && Array.isArray(raw.competitors)) {
    for (const c of raw.competitors) {
      if (!c || typeof c !== 'object') continue;
      const parts = [
        c.name ? `${c.name}:` : null,
        c.marketPositioning || c.servicesOffered || '',
        c.pricing ? `(Pricing: ${c.pricing})` : '',
        c.takeawayForUs ? `Takeaway: ${c.takeawayForUs}` : '',
      ].filter(Boolean);
      if (parts.length) bullets.push(parts.join(' ').trim());
    }
  } else if (raw.type === 'content_plan') {
    if (Array.isArray(raw.channelAudit)) {
      for (const ch of raw.channelAudit) {
        if (!ch || typeof ch !== 'object') continue;
        bullets.push(
          `${ch.channel || 'Channel'} — Works: ${ch.whatWorks || 'N/A'} | Missing: ${ch.whatIsMissing || 'N/A'}`
        );
      }
    }
    if (Array.isArray(raw.contentPillars) && raw.contentPillars.length) {
      bullets.push(`Content Pillars: ${raw.contentPillars.filter(Boolean).join(', ')}`);
    }
    if (Array.isArray(raw.threeMonthCalendar)) {
      for (const m of raw.threeMonthCalendar) {
        if (!m || typeof m !== 'object') continue;
        bullets.push(`${m.month || 'Month'}: ${m.theme || ''} (${m.formats || ''} · ${m.cadence || ''})`);
      }
    }
  } else {
    for (const [k, v] of Object.entries(raw)) {
      if (['type', 'title', 'citations', 'body', 'content', 'answer', 'insight'].includes(k)) continue;
      if (typeof v === 'string' && v.trim()) {
        bullets.push(`${humanizeFallbackKey(k)}: ${v.trim()}`);
      } else if (Array.isArray(v)) {
        for (const item of v.slice(0, 8)) {
          if (typeof item === 'string' && item.trim()) {
            bullets.push(`${humanizeFallbackKey(k)}: ${item.trim()}`);
          } else if (item && typeof item === 'object') {
            const label = Object.entries(item)
              .filter(([, iv]) => typeof iv === 'string' || typeof iv === 'number')
              .map(([ik, iv]) => `${humanizeFallbackKey(ik)}: ${iv}`)
              .join(' · ');
            if (label) bullets.push(label);
          }
        }
      }
    }
  }

  if (!body && bullets.length === 0) {
    body = 'This exhibit could not be formatted cleanly from the model output. Regenerate this section to refresh structured details.';
  }

  return {
    type: 'text_section',
    title: String(raw.title || 'Strategic Analysis'),
    body,
    bulletPoints: Array.isArray(raw.bulletPoints || raw.bullets)
      ? [...(raw.bulletPoints || raw.bullets), ...bullets]
      : bullets,
    citations: Array.isArray(raw.citations) ? raw.citations.filter((n) => Number.isInteger(n) && n > 0) : [],
  };
}

/**
 * Validates raw section arrays with graceful readable fallback (NEVER raw JSON strings).
 */
export function validateAndNormalizeSections(rawSections) {
  if (!Array.isArray(rawSections)) {
    throw new Error('Report sections must be an array.');
  }

  const normalized = [];
  for (const raw of rawSections) {
    if (!raw || typeof raw !== 'object') continue;
    const parsed = SectionSchema.safeParse(raw);
    if (parsed.success) {
      normalized.push(parsed.data);
    } else {
      console.warn(
        `[ReportSchemas] Section "${raw.type || 'unknown'}" failed schema validation; converting to readable summary:`,
        parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      );
      normalized.push(summarizeMalformedSectionToReadableFallback(raw));
    }
  }

  if (normalized.length === 0) {
    throw new Error('No valid sections could be parsed from AI output.');
  }
  return normalized;
}

