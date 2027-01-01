import crypto from 'crypto';
import {
  fetchSecEdgarFinancials,
  fetchWikipediaSummary,
  fetchWebsiteContent,
  searchWebGeneral,
  parseCompetitorsInput,
  profileTargetEntity,
  researchSingleCompetitor,
  webGroundedSearch,
} from './researchTools.js';
import {
  validateAndNormalizeSections,
  CredibilitySchema,
  PublicationGateSchema,
} from './reportSchemas.js';
import { callUnifiedLLM } from './llmRouter.js';
import { verifyReportClaims } from './claimVerificationService.js';
import { extractStructuredFinancialDataset } from './financialExtractionService.js';
import { runCalculationEngine } from './calculationEngine.js';
import { validateFinancialCalculations, validateMarketSizingPlausibility } from './financialValidator.js';
import { buildValidatedCharts, lockValidatedChartsIntoSections } from './chartBuilder.js';
import { generateStrategicOptionsExhibit } from './strategicDecisionService.js';
import { discoverCompetitors } from './competitorDiscoveryService.js';
import {
  validateCrossExhibitConsistency,
  sanitizeZeroCounterPlaceholders,
  buildCanonicalCompetitors,
  formatCanonicalCompetitorsBlock,
} from './crossExhibitValidator.js';

/**
 * Deduplicates retrieved citations and assigns 1-based citation IDs,
 * preserving publication/data dates and verbatim evidence passages.
 */
function buildCitationRegistry(rawCitations) {
  const seen = new Map();
  const registry = [];

  for (const c of rawCitations) {
    if (!c || (!c.url && !c.title)) continue;
    const key = (c.url || c.title).toLowerCase().replace(/\/$/, '');
    const passages = Array.isArray(c.evidencePassages) && c.evidencePassages.length > 0
      ? c.evidencePassages
      : c.snippet
        ? [c.snippet]
        : [];

    if (seen.has(key)) {
      const existing = seen.get(key);
      if (!existing.snippet && c.snippet) existing.snippet = c.snippet;
      if (!existing.publicationDate && (c.publicationDate || c.date)) {
        existing.publicationDate = c.publicationDate || c.date;
        existing.date = existing.publicationDate;
      }
      if (!existing.dataDate && c.dataDate) existing.dataDate = c.dataDate;
      for (const p of passages) {
        if (p && !existing.evidencePassages.includes(p)) {
          existing.evidencePassages.push(p);
        }
      }
      continue;
    }

    const pubDate = c.publicationDate || c.date || '';
    const entry = {
      id: registry.length + 1,
      title: c.title || c.publisher || 'Source',
      url: c.url || '',
      publisher: c.publisher || 'Web Source',
      date: pubDate,
      publicationDate: pubDate,
      dataDate: c.dataDate || '',
      tier: c.tier || 'Web Research',
      snippet: c.snippet || '',
      evidencePassages: [...passages],
    };
    seen.set(key, entry);
    registry.push(entry);
  }
  return registry;
}

function generateReportId(company) {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const hash = crypto
    .createHash('sha1')
    .update(`${company}-${Date.now()}-${Math.random()}`)
    .digest('hex')
    .slice(0, 4)
    .toUpperCase();
  return `CI-${datePart}-${hash}`;
}

/**
 * Multi-Agent Grounded Research Pipeline:
 *  Stage 1: Parallel Primary Source (SEC EDGAR + Wikipedia) & Live Web Search Specialists
 *  Stage 2: Quantitative & Structured Fact Anchoring
 *  Stage 3: McKinsey / Sequoia Lead Strategist Synthesis (SCQA + Pyramid + Exhibits)
 *  Stage 4: Fact-Checker / Citation Auditor Pass
 */
export const orchestrateAgents = async (
  company,
  type = 'Entire Report',
  geography = 'Global Markets',
  depth = 'detailed',
  onProgress = null,
  options = {}
) => {
  const { website = '', description = '', knownCompetitors = '' } = options || {};
  const normalizedDepth = depth === 'quick' ? 'quick' : 'detailed';
  const emit = (stage, progress, log, extra = {}) => {
    console.log(`[Orchestrator] [${progress}%] (${stage}) ${log}`);
    if (typeof onProgress === 'function') {
      onProgress({ stage, progress, log, ...extra });
    }
  };

  emit('init', 5, `Initializing ${normalizedDepth.toUpperCase()} research pipeline for ${company} (${geography})...`);

  // =========================================================================
  // STAGE 1A: ENTITY IDENTIFICATION & PRIMARY GROUNDING
  // =========================================================================
  emit('retrieval', 12, `Crawling company website, SEC EDGAR 10-K, Wikipedia & web mentions for ${company}...`);

  const [secResult, wikiResult, siteResult, companyWebResult] = await Promise.allSettled([
    fetchSecEdgarFinancials(company),
    fetchWikipediaSummary(company),
    website ? fetchWebsiteContent(website) : Promise.resolve(null),
    searchWebGeneral(`${company} ${geography}`, { maxResults: 5, geography }),
  ]);

  const secData = secResult.status === 'fulfilled' ? secResult.value : null;
  const wikiData = wikiResult.status === 'fulfilled' ? wikiResult.value : null;
  let siteData = siteResult.status === 'fulfilled' ? siteResult.value : null;
  const companyWebHits = companyWebResult.status === 'fulfilled' ? companyWebResult.value || [] : [];

  // If no website URL was given, crawl top non-news official domain hit if one appeared
  if (!siteData && companyWebHits.length > 0) {
    const candidate = companyWebHits.find(
      (h) =>
        h.url &&
        !h.url.includes('news.google.com') &&
        !h.url.includes('wikipedia.org') &&
        !h.url.includes('linkedin.com')
    );
    if (candidate) {
      siteData = await fetchWebsiteContent(candidate.url);
    }
  }

  // Early Identity Gate: stop if no external sources AND no user-provided context/site exist
  const hasAnyCompanyEvidence = Boolean(secData || wikiData || siteData || companyWebHits.length > 0);
  if (!hasAnyCompanyEvidence && !description.trim()) {
    emit('retrieval', 20, `Grounding Gate: 0 external sources found for "${company}". Stopping before synthesis.`);
    const gateErr = new Error(
      `We could not find verified external sources for "${company}" in ${geography}. To prevent fabricated claims, report generation was stopped. Please provide the company website URL, exact legal name, stock ticker, or a brief description of what the company does.`
    );
    gateErr.code = 'INSUFFICIENT_SOURCES';
    gateErr.sourcesFound = 0;
    throw gateErr;
  }

  const entityProfile = await profileTargetEntity({
    company,
    website: siteData?.url || website,
    description,
    geography,
    secData,
    wikiData,
    siteData,
    webHits: companyWebHits,
  });

  emit(
    'retrieval',
    22,
    `Profiled entity: ${entityProfile.subVertical} (${entityProfile.businessModel})`
  );

  // =========================================================================
  // STAGE 1B: CATEGORY-PIVOT INDUSTRY SEARCH & PER-COMPETITOR DEEP-DIVES
  // =========================================================================
  const parsedCompetitors = parseCompetitorsInput(knownCompetitors);

  const categoryQueries =
    normalizedDepth === 'quick'
      ? [
        {
          key: 'Industry Market & Demand',
          query: `${entityProfile.industryCategory} ${entityProfile.subVertical} market size CAGR demand trends ${geography}`,
        },
        {
          key: 'Customer Pain Points & GTM',
          query: `${entityProfile.subVertical} target audience customer pain points pricing marketing channels ${geography}`,
        },
      ]
      : [
        {
          key: 'Industry Overview, Trends & Sizing',
          query: `${entityProfile.industryCategory} ${entityProfile.subVertical} market size TAM CAGR growth drivers ${geography}`,
        },
        {
          key: 'Target Audience & Buyer Pain Points',
          query: `${entityProfile.subVertical} customer pain points buyer personas willingness to pay friction ${geography}`,
        },
        {
          key: 'Competitor Discovery & Market Positioning',
          query: `top ${entityProfile.subVertical} startups companies competitors pricing in ${geography}`,
        },
        {
          key: 'Content, Influencers & Local GTM Channels',
          query: `${entityProfile.subVertical} marketing strategy influencers acquisition retention channels ${geography}`,
        },
      ];

  emit(
    'retrieval',
    28,
    `Running ${categoryQueries.length} category-level research tracks + researching ${parsedCompetitors.length || 'discovered'} competitors...`
  );

  const categoryResults = await Promise.allSettled(
    categoryQueries.map(async (spec) => {
      const res = await webGroundedSearch(spec.query, {
        maxResults: normalizedDepth === 'detailed' ? 5 : 4,
        geography,
      });
      return { key: spec.key, ...res };
    })
  );

  const collectedCitations = [];
  const specialistDossiers = [];

  if (secData) {
    collectedCitations.push(secData.source);
    emit('retrieval', 34, `SEC EDGAR 10-K match: ${secData.entityName} (${secData.ticker}), FY${secData.latestYear}`);
  }
  if (siteData) {
    collectedCitations.push(siteData.source);
    emit('retrieval', 36, `Crawled company site: ${siteData.url}`);
  }
  if (wikiData) {
    collectedCitations.push(wikiData.source);
  }
  collectedCitations.push(...companyWebHits);

  for (const cr of categoryResults) {
    if (cr.status === 'fulfilled' && cr.value) {
      collectedCitations.push(...cr.value.citations);
      specialistDossiers.push(`### INDUSTRY TRACK: ${cr.value.key}\n${cr.value.text}`);
    }
  }

  // Build competitor list from user-supplied targets + 90s multi-round competitorDiscoveryService
  // (LLM synthesizes findings from this evidence — it does NOT invent the competitor list.)
  let competitorTargets = [...parsedCompetitors];
  let discoverySummary = null;
  if (competitorTargets.length < 3) {
    try {
      emit('retrieval', 38, 'Running multi-round competitor discovery (direct, indirect & benchmarks)...');
      discoverySummary = await discoverCompetitors(
        {
          company,
          website: siteData?.url || website,
          description: entityProfile.whatTheyDo,
          geography,
          services: [entityProfile.subVertical, entityProfile.industryCategory].filter(Boolean),
          customers: [entityProfile.targetCustomer].filter(Boolean),
          businessModel: entityProfile.businessModel,
          scale: entityProfile.isPrivateOrSmall ? 'local boutique SME' : 'large enterprise',
        },
        {
          config: { timeBudgetMs: normalizedDepth === 'quick' ? 30_000 : 90_000 },
        }
      );

      // Add only confirmed direct & indirect competitors to deep-dive list (never force 5!).
      // Industry benchmarks are kept separately so global giants are never conflated with direct peers.
      const seenNames = new Set(competitorTargets.map((c) => c.name.toLowerCase()));
      for (const dc of [...discoverySummary.directCompetitors, ...discoverySummary.indirectCompetitors]) {
        if (dc?.name && !seenNames.has(dc.name.toLowerCase()) && dc.name.toLowerCase() !== company.toLowerCase()) {
          seenNames.add(dc.name.toLowerCase());
          competitorTargets.push({
            name: dc.name,
            website: dc.url || dc.domain || '',
            classification: dc.classification,
            reasoning: dc.reasoning,
          });
        }
      }
    } catch (discErr) {
      console.warn('[Agent Engine] Competitor discovery failed gracefully:', discErr.message);
    }
  }

  const maxCompetitorsToDeepDive = normalizedDepth === 'detailed' ? 7 : 4;
  competitorTargets = competitorTargets.slice(0, maxCompetitorsToDeepDive);

  emit('retrieval', 40, `Deep-diving ${competitorTargets.length} competitors (services, pricing, positioning, SWOT)...`);

  const competitorDossiers = [];
  if (competitorTargets.length > 0) {
    const compResults = await Promise.allSettled(
      competitorTargets.map((ct) =>
        researchSingleCompetitor({
          compName: ct.name,
          compWebsite: ct.website,
          company,
          entityProfile,
          geography,
        })
      )
    );
    for (const r of compResults) {
      if (r.status === 'fulfilled' && r.value) {
        competitorDossiers.push(r.value);
        collectedCitations.push(...r.value.citations);
      }
    }
  }

  const sources = buildCitationRegistry(collectedCitations);
  emit('retrieval', 48, `Compiled ${sources.length} deduplicated sources across company, competitors & industry.`, {
    sourcesCount: sources.length,
    secMatched: Boolean(secData),
  });

  // Final Strict Grounding Gate
  const MIN_GROUNDED_SOURCES = 2;
  if (sources.length === 0 || (!secData && !siteData && sources.length < MIN_GROUNDED_SOURCES)) {
    emit(
      'retrieval',
      48,
      `Grounding Gate triggered: only ${sources.length} verified source(s) found. Stopping before synthesis.`
    );
    const gateErr = new Error(
      `We could not find enough verified external sources for "${company}" in ${geography} (found ${sources.length}). To prevent fabricated or estimate-only claims, report generation was stopped. Please try the exact legal company name, stock ticker (e.g., AAPL, NVDA), or paste the company website URL.`
    );
    gateErr.code = 'INSUFFICIENT_SOURCES';
    gateErr.sourcesFound = sources.length;
    throw gateErr;
  }

  const companyProfileBlock = `=== TARGET COMPANY ENTITY PROFILE ===
Name: ${company}
Website: ${siteData?.url || website || 'Not crawled'}
Detected Channels on Site: ${siteData?.detectedChannels?.map((c) => `${c.channel}: ${c.url}`).join(', ') || 'None detected'}
What They Do: ${entityProfile.whatTheyDo}
Category / Sub-Vertical: ${entityProfile.industryCategory} / ${entityProfile.subVertical}
Business Model: ${entityProfile.businessModel}
Target Customer: ${entityProfile.targetCustomer}
Pricing Summary: ${entityProfile.pricingSummary}
Value Proposition: ${entityProfile.valueProposition}
${siteData ? `\nCrawled Site Excerpt:\n${siteData.text.slice(0, 2600)}` : ''}`;

  // Single canonical competitor dataset shared by BOTH competitor_table (batchBPrompt)
  // and competitor_deep_dives (batchCompDeepDivePrompt).
  const canonicalCompetitors = buildCanonicalCompetitors({
    competitorTargets,
    competitorDossiers,
    discoverySummary,
    company,
  });
  const competitorDossierBlock = formatCanonicalCompetitorsBlock(canonicalCompetitors);

  const secContextBlock = secData
    ? `=== VERIFIED U.S. SEC EDGAR 10-K GAAP DATA (${secData.entityName} | ${secData.ticker}) ===
Summary: ${JSON.stringify(secData.summary)}
Annual Series ($B): ${JSON.stringify(secData.annualSeries)}
`
    : '=== SEC EDGAR ===\nNo U.S. public 10-K XBRL match found (company may be private or non-U.S. listed).\n';

  const wikiBlock = wikiData ? `=== WIKIPEDIA PROFILE ===\n${wikiData.extract}\n` : '';

  const citationsIndexText = sources
    .map((s) => `[${s.id}] (${s.tier}) ${s.title} — ${s.publisher}${s.date ? ` (${s.date})` : ''} | URL: ${s.url}`)
    .join('\n');

  const fullGroundedDossier = `${companyProfileBlock}\n\n${secContextBlock}\n${wikiBlock}\n=== CATEGORY & MARKET RESEARCH ===\n${specialistDossiers.join('\n\n')}\n\n${competitorDossierBlock}\n\n=== VERIFIED CITATION REGISTRY ===\n${citationsIndexText}`;

  // =========================================================================
  // STAGE 2: STRUCTURED EXTRACTION -> CALCULATION ENGINE -> VALIDATION -> CHARTS
  // =========================================================================
  emit('structuring', 55, 'Extracting structured financial data (Revenue vs. Gross Bookings, EBITDA, TAM/SAM/SOM)...');

  const structuredDataset = await extractStructuredFinancialDataset({
    company,
    type,
    geography,
    secData,
    sources,
    fullGroundedDossier,
    competitorNames: competitorDossiers.map((c) => c.name),
  });

  emit('structuring', 60, 'Running deterministic calculation engine & independent ratio/comparability validation...');

  const calculated = runCalculationEngine(structuredDataset, secData);
  const financialValidation = validateFinancialCalculations(structuredDataset, calculated);

  // Wire market-sizing plausibility check BEFORE Stage 3 synthesis (preserving original estimates)
  let marketSizingPlausibility = null;
  if (calculated?.marketSizing) {
    const ms = calculated.marketSizing;
    marketSizingPlausibility = validateMarketSizingPlausibility({
      tam: ms.tam,
      sam: ms.sam,
      som: ms.som,
      marketDefinition: ms.marketMetricBasis || ms.methodology || '',
      geography,
      currency: calculated.baseCurrency,
      period: ms.targetYear ? String(ms.targetYear) : '',
      methodology: ms.methodology || '',
    });
    if (marketSizingPlausibility.flags?.length > 0) {
      for (const fl of marketSizingPlausibility.flags) {
        if (fl.severity === 'high' || fl.severity === 'warning') {
          financialValidation.warnings.push(`[Market Plausibility] ${fl.message}`);
        }
      }
      financialValidation.warnings = Array.from(new Set(financialValidation.warnings));
      if (marketSizingPlausibility.status === 'needs_validation' && financialValidation.status === 'passed') {
        financialValidation.status = 'passed_with_warnings';
      }
    }
  }

  const validatedCharts = buildValidatedCharts(calculated, financialValidation);
  if (marketSizingPlausibility) {
    validatedCharts.factSheetText = `${validatedCharts.factSheetText}\nMARKET SIZING PLAUSIBILITY STATUS: ${marketSizingPlausibility.status.toUpperCase()} | SOM % OF SAM: ${marketSizingPlausibility.somCapturePctOfSam ?? 'N/A'}% | FLAGS: ${(marketSizingPlausibility.flags || []).map((f) => f.message).join(' ; ') || 'None'} (Original estimates preserved; do NOT silently delete or present unvalidated capture assumptions as certain.)`;
  }

  if (financialValidation.blockedCalculations?.length > 0) {
    emit(
      'structuring',
      64,
      `Comparability Guard: ${financialValidation.blockedCalculations[0]}`
    );
  } else {
    emit(
      'structuring',
      64,
      `Financial validation ${financialValidation.status.toUpperCase()} (${financialValidation.passedCount}/${financialValidation.totalChecks} checks passed, ${calculated.calculationModels.length} calculation models).`
    );
  }

  // =========================================================================
  // STAGE 3: SEQUOIA + MCKINSEY LEAD STRATEGIST SYNTHESIS (BATCHED FOR RELIABILITY)
  // =========================================================================
  emit('synthesis', 70, 'Synthesizing SCQA Executive Memo, Why Now, Market Sizing & Financials...');

  const writerSystem = `You are a Managing Partner at Sequoia Capital collaborating with a Senior Partner at McKinsey & Company.
Produce an institutional Investment Committee & Board-grade Strategic Dossier on "${company}" (${type} | ${geography}).

STRICT CONSULTING STANDARDS:
1. SCQA + PYRAMID PRINCIPLE: Every section headline MUST be a sharp, quantified Action Title (a full-sentence assertion answering "So What?"). Never write generic titles like "Market Analysis" or "Competitors".
2. GROUNDING & HONESTY: Ground every metric in the provided SEC EDGAR data, VALIDATED QUANTITATIVE FACT SHEET, and Specialist Web Research. Cite sources inline as [1], [2] matching the Verified Citation Registry, and list those integer IDs in each section's "citations" array. If a figure is modeled or estimated, explicitly label it "(Est.)". Never invent precision.
3. CONSUME VALIDATED NUMBERS ONLY: Do NOT independently calculate or invent chart numbers, waterfall totals, margins, CAGRs, or TAM/SAM/SOM figures. Consume the exact numbers from the VALIDATED QUANTITATIVE FACT SHEET. Never compare recognized Revenue against Gross Bookings/GMV to compute market share, and never present TAM as SOM.
4. HONEST EVIDENCE & ANALYTICAL DEPTH: Never report undisclosed private-company revenue as zero, never invent leadership quotations, never invent willingness-to-pay numbers, and distinguish "not detected" from "confirmed absent". Avoid irrelevant local channels (e.g., clinics/daycares) unless directly supported by buyer behavior. Ensure recommended strategic options and their rationale agree without contradictions.
5. MECE COVERAGE: No repetitive filler across sections. Every exhibit must advance the strategic decision.

ALLOWED SECTION SCHEMAS:
1) "executive_summary" (MUST BE SECTION 1):
   { "type": "executive_summary", "title": "Action Title...", "situation": "...", "complication": "...", "question": "...", "answer": "...", "pullQuote": "...", "body": "...", "quickStats": [{ "label": "...", "value": "..." }], "confidence": "HIGH"|"MEDIUM"|"LOW", "citations": [1,2] }
2) "why_now":
   { "type": "why_now", "title": "Action Title...", "catalyst": "...", "timingAssessment": "...", "drivers": [{ "title": "...", "category": "Tech|Regulatory|Macro|Behavior", "evidence": "...", "citationIds": [1] }], "citations": [1] }
3) "market_sizing":
   { "type": "market_sizing", "title": "Action Title...", "tam": {"value":"...","description":"..."}, "sam": {"value":"...","description":"..."}, "som": {"value":"...","description":"..."}, "cagr": "...", "methodology": "...", "assumptions": ["..."], "chartData": [{"label":"TAM","value":100},{"label":"SAM","value":35},{"label":"SOM","value":5}], "unit": "$B", "insight": "...", "citations": [1] }
4) "bar_chart":
   { "type": "bar_chart", "title": "Action Title...", "description": "...", "unit": "$B", "chartData": [{"label":"FY22","value":81.5}], "sourceNote": "Source: [1]", "insight": "...", "citations": [1] }
5) "waterfall_chart":
   { "type": "waterfall_chart", "title": "Action Title...", "description": "...", "unit": "$B or %", "steps": [{"label":"Gross Rev","value":100,"kind":"start"},{"label":"COGS","value":-45,"kind":"negative"},{"label":"Gross Profit","value":55,"kind":"total"}], "insight": "...", "citations": [1] }
6) "donut_chart":
   { "type": "donut_chart", "title": "Action Title...", "description": "...", "segments": [{"label":"Segment A","value":58,"color":"#c8a84b"}], "insight": "...", "citations": [1] }
7) "positioning_matrix":
   { "type": "positioning_matrix", "title": "Action Title...", "description": "...", "xAxisLabel": "GTM & Scale Execution →", "yAxisLabel": "Technical / Moat Depth →", "quadrants": {"topRight":"Category Leaders","topLeft":"Niche Innovators","bottomRight":"Scale Challengers","bottomLeft":"Legacy / Emerging"}, "points": [{"name":"...","x":82,"y":78,"highlight":true}], "insight": "...", "citations": [1] }
8) "competitor_table" (Qualitative, evidence-backed comparison ONLY — do NOT invent 0-100 scores like "92/100" without a cited source):
   { "type": "competitor_table", "title": "Action Title...", "columns": ["Player","Classification","Target Segment","Pricing Model","Moat / Core Edge"], "rows": [["Name", "Direct Competitor | Indirect Competitor | Industry Benchmark", "Who they serve", "Observed pricing or Not Disclosed", "Evidence-backed edge [1]"]], "sevenPowersSummary": "...", "insight": "...", "citations": [1] }
9) "scenario_table":
   { "type": "scenario_table", "title": "Action Title...", "description": "...", "scenarios": [{"name":"Bull Case","probability":"25%","keyDrivers":["..."],"financialOutcome":"...","strategicImplication":"..."},{"name":"Base Case","probability":"50%","keyDrivers":["..."],"financialOutcome":"...","strategicImplication":"..."},{"name":"Bear Case","probability":"25%","keyDrivers":["..."],"financialOutcome":"...","strategicImplication":"..."}], "insight": "...", "citations": [1] }
10) "opportunities_risks":
   { "type": "opportunities_risks", "title": "Action Title...", "opportunities": [{"title":"...","description":"...","impact":"High"}], "risks": [{"title":"...","description":"...","severity":"Critical","mitigation":"..."}], "citations": [1] }
11) "persona_cards":
   { "type": "persona_cards", "title": "Action Title...", "personas": [{"name":"...","segment":"...","painPoints":["..."],"motivation":"...","willingnessToPay":"..."}], "citations": [1] }
12) "competitor_deep_dives" (Detailed profile for EACH competitor + comparison vs ${company}. IMPORTANT: Do NOT invent unsupported 0-100 scores like "92/100 Pricing Transparency". Use qualitative, evidence-backed comparisons only. Clearly label large global firms like Accenture/Deloitte/EY/KPMG/PwC as "Industry Benchmark" rather than direct competitors when ${company} is a specialised SME or regional provider):
   { "type": "competitor_deep_dives", "title": "Action Title...", "whitespaceSummary": "Key underserved gaps for ${company}...", "competitors": [{ "name": "...", "website": "...", "servicesOffered": "...", "pricing": "...", "marketPositioning": "...", "marketingChannels": "...", "salesStrategy": "...", "customerFeedback": "...", "customerJourney": "...", "swot": {"strengths":["..."],"weaknesses":["..."],"opportunities":["..."],"threats":["..."]}, "comparisonVsUs": "Evidence-backed comparison vs ${company} (no invented numeric scores)...", "takeawayForUs": "Actionable takeaway for ${company}..." }], "citations": [1] }
13) "content_plan" (Channel Audit, Brand Story, Pillars, 3-Month Calendar, Influencers, Retention):
   { "type": "content_plan", "title": "Action Title...", "channelAudit": [{"channel":"Website / Instagram / Play Store / LinkedIn","whatWorks":"...","whatIsMissing":"..."}], "brandStoryAndTone": "...", "contentPillars": ["Pillar 1","Pillar 2","Pillar 3"], "threeMonthCalendar": [{"month":"Month 1","theme":"...","formats":"Reels / Carousels / Shorts","platforms":"Instagram, YouTube","cadence":"4x/week"}], "influencerTargets": ["Category / local creator archetype or named handle"], "repeatBookingIdeas": ["Offer / reminder / referral hook"], "platformPlan": "...", "citations": [1] }
14) "gtm_expansion" (Local Neighborhood Expansion & Acquisition Playbook):
   { "type": "gtm_expansion", "title": "Action Title...", "geographicExpansion": [{"area":"Neighborhood / Sub-region","demandSignal":"...","competitionLevel":"Low/Med/High","entryPlaybook":"..."}], "localAcquisitionChannels": [{"channel":"Local Community / Partnerships","tactic":"...","expectedImpact":"High"}], "insight": "...", "citations": [1] }
15) "insight_cards":
   { "type": "insight_cards", "title": "Action Title...", "cards": [{"title":"...","description":"...","highlighted":true,"ctaLabel":"0-90 Day Priority","horizon":"Q1-Q2"}], "citations": [1] }

OUTPUT: Return ONLY a valid JSON object { "sections": [ ... ] }.`;

  const sharedContext = `COMPANY: "${company}" | FRAMEWORK: "${type}" | GEOGRAPHY: "${geography}"

=== VALIDATED QUANTITATIVE FACT SHEET (CONSUMPTION-ONLY; DO NOT RECALCULATE) ===
${validatedCharts.factSheetText || 'Use only directly retrieved figures below.'}

=== VALIDATED CHART DATASETS ===
${JSON.stringify(validatedCharts.charts, null, 2)}

=== GROUNDED DOSSIER & CITATIONS ===
${fullGroundedDossier}`;

  let rawSections = [];
  let modelUsed = 'multi-provider';
  let strategicOptionsExhibit = null;
  let synthesisTotalBatches = 1;
  let synthesisFailedBatches = 0;
  let strategicOptionsFailed = false;

  const strategicOptionsPromise = generateStrategicOptionsExhibit({
    company,
    type,
    geography,
    entityProfile,
    fullGroundedDossier,
    factSheetText: validatedCharts.factSheetText,
    sources,
    depth: normalizedDepth,
  });

  if (normalizedDepth === 'quick') {
    const quickPrompt = `${sharedContext}

Generate 5 crisp sections:
1. executive_summary
2. market_sizing (or why_now)
3. persona_cards (or bar_chart)
4. competitor_deep_dives (covering the retrieved competitors with pricing, positioning, SWOT & comparison vs ${company})
5. gtm_expansion (or insight_cards).
Return ONLY { "sections": [...] }.`;
    const [res, stratRes] = await Promise.all([
      callUnifiedLLM(quickPrompt, writerSystem, { isJson: true, temperature: 0.25, maxTokens: 5800 }),
      strategicOptionsPromise,
    ]);
    rawSections = Array.isArray(res.data) ? res.data : res.data?.sections || [];
    modelUsed = res.modelUsed;
    strategicOptionsExhibit = stratRes;
  } else {
    // Detailed mode: Split into 2 parallel batches tailored to either Small/Private or Public entities
    const batchAPrompt = entityProfile.isPrivateOrSmall
      ? `${sharedContext}

Generate EXACTLY 4 sections in { "sections": [...] }:
1. executive_summary (SCQA synthesis for ${company})
2. why_now (Industry & local catalysts in ${geography})
3. market_sizing (TAM/SAM/SOM + demand guesstimate in ${geography})
4. persona_cards (2-3 detailed buyer personas, pain points & willingness to pay)
Return ONLY { "sections": [...] }.`
      : `${sharedContext}

BATCH 1 OF 2 — Generate EXACTLY 5 sections in { "sections": [...] }:
1. executive_summary (SCQA synthesis)
2. why_now (Sequoia inflection thesis)
3. market_sizing (TAM/SAM/SOM triangulation)
4. bar_chart (historical/projected financial or market trend)
5. waterfall_chart (revenue/margin bridge or TAM-to-SOM bridge)
Return ONLY { "sections": [...] }.`;

    const batchBPrompt = entityProfile.isPrivateOrSmall
      ? `${sharedContext}

${competitorDossierBlock}

Generate EXACTLY 3 sections in { "sections": [...] }:
1. bar_chart (Demand/growth trend or competitor pricing comparison)
2. positioning_matrix (2x2 Competitive Landscape plotting ${company} vs entries from the CANONICAL COMPETITOR DATASET only)
3. competitor_table (Comparison matrix using ONLY the CANONICAL COMPETITOR DATASET ids, names, and exact classifications — never promote an Industry Benchmark to Direct Competitor)
Return ONLY { "sections": [...] }.`
      : `${sharedContext}

${competitorDossierBlock}

BATCH 2 OF 2 — Generate EXACTLY 5 sections in { "sections": [...] }:
1. positioning_matrix (2x2 competitive landscape)
2. competitor_table (Comparison matrix using ONLY the CANONICAL COMPETITOR DATASET ids, names, and exact classifications)
3. competitor_deep_dives (Detailed breakdown of EACH entry in the CANONICAL COMPETITOR DATASET — preserve classification; write Not Disclosed where enrichment is missing)
4. scenario_table (Sequoia Bull / Base / Bear sensitivity)
5. opportunities_risks (Asymmetric upside & Pre-Mortem risks)
Return ONLY { "sections": [...] }.`;

    const synthJobs = [
      callUnifiedLLM(batchAPrompt, writerSystem, { isJson: true, temperature: 0.25, maxTokens: 4500 }),
      callUnifiedLLM(batchBPrompt, writerSystem, { isJson: true, temperature: 0.25, maxTokens: 4500 }),
    ];

    if (entityProfile.isPrivateOrSmall) {
      const batchCompDeepDivePrompt = `${companyProfileBlock}

${competitorDossierBlock}

=== VERIFIED CITATION REGISTRY ===
${citationsIndexText}

Generate EXACTLY 1 section of type "competitor_deep_dives" in { "sections": [...] } covering EACH of the ${canonicalCompetitors.length} entries in the CANONICAL COMPETITOR DATASET (${canonicalCompetitors.map((c) => `${c.id}: ${c.name} [${c.classification}]`).join(', ') || 'None'}).
Preserve each entry's exact classification. For any entry with Enrichment: missing, mark profile attributes as "Not Disclosed / Insufficient Evidence" — never fabricate. If 0 entries exist, return competitors: [] and state that no direct competitors were confirmed.
Return ONLY { "sections": [...] }.`;

      const batchContentGtmPrompt = `${companyProfileBlock}

=== CATEGORY & MARKET RESEARCH ===
${specialistDossiers.join('\n\n')}

=== VERIFIED CITATION REGISTRY ===
${citationsIndexText}

Generate EXACTLY 2 sections in { "sections": [...] }:
1. content_plan (Channel audit of Website/Instagram/Play Store/LinkedIn, Brand Story & Tone, 3-5 Content Pillars, 3-Month Content Calendar, local influencers in ${geography}, repeat-booking hooks)
2. gtm_expansion (2-3 promising local neighborhoods/sub-markets in ${geography} + local community acquisition channels like parent WhatsApp groups, partnerships, clinics/daycares where relevant)
Return ONLY { "sections": [...] }.`;

      synthJobs.push(
        callUnifiedLLM(batchCompDeepDivePrompt, writerSystem, { isJson: true, temperature: 0.25, maxTokens: 6500 }),
        callUnifiedLLM(batchContentGtmPrompt, writerSystem, { isJson: true, temperature: 0.25, maxTokens: 4500 })
      );
    }

    const [batchResults, stratSettled] = await Promise.all([
      Promise.allSettled(synthJobs),
      Promise.allSettled([strategicOptionsPromise]),
    ]);

    if (stratSettled[0]?.status === 'fulfilled' && stratSettled[0].value) {
      strategicOptionsExhibit = stratSettled[0].value;
    } else if (stratSettled[0]?.status === 'rejected') {
      strategicOptionsFailed = true;
      console.warn('[Agent Engine] Strategic options batch failed:', stratSettled[0].reason?.message);
    }

    synthesisTotalBatches = batchResults.length;
    synthesisFailedBatches = batchResults.filter((r) => r.status === 'rejected').length;

    emit('synthesis', 84, `Assembling ${synthesisTotalBatches - synthesisFailedBatches}/${synthesisTotalBatches} parallel synthesis tracks...`);

    for (const br of batchResults) {
      if (br.status === 'fulfilled') {
        const arr = Array.isArray(br.value.data) ? br.value.data : br.value.data?.sections || [];
        rawSections.push(...arr);
        modelUsed = br.value.modelUsed;
      } else {
        console.warn('[Agent Engine] Synthesis batch failed:', br.reason?.message);
      }
    }

    if (rawSections.length === 0) {
      throw new Error(
        batchResults[0]?.reason?.message || 'All synthesis batches failed.'
      );
    }
  }

  let sections = validateAndNormalizeSections(rawSections);

  if (strategicOptionsExhibit) {
    const insightIdx = sections.findIndex((s) => s.type === 'insight_cards');
    if (insightIdx !== -1) {
      sections.splice(insightIdx, 0, strategicOptionsExhibit);
    } else {
      sections.push(strategicOptionsExhibit);
    }
  }

  // Lock validated deterministic chart datasets into sections so LLM cannot alter chart math
  sections = lockValidatedChartsIntoSections(sections, validatedCharts);

  // Sanitize zero-valued animated counter placeholders in content_plan channel audits
  sections = sections.map((sec) => {
    if (sec?.type !== 'content_plan' || !Array.isArray(sec.channelAudit)) return sec;
    return {
      ...sec,
      channelAudit: sec.channelAudit.map((ca) => ({
        ...ca,
        whatWorks: sanitizeZeroCounterPlaceholders(ca.whatWorks).text,
        whatIsMissing: sanitizeZeroCounterPlaceholders(ca.whatIsMissing).text,
      })),
    };
  });

  // Filter out invalid citation IDs that don't exist in sources BEFORE verification
  const maxSourceId = sources.length;
  sections = sections.map((sec) => ({
    ...sec,
    citations: Array.isArray(sec.citations)
      ? sec.citations.filter((id) => Number.isInteger(id) && id >= 1 && id <= maxSourceId)
      : [],
  }));

  // Determine explicit RESEARCH_STATUS from retrieval + synthesis batch outcomes
  const researchWarnings = [];
  if (synthesisFailedBatches > 0) {
    researchWarnings.push(`${synthesisFailedBatches}/${synthesisTotalBatches} synthesis batch(es) failed during report generation.`);
  }
  if (strategicOptionsFailed) {
    researchWarnings.push('Strategic options & decision matrix batch failed to generate.');
  }
  const researchStatus =
    sections.length === 0
      ? 'FAILED'
      : synthesisFailedBatches > 0 || strategicOptionsFailed
        ? 'PARTIAL'
        : 'SUCCESS';

  // =========================================================================
  // STAGE 4: CLAIM EXTRACTION, SOURCE VERIFICATION & CONTRADICTION DETECTION
  // =========================================================================
  emit('audit', 90, 'Extracting material claims, verifying source passages & checking contradictions...');

  let verificationResult = {
    auditStatus: 'NOT_RUN',
    claims: [],
    contradictions: [],
    batchErrors: [],
    stats: {
      totalClaims: 0,
      extractedClaimsCount: 0,
      verifiedCount: 0,
      partiallySupportedCount: 0,
      estimatedCount: 0,
      disputedCount: 0,
      unsupportedCount: 0,
      unverifiedCount: 0,
      contradictionCount: 0,
      totalBatches: 0,
      succeededBatches: 0,
      failedBatches: 0,
      extractionMode: 'none',
      contradictionScanStatus: 'skipped',
    },
  };

  try {
    verificationResult = await verifyReportClaims({
      sections,
      sources,
      depth: normalizedDepth,
      calculationModels: calculated.calculationModels,
      onProgress: (msg) => emit('audit', 94, msg),
    });
  } catch (err) {
    const errKind = err?.kind || 'ERROR';
    const errMsg = `[${errKind}] ${err?.message || 'Unknown audit failure'}`;
    console.error(`[Agent Engine] Claim verification pass FAILED: ${errMsg}`);
    verificationResult.auditStatus = 'FAILED';
    verificationResult.batchErrors = [errMsg];
  }

  const { claims, contradictions, stats, batchErrors = [] } = verificationResult;
  const auditStatus = verificationResult.auditStatus || 'NOT_RUN';
  const primaryFilingCount = sources.filter((s) => s.tier === 'Primary Filing').length;

  // Never fake a passing verification ratio when audit failed or did not run
  let rawScore = 30;
  if (auditStatus === 'PASSED' || auditStatus === 'PARTIAL') {
    const verifiedWeight = stats.verifiedCount + stats.partiallySupportedCount * 0.55;
    const verifiableDenominator = Math.max(1, stats.totalClaims - stats.estimatedCount);
    const verificationRatio = stats.totalClaims > 0 ? verifiedWeight / verifiableDenominator : 0;
    rawScore =
      40 +
      verificationRatio * 38 +
      Math.min(sources.length, 12) * 1.2 +
      primaryFilingCount * 4 -
      stats.unsupportedCount * 2.5 -
      stats.unverifiedCount * 2.5 -
      stats.disputedCount * 3 -
      (auditStatus === 'PARTIAL' ? 12 : 0);
    rawScore = Math.min(auditStatus === 'PARTIAL' ? 79 : 98, Math.max(20, rawScore));
  } else {
    // Audit FAILED or NOT_RUN -> cap score honestly below passing threshold
    rawScore = Math.min(49, Math.max(15, 25 + Math.min(sources.length, 10) * 1.5 + primaryFilingCount * 4));
  }

  const methodologyNote =
    auditStatus === 'FAILED'
      ? `Audit FAILED (${batchErrors[0] || 'verification pipeline error'}). Claims could not be independently verified.`
      : auditStatus === 'NOT_RUN'
        ? 'Claim verification audit did not run (no extractable claims or sources).'
        : auditStatus === 'PARTIAL'
          ? `Audit PARTIAL: ${stats.extractedClaimsCount} extracted, ${stats.verifiedCount} verified, ${stats.partiallySupportedCount} partial, ${stats.estimatedCount} est., ${stats.unverifiedCount} unverified (${stats.failedBatches}/${stats.totalBatches} batch(es) failed, extraction=${stats.extractionMode}, contradictionScan=${stats.contradictionScanStatus}).`
          : `Audit COMPLETED (all batches ran): ${stats.extractedClaimsCount} extracted, ${stats.verifiedCount} verified, ${stats.partiallySupportedCount} partially supported, ${stats.estimatedCount} estimates, ${stats.disputedCount} disputed, ${stats.unsupportedCount} unsupported. See Publication Gate for quality decision.`;

  const credibility = CredibilitySchema.parse({
    score: Math.round(rawScore),
    sourceCount: sources.length,
    primaryFilingCount,
    verifiedFactCount: stats.verifiedCount + stats.partiallySupportedCount,
    estimateCount: stats.estimatedCount,
    methodologyNote,
    totalClaims: stats.totalClaims,
    extractedClaimsCount: stats.extractedClaimsCount ?? stats.totalClaims,
    verifiedCount: stats.verifiedCount,
    partiallySupportedCount: stats.partiallySupportedCount,
    estimatedCount: stats.estimatedCount,
    disputedCount: stats.disputedCount,
    unsupportedCount: stats.unsupportedCount,
    unverifiedCount: stats.unverifiedCount ?? 0,
    contradictionCount: stats.contradictionCount,
    totalBatches: stats.totalBatches ?? 0,
    succeededBatches: stats.succeededBatches ?? 0,
    failedBatches: stats.failedBatches ?? 0,
    extractionMode: stats.extractionMode ?? 'llm',
    contradictionScanStatus: stats.contradictionScanStatus ?? 'passed',
    auditStatus,
  });

  // Deterministic cross-exhibit consistency validation before Publication Gate
  const crossExhibitValidation = validateCrossExhibitConsistency({
    sections,
    marketSizingPlausibility,
    canonicalCompetitors,
  });
  for (const issue of crossExhibitValidation.issues || []) {
    researchWarnings.push(`[Cross-Exhibit ${issue.code}] ${issue.message}`);
  }

  // =========================================================================
  // STAGE 5: FINAL PUBLICATION GATE
  // =========================================================================
  const publicationGate = runPublicationGate({
    sections,
    sources,
    claims,
    contradictions,
    financialValidation,
    researchStatus,
    auditStatus,
    researchWarnings,
    auditErrors: batchErrors,
  });

  const reportId = generateReportId(company);
  const statusSummary = `research=${researchStatus}, audit=${auditStatus}, gate=${publicationGate.decision}`;
  emit(
    'complete',
    100,
    `Pipeline finished (${statusSummary}) — ${sections.length} exhibits, ${stats.verifiedCount}/${stats.extractedClaimsCount} verified claims, ${sources.length} sources.`
  );

  return {
    reportId,
    research_status: researchStatus,
    audit_status: auditStatus,
    persistence_status: 'PENDING',
    publicationGate,
    meta: {
      company,
      type,
      geography,
      depth: normalizedDepth,
      generatedAt: new Date().toISOString(),
      modelUsed,
      dataMode: secData ? 'SEC EDGAR + Live Web Grounded' : 'Live Web Grounded',
      research_status: researchStatus,
      audit_status: auditStatus,
      persistence_status: 'PENDING',
    },
    sections,
    sources,
    claims,
    contradictions,
    auditErrors: batchErrors,
    calculationModels: calculated.calculationModels,
    financialValidation,
    marketSizingPlausibility,
    canonicalCompetitors: canonicalCompetitors.map(({ brief, ...rest }) => rest),
    crossExhibitValidation,
    credibility,
  };
};

/**
 * Final Publication Gate (Priority 5):
 * Rechecks the assembled report after synthesis, chart locking, verification,
 * and contradiction detection. Blocks publication when unresolved critical issues exist.
 */
export function runPublicationGate({
  sections = [],
  sources = [],
  claims = [],
  contradictions = [],
  financialValidation = null,
  researchStatus = 'SUCCESS',
  auditStatus = 'NOT_RUN',
  researchWarnings = [],
  auditErrors = [],
} = {}) {
  const blockingIssues = [];
  const warnings = [...researchWarnings];

  // 1. Structural completeness
  if (!Array.isArray(sections) || sections.length === 0) {
    blockingIssues.push('Report contains 0 synthesized sections.');
  }
  if (!Array.isArray(sources) || sources.length === 0) {
    blockingIssues.push('Report contains 0 verified external sources.');
  }

  // 2. Citation integrity check on final assembled sections
  const maxSourceId = sources.length;
  let invalidCitationCount = 0;
  for (const sec of sections) {
    for (const id of sec?.citations || []) {
      if (!Number.isInteger(id) || id < 1 || id > maxSourceId) {
        invalidCitationCount += 1;
      }
    }
  }
  if (invalidCitationCount > 0) {
    blockingIssues.push(`Found ${invalidCitationCount} dangling citation ID(s) outside registry 1..${maxSourceId}.`);
  }

  // 3. Financial validation check
  if (financialValidation?.status === 'failed' && (financialValidation.failedCount || 0) > 0) {
    blockingIssues.push(
      `Financial validation failed (${financialValidation.failedCount} failed check(s)).`
    );
  } else if (financialValidation?.status === 'passed_with_warnings') {
    warnings.push(
      `Financial validation passed with ${financialValidation.warningCount || 0} warning(s).`
    );
  }

  // 4. Audit status check (fail safely!)
  if (auditStatus === 'FAILED') {
    blockingIssues.push(`Claim-verification audit FAILED${auditErrors[0] ? `: ${auditErrors[0]}` : '.'}`);
  } else if (auditStatus === 'NOT_RUN') {
    warnings.push('Claim-verification audit did not run.');
  } else if (auditStatus === 'PARTIAL') {
    warnings.push(
      `Claim-verification audit is PARTIAL${auditErrors[0] ? ` (${auditErrors[0]})` : ''}; some claims remain unverified.`
    );
  }

  // 5. High-severity unresolved contradictions
  const highSeverityConflicts = (contradictions || []).filter((c) => c.severity === 'high');
  if (highSeverityConflicts.length > 0) {
    blockingIssues.push(
      `Detected ${highSeverityConflicts.length} unresolved high-severity source contradiction(s).`
    );
  } else if ((contradictions || []).length > 0) {
    warnings.push(`Detected ${contradictions.length} source contradiction(s) requiring analyst review.`);
  }

  // 6. Research status
  if (researchStatus === 'FAILED') {
    blockingIssues.push('Research synthesis status is FAILED.');
  } else if (researchStatus === 'PARTIAL') {
    warnings.push('One or more research/synthesis tracks did not complete.');
  }

  // 7. Unsupported claim ratio warning (for audited reports)
  const verifiableClaims = (claims || []).filter((c) => c.confidence !== 'estimated');
  if (verifiableClaims.length >= 4 && auditStatus !== 'FAILED') {
    const unsupportedRatio =
      verifiableClaims.filter((c) => c.confidence === 'unsupported').length / verifiableClaims.length;
    if (unsupportedRatio > 0.5) {
      warnings.push(
        `${Math.round(unsupportedRatio * 100)}% of non-estimate claims could not be verified against retrieved passages.`
      );
    }
  }

  const decision =
    blockingIssues.length > 0
      ? 'BLOCK'
      : warnings.length > 0
        ? 'PUBLISH_WITH_WARNINGS'
        : 'PUBLISH';

  return PublicationGateSchema.parse({
    decision,
    passed: decision !== 'BLOCK',
    blockingIssues,
    warnings,
    checkedAt: new Date().toISOString(),
  });
}

/**
 * Answers interactive analyst follow-up questions grounded strictly in the report & sources.
 */
export const answerFollowUpQuestion = async ({ report, company, type, geography, question, history = [] }) => {
  const systemInstruction = `You are a McKinsey & Sequoia Principal answering follow-up questions on a strategic dossier for "${company}" (${type} | ${geography}).
Ground your answer in the provided dossier sections and numbered sources. Cite sources inline as [1], [2]. Be concise, quantitative, and candid about any data gaps.`;

  const sourcesText = (report?.sources || [])
    .map((s) => `[${s.id}] ${s.title} (${s.url || s.publisher})`)
    .join('\n');

  const compactSections = (report?.sections || []).map((s) => ({
    title: s.title,
    type: s.type,
    summary: s.answer || s.body || s.insight || s.catalyst || '',
    data: s.quickStats || s.scenarios || s.chartData || s.rows || s.cards || undefined,
  }));

  const recentHistory = (history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'ANALYST' : 'CONSULTANT'}: ${m.content}`)
    .join('\n');

  const prompt = `DOSSIER EXHIBITS:
${JSON.stringify(compactSections)}

VERIFIED SOURCES:
${sourcesText}

${recentHistory ? `CONVERSATION HISTORY:\n${recentHistory}\n` : ''}
ANALYST QUESTION: ${question}

Provide a sharp, executive answer with inline [n] citations where applicable.`;

  const { data: answer, modelUsed } = await callUnifiedLLM(prompt, systemInstruction, {
    isJson: false,
    temperature: 0.25,
    maxTokens: 1600,
  });

  return { answer, modelUsed };
};
