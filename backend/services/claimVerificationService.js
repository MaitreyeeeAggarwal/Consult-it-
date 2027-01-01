import { callUnifiedLLM } from './llmRouter.js';
import { ClaimSchema, ContradictionSchema } from './reportSchemas.js';

/**
 * Normalizes whitespace and punctuation for passage overlap verification.
 */
function normalizeForMatch(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^a-z0-9.%$+-]+/g, ' ')
    .trim();
}

function tokenizeSignificant(text = '') {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'than',
    'are', 'was', 'were', 'has', 'have', 'had', 'will', 'can', 'not', 'its',
    'per', 'via', 'all', 'also', 'more', 'most', 'such', 'other', 'their',
  ]);
  return normalizeForMatch(text)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !stop.has(t));
}

function extractNumbers(text = '') {
  const matches = String(text).match(/-?\d+(?:\.\d+)?/g) || [];
  return matches.map((m) => Number.parseFloat(m)).filter((n) => Number.isFinite(n));
}

function getSourceCorpusText(source) {
  if (!source) return '';
  const parts = [
    source.title || '',
    source.snippet || '',
    ...(Array.isArray(source.evidencePassages) ? source.evidencePassages : []),
  ];
  return parts.filter(Boolean).join('\n');
}

function hasTextOverlapWithSource(passage, source) {
  if (!passage || !source) return false;
  const corpusNorm = normalizeForMatch(getSourceCorpusText(source));
  const passageNorm = normalizeForMatch(passage);
  if (!passageNorm || passageNorm.length < 8) return false;

  if (corpusNorm.includes(passageNorm.slice(0, Math.min(48, passageNorm.length)))) {
    return true;
  }

  const passageTokens = tokenizeSignificant(passage);
  if (passageTokens.length === 0) return false;
  const corpusTokenSet = new Set(tokenizeSignificant(corpusNorm));
  let matched = 0;
  for (const tok of passageTokens) {
    if (corpusTokenSet.has(tok)) matched++;
  }
  return matched / passageTokens.length >= 0.45;
}

function findMatchingPassageInSource(claimText, source) {
  if (!source) return '';
  const passages = Array.isArray(source.evidencePassages) && source.evidencePassages.length > 0
    ? source.evidencePassages
    : source.snippet
    ? [source.snippet]
    : [];
  if (passages.length === 0) return '';

  const claimTokens = new Set(tokenizeSignificant(claimText));
  const claimNums = extractNumbers(claimText);

  let best = '';
  let bestScore = 0;
  for (const p of passages) {
    const pTokens = tokenizeSignificant(p);
    let score = 0;
    for (const t of pTokens) {
      if (claimTokens.has(t)) score += 1;
    }
    const pNums = extractNumbers(p);
    for (const n of claimNums) {
      if (pNums.some((pn) => Math.abs(pn - n) <= Math.max(0.15, Math.abs(n) * 0.02))) {
        score += 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return bestScore >= 2 ? best : '';
}

function looksLikeEstimateOrAssumption(text = '') {
  return /\(est\.?\)|\bestimated?\b|\bprojected?\b|\bforecast|\bassum|\bmodeled\b|\bscenario\b|\bbull case\b|\bbase case\b|\bbear case\b|\btarget share\b/i.test(
    text
  );
}

/**
 * Deterministic fallback claim extractor in case LLM extraction fails or misses a section.
 */
function extractFallbackClaimsFromSections(sections = []) {
  const claims = [];
  sections.forEach((sec, sectionIndex) => {
    if (!sec || typeof sec !== 'object') return;
    const citedIds = Array.isArray(sec.citations) ? sec.citations : [];

    if (sec.type === 'executive_summary') {
      if (sec.answer) {
        claims.push({
          sectionIndex,
          claimText: sec.answer,
          claimType: looksLikeEstimateOrAssumption(sec.answer) ? 'estimate' : 'factual',
          citedIds,
        });
      }
      for (const qs of sec.quickStats || []) {
        claims.push({
          sectionIndex,
          claimText: `${qs.label}: ${qs.value}`,
          claimType: looksLikeEstimateOrAssumption(qs.value) ? 'estimate' : 'numerical',
          citedIds,
        });
      }
    } else if (sec.type === 'market_sizing') {
      for (const [label, tier] of [['TAM', sec.tam], ['SAM', sec.sam], ['SOM', sec.som]]) {
        if (tier?.value) {
          claims.push({
            sectionIndex,
            claimText: `${label}: ${tier.value}${tier.description ? ` — ${tier.description}` : ''}`,
            claimType: looksLikeEstimateOrAssumption(`${tier.value} ${tier.description || ''}`) ? 'estimate' : 'numerical',
            citedIds,
          });
        }
      }
      if (sec.cagr) {
        claims.push({
          sectionIndex,
          claimText: `Projected Market CAGR: ${sec.cagr}`,
          claimType: looksLikeEstimateOrAssumption(sec.cagr) ? 'estimate' : 'numerical',
          citedIds,
        });
      }
    } else if (sec.type === 'bar_chart' && Array.isArray(sec.chartData) && sec.chartData.length > 0) {
      const latest = sec.chartData[sec.chartData.length - 1];
      claims.push({
        sectionIndex,
        claimText: `${sec.title} (${latest.label}: ${latest.value}${sec.unit ? ` ${sec.unit}` : ''})`,
        claimType: 'numerical',
        citedIds,
      });
    } else if (sec.insight) {
      claims.push({
        sectionIndex,
        claimText: sec.insight,
        claimType: looksLikeEstimateOrAssumption(sec.insight) ? 'estimate' : 'factual',
        citedIds,
      });
    } else if (sec.body) {
      const firstSentence = String(sec.body).split(/(?<=[.!?])\s+/)[0];
      if (firstSentence && firstSentence.length > 20) {
        claims.push({
          sectionIndex,
          claimText: firstSentence,
          claimType: looksLikeEstimateOrAssumption(firstSentence) ? 'estimate' : 'factual',
          citedIds,
        });
      }
    }
  });
  return claims;
}

/**
 * Summarizes each section concisely so the Claim Extractor sees all material statements & numbers.
 */
function serializeSectionForExtraction(sec, idx) {
  const compact = { sectionIndex: idx, type: sec.type, title: sec.title, citations: sec.citations || [] };
  if (sec.situation) compact.situation = sec.situation;
  if (sec.complication) compact.complication = sec.complication;
  if (sec.answer) compact.answer = sec.answer;
  if (sec.body) compact.body = String(sec.body).slice(0, 700);
  if (sec.quickStats?.length) compact.quickStats = sec.quickStats;
  if (sec.catalyst) compact.catalyst = sec.catalyst;
  if (sec.drivers?.length) compact.drivers = sec.drivers;
  if (sec.tam || sec.sam || sec.som) {
    compact.tam = sec.tam;
    compact.sam = sec.sam;
    compact.som = sec.som;
    compact.cagr = sec.cagr;
    compact.assumptions = sec.assumptions;
  }
  if (sec.chartData?.length) compact.chartData = sec.chartData.slice(0, 8);
  if (sec.steps?.length) compact.steps = sec.steps;
  if (sec.segments?.length) compact.segments = sec.segments;
  if (sec.rows?.length) compact.rows = sec.rows.slice(0, 6);
  if (sec.scenarios?.length) compact.scenarios = sec.scenarios;
  if (sec.opportunities?.length) compact.opportunities = sec.opportunities;
  if (sec.risks?.length) compact.risks = sec.risks;
  if (sec.personas?.length) compact.personas = sec.personas;
  if (sec.competitors?.length) {
    compact.competitors = sec.competitors.map((c) => ({
      name: c.name,
      pricing: c.pricing,
      servicesOffered: c.servicesOffered,
      marketPositioning: c.marketPositioning,
      customerFeedback: c.customerFeedback,
    }));
  }
  if (sec.geographicExpansion?.length) compact.geographicExpansion = sec.geographicExpansion;
  if (sec.opportunitiesIdentified?.length) compact.opportunitiesIdentified = sec.opportunitiesIdentified;
  if (sec.decisions?.length) {
    compact.decisions = sec.decisions.map((d) => ({
      decisionTitle: d.decisionTitle,
      opportunitySummary: d.opportunitySummary,
      recommendedOptionName: d.recommendedOptionName,
      recommendationRationale: d.recommendationRationale,
      supportingAssumptions: d.supportingAssumptions,
      expectedOutcomesAndKpis: d.expectedOutcomesAndKpis,
    }));
  }
  if (sec.cards?.length) compact.cards = sec.cards;
  if (sec.bulletPoints?.length) compact.bulletPoints = sec.bulletPoints;
  if (sec.insight) compact.insight = sec.insight;
  return compact;
}

/**
 * Stage 4A: Extracts all material factual, numerical, estimate, and assumption claims from sections.
 */
async function extractMaterialClaims(sections, depth) {
  const maxClaimsTarget = depth === 'quick' ? 16 : 30;
  const serialized = sections.map(serializeSectionForExtraction);

  const system = `You are a Principal Audit Analyst at a consulting firm.
Extract all MATERIAL factual, numerical, estimate, and assumption claims from the draft report sections.
Focus on:
- Financial figures, margins, growth rates, revenues, valuations, pricing
- Market sizing (TAM, SAM, SOM, CAGR) and explicit sizing assumptions
- Competitor metrics, capabilities, shares, and customer feedback assertions
- Regulatory, product, GTM, and strategic inflection facts
- Modeled projections, scenarios, and items tagged "(Est.)"

Rules:
- Keep each "claimText" concise, self-contained, and faithful to the original wording in the section (include inline [n] if present, or keep the exact numbers/units).
- Extract up to ${maxClaimsTarget} material claims total, covering EVERY section that contains factual/numerical claims.
- Set "claimType" to one of: "numerical", "factual", "estimate", "assumption".
- List any integer citation IDs referenced by that specific claim or its section in "citedIds".

Return ONLY valid JSON:
{
  "claims": [
    {
      "sectionIndex": 0,
      "claimText": "string",
      "claimType": "numerical" | "factual" | "estimate" | "assumption",
      "citedIds": [1]
    }
  ]
}`;

  const prompt = `REPORT SECTIONS:\n${JSON.stringify(serialized)}`;

  try {
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.1,
      maxTokens: 4500,
    });
    const rawClaims = Array.isArray(data?.claims) ? data.claims : Array.isArray(data) ? data : [];
    const valid = rawClaims.filter(
      (c) =>
        c &&
        typeof c.claimText === 'string' &&
        c.claimText.trim().length > 8 &&
        Number.isInteger(c.sectionIndex) &&
        c.sectionIndex >= 0 &&
        c.sectionIndex < sections.length
    );

    if (valid.length > 0) {
      return { claims: valid.slice(0, maxClaimsTarget), extractionMode: 'llm', extractionError: null };
    }
    return {
      claims: extractFallbackClaimsFromSections(sections),
      extractionMode: 'fallback',
      extractionError: 'LLM returned 0 valid extracted claims; used deterministic fallback extractor.',
    };
  } catch (err) {
    console.warn(`[ClaimVerification] LLM claim extraction fallback [${err.kind || 'ERR'}]: ${err.message}`);
    return {
      claims: extractFallbackClaimsFromSections(sections),
      extractionMode: 'fallback',
      extractionError: `[${err.kind || 'ERROR'}] ${err.message}`,
    };
  }
}

/**
 * Formats retrieved sources and their raw passages for strict entailment verification.
 */
function buildSourceEvidenceCatalog(sources) {
  return sources
    .map((s) => {
      const passages = Array.isArray(s.evidencePassages) && s.evidencePassages.length > 0
        ? s.evidencePassages
        : s.snippet
        ? [s.snippet]
        : [];
      const passageBlock =
        passages.length > 0
          ? passages.map((p, idx) => `  Passage ${idx + 1}: "${String(p).replace(/\s+/g, ' ').trim()}"`).join('\n')
          : '  Passage 1: [No full text passage retrieved; only headline/URL available]';

      return [
        `SOURCE [${s.id}]`,
        `  Title: ${s.title}`,
        `  Publisher: ${s.publisher} | Tier: ${s.tier}`,
        `  Publication Date: ${s.publicationDate || s.date || 'Not disclosed'} | Data Date: ${s.dataDate || 'Not specified'}`,
        `  URL: ${s.url || 'N/A'}`,
        passageBlock,
      ].join('\n');
    })
    .join('\n\n');
}

/**
 * Stage 4B: Verifies a batch of claims strictly against retrieved source passages.
 */
async function verifyClaimsBatch(claimsBatch, startIndex, sourcesCatalogText, sections) {
  const indexedClaims = claimsBatch.map((c, idx) => ({
    tempId: startIndex + idx,
    sectionIndex: c.sectionIndex,
    sectionTitle: sections[c.sectionIndex]?.title || `Exhibit ${c.sectionIndex + 1}`,
    claimText: c.claimText,
    claimType: c.claimType,
    citedIds: Array.isArray(c.citedIds) ? c.citedIds : [],
  }));

  const system = `You are a Principal Fact-Checker auditing claims against retrieved primary & web sources.

CRITICAL AUDIT RULE:
A source being credible (e.g., SEC EDGAR, Gartner, Reuters) does NOT automatically mean a claim is supported by it!
You MUST verify whether the source's RETRIEVED PASSAGES actually state or entail the claim (exact numbers, entity, timeframe, and direction).

CLASSIFICATION RUBRIC:
- confidence "verified" / verificationStatus "supported":
  A retrieved source passage/table directly and unambiguously supports the claim. You MUST quote the exact verbatim supporting text/table row from RETRIEVED PASSAGES in "exactEvidence".
- confidence "partially_supported" / verificationStatus "partially_supported":
  The retrieved source supports the general direction or part of the claim, but a specific figure, scope, or timeframe is missing or extrapolated from the snippet.
- confidence "estimated" / verificationStatus "estimate_or_assumption":
  The claim is explicitly a modeled estimate ("(Est.)"), forecast, TAM/SAM/SOM assumption, or scenario projection not directly stated as an observed fact in a source.
- confidence "disputed" / verificationStatus "contradicted":
  Retrieved sources contradict each other OR a retrieved source contradicts the claim.
- confidence "unsupported" / verificationStatus "unverified":
  No retrieved passage in the cited source (or any other source) substantiates the claim, OR only a headline without supporting data was retrieved for a specific numerical/factual assertion.

STRICT RULES:
- Never fabricate a quote or URL. Copy "exactEvidence" verbatim from the source's Passages (or "" if unsupported/estimate with no source passage).
- "sourceId" must be an integer ID from SOURCE [id], or null if no source supports it.
- "evidenceType" must be "table" | "data_point" | "passage" | "none".
- "explanation" must state specifically WHY the source supports, partially supports, estimates, disputes, or fails to support the claim.

Return ONLY valid JSON:
{
  "verifications": [
    {
      "tempId": 0,
      "sourceId": 1,
      "supportingSourceIds": [1],
      "evidenceType": "table" | "data_point" | "passage" | "none",
      "exactEvidence": "verbatim quote or table row from source passage",
      "dataDate": "FY2025",
      "verificationStatus": "supported" | "partially_supported" | "contradicted" | "estimate_or_assumption" | "unverified",
      "confidence": "verified" | "partially_supported" | "estimated" | "disputed" | "unsupported",
      "explanation": "Concise 1-2 sentence audit explanation"
    }
  ]
}`;

  const prompt = `RETRIEVED SOURCES & PASSAGES:\n${sourcesCatalogText}\n\nCLAIMS TO VERIFY:\n${JSON.stringify(indexedClaims)}`;

  const { data } = await callUnifiedLLM(prompt, system, {
    isJson: true,
    temperature: 0.1,
    maxTokens: 4500,
  });

  return Array.isArray(data?.verifications) ? data.verifications : [];
}

/**
 * Stage 4C: Detects contradictions across retrieved sources & verified claims.
 */
async function detectSourceContradictions(sourcesCatalogText, verifiedClaims) {
  if (!sourcesCatalogText || verifiedClaims.length === 0) {
    return { contradictions: [], status: 'skipped', error: null };
  }

  const compactClaims = verifiedClaims.map((c) => ({
    id: c.id,
    claimText: c.claimText,
    sourceId: c.sourceId,
    confidence: c.confidence,
  }));

  const system = `You are a Forensic Fact-Checker checking for contradictions across retrieved research sources.
Identify ONLY genuine contradictions where two credible sources (or a source and a claim) provide conflicting numbers, dates, market shares, pricing, or factual assertions on the same topic.
Do NOT invent conflicts if sources agree or cover completely unrelated metrics. If there are no contradictions, return { "contradictions": [] }.

Return ONLY valid JSON:
{
  "contradictions": [
    {
      "topic": "Short topic label",
      "claimIds": ["claim-1"],
      "sourceA": { "sourceId": 1, "claimOrValue": "Value/claim A", "passage": "Exact passage from Source A" },
      "sourceB": { "sourceId": 2, "claimOrValue": "Value/claim B", "passage": "Exact passage from Source B" },
      "severity": "high" | "medium" | "low",
      "resolutionNote": "Explanation of conflict (e.g., differing fiscal periods, methodology, or genuine disagreement)"
    }
  ]
}`;

  const prompt = `RETRIEVED SOURCES:\n${sourcesCatalogText}\n\nEXTRACTED CLAIMS:\n${JSON.stringify(compactClaims)}`;

  try {
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.1,
      maxTokens: 2000,
      fast: true,
    });
    return {
      contradictions: Array.isArray(data?.contradictions) ? data.contradictions : [],
      status: 'passed',
      error: null,
    };
  } catch (err) {
    console.warn(`[ClaimVerification] Contradiction pass failed [${err.kind || 'ERR'}]: ${err.message}`);
    return {
      contradictions: [],
      status: 'failed',
      error: `[${err.kind || 'ERROR'}] ${err.message}`,
    };
  }
}

function matchCalculationModel(claimText, calculationModels = []) {
  if (!claimText || !Array.isArray(calculationModels) || calculationModels.length === 0) return null;
  const claimNorm = normalizeForMatch(claimText);
  const claimNums = extractNumbers(claimText);

  for (const model of calculationModels) {
    const resNum = Number.parseFloat(String(model.result));
    const metricTokens = tokenizeSignificant(model.label || model.metric.replace(/_/g, ' '));
    const tokenHits = metricTokens.filter((t) => claimNorm.includes(t)).length;
    const numHit = Number.isFinite(resNum) && claimNums.some((cn) => Math.abs(cn - resNum) <= 0.25);

    if (numHit && (tokenHits >= 1 || metricTokens.length === 0)) {
      return model;
    }
  }
  return null;
}

/**
 * Deterministic post-LLM audit guardrails:
 *  - Ensures no fabricated source IDs
 *  - Enforces that "verified" / "partially_supported" claims actually have traceable passage evidence
 *  - Links claims to deterministic calculationModels when applicable
 *  - Flags estimates/assumptions cleanly
 *  - Links detected contradictions back to claims
 */
export function enforceVerificationGuardrails(
  rawClaims,
  verificationsByTempId,
  rawContradictions,
  sources,
  sections,
  calculationModels = []
) {
  const sourcesById = new Map(sources.map((s) => [s.id, s]));

  const claims = rawClaims.map((raw, idx) => {
    const v = verificationsByTempId.get(idx) || {};
    const claimId = `claim-${idx + 1}`;
    const sectionTitle = sections[raw.sectionIndex]?.title || `Exhibit ${raw.sectionIndex + 1}`;

    let sourceId =
      Number.isInteger(v.sourceId) && sourcesById.has(v.sourceId) ? v.sourceId : null;

    const supportingSourceIds = Array.from(
      new Set(
        [
          ...(Array.isArray(v.supportingSourceIds) ? v.supportingSourceIds : []),
          ...(sourceId ? [sourceId] : []),
        ].filter((id) => Number.isInteger(id) && sourcesById.has(id))
      )
    );

    if (!sourceId && supportingSourceIds.length > 0) {
      sourceId = supportingSourceIds[0];
    }

    const mappedSource = sourceId ? sourcesById.get(sourceId) : null;
    let exactEvidence = String(v.exactEvidence || '').trim();
    let evidenceType = v.evidenceType || (exactEvidence ? 'passage' : 'none');
    let confidence = v.confidence || 'unsupported';
    let verificationStatus = v.verificationStatus || 'unverified';
    let explanation = String(v.explanation || '').trim();

    const isEstimateText =
      raw.claimType === 'estimate' ||
      raw.claimType === 'assumption' ||
      looksLikeEstimateOrAssumption(raw.claimText);

    // Guardrail 1: If mapped source exists, verify exactEvidence really came from that source's retrieved corpus
    if (mappedSource && exactEvidence) {
      const overlaps = hasTextOverlapWithSource(exactEvidence, mappedSource);
      if (!overlaps) {
        const salvaged = findMatchingPassageInSource(raw.claimText, mappedSource);
        if (salvaged) {
          exactEvidence = salvaged;
        } else {
          exactEvidence = '';
        }
      }
    } else if (mappedSource && !exactEvidence && (confidence === 'verified' || confidence === 'partially_supported')) {
      exactEvidence = findMatchingPassageInSource(raw.claimText, mappedSource);
    }

    const matchedModel = matchCalculationModel(raw.claimText, calculationModels);

    // Guardrail 2: A credible source does NOT make a claim supported if there is no traceable passage
    // Exception: if the figure is directly produced by a validated deterministic Calculation Model whose sourceIds exist in sources!
    if ((confidence === 'verified' || confidence === 'partially_supported') && (!mappedSource || !exactEvidence)) {
      if (matchedModel && matchedModel.validated && matchedModel.sourceIds?.length > 0) {
        const modelSourceId = matchedModel.sourceIds.find((id) => sourcesById.has(id)) || mappedSource?.id || null;
        const modelSrc = modelSourceId ? sourcesById.get(modelSourceId) : null;
        if (modelSrc) {
          sourceId = modelSrc.id;
          if (!supportingSourceIds.includes(modelSrc.id)) supportingSourceIds.push(modelSrc.id);
          exactEvidence = `Calculated via ${matchedModel.id} (${matchedModel.formula} = ${matchedModel.result}) from ${modelSrc.publisher}.`;
          evidenceType = 'data_point';
          confidence = 'verified';
          verificationStatus = 'supported';
          explanation = `Verified via deterministic calculation model "${matchedModel.label || matchedModel.metric}" anchored to Source [${modelSrc.id}].`;
        }
      }
    }

    if ((confidence === 'verified' || confidence === 'partially_supported') && (!mappedSource || !exactEvidence) && !matchedModel) {
      if (isEstimateText) {
        confidence = 'estimated';
        verificationStatus = 'estimate_or_assumption';
        evidenceType = 'none';
        explanation =
          explanation ||
          'Identified as a modeled estimate or strategic assumption; no direct verbatim figure found in retrieved source passages.';
      } else {
        confidence = 'unsupported';
        verificationStatus = 'unverified';
        evidenceType = 'none';
        explanation = mappedSource
          ? `Source [${mappedSource.id}] (${mappedSource.publisher}) was referenced, but its retrieved passage does not contain direct evidence verifying this specific claim.`
          : 'No retrieved source passage substantiates this claim.';
      }
    }

    // Guardrail 3: Numerical sanity check for claims marked "verified"
    if (confidence === 'verified' && mappedSource && exactEvidence) {
      const claimNums = extractNumbers(raw.claimText);
      const sourceNums = extractNumbers(getSourceCorpusText(mappedSource));
      if (claimNums.length > 0 && sourceNums.length > 0) {
        const anyNumMatched = claimNums.some((cn) =>
          sourceNums.some(
            (sn) =>
              Math.abs(sn - cn) <= Math.max(0.2, Math.abs(cn) * 0.03) ||
              Math.abs(sn / 1e9 - cn) <= 0.2 ||
              Math.abs(sn / 1e6 - cn) <= 0.5
          )
        );
        if (!anyNumMatched && isEstimateText) {
          confidence = 'estimated';
          verificationStatus = 'estimate_or_assumption';
        } else if (!anyNumMatched) {
          confidence = 'partially_supported';
          verificationStatus = 'partially_supported';
          explanation = `${explanation ? `${explanation} ` : ''}Note: Source passage supports qualitative context, but the exact numeric figure in the claim could not be matched verbatim in the retrieved excerpt.`.trim();
        }
      }
    }

    // Guardrail 4: Normalize estimates if marked unsupported or missing source
    if (confidence === 'unsupported' && isEstimateText) {
      confidence = 'estimated';
      verificationStatus = 'estimate_or_assumption';
      if (!explanation) {
        explanation = 'Explicitly classified as a modeled estimate or assumption rather than a directly observed source fact.';
      }
    }

    if (!explanation) {
      explanation =
        confidence === 'verified'
          ? `Directly supported by retrieved passage from ${mappedSource?.publisher || 'mapped source'}.`
          : confidence === 'partially_supported'
          ? `Partially supported by ${mappedSource?.publisher || 'mapped source'}; additional context or period specifics are inferred.`
          : confidence === 'estimated'
          ? 'Modeled estimate or strategic assumption.'
          : 'No supporting passage found in retrieved sources.';
    }

    const parsed = ClaimSchema.safeParse({
      id: claimId,
      sectionIndex: raw.sectionIndex,
      sectionTitle,
      claimText: raw.claimText.trim(),
      claimType: isEstimateText && raw.claimType === 'factual' ? 'estimate' : raw.claimType,
      sourceId,
      supportingSourceIds,
      evidenceType: exactEvidence ? evidenceType : 'none',
      exactEvidence: exactEvidence || (confidence === 'estimated' ? 'Modeled estimate / assumption (no direct primary quote).' : 'No supporting passage found in retrieved sources.'),
      dataDate: String(v.dataDate || mappedSource?.dataDate || '').trim(),
      verificationStatus,
      confidence,
      explanation,
      calculationModelId: matchedModel?.id || '',
    });

    return parsed.success ? parsed.data : null;
  }).filter(Boolean);

  // Validate contradictions and link to affected claims
  const claimsById = new Map(claims.map((c) => [c.id, c]));
  const contradictions = [];

  for (let i = 0; i < rawContradictions.length; i++) {
    const rc = rawContradictions[i];
    const idA = rc?.sourceA?.sourceId;
    const idB = rc?.sourceB?.sourceId;
    if (!Number.isInteger(idA) || !Number.isInteger(idB) || idA === idB) continue;
    if (!sourcesById.has(idA) || !sourcesById.has(idB)) continue;

    const validClaimIds = (Array.isArray(rc.claimIds) ? rc.claimIds : []).filter((cid) =>
      claimsById.has(cid)
    );
    const parsedConflict = ContradictionSchema.safeParse({
      id: `conflict-${contradictions.length + 1}`,
      topic: rc.topic || 'Conflicting Source Evidence',
      claimIds: validClaimIds,
      sourceA: {
        sourceId: idA,
        claimOrValue: rc.sourceA?.claimOrValue || '',
        passage: rc.sourceA?.passage || sourcesById.get(idA)?.snippet || '',
      },
      sourceB: {
        sourceId: idB,
        claimOrValue: rc.sourceB?.claimOrValue || '',
        passage: rc.sourceB?.passage || sourcesById.get(idB)?.snippet || '',
      },
      severity: rc.severity || 'medium',
      resolutionNote: rc.resolutionNote || 'Two retrieved sources report conflicting figures or assertions.',
    });

    if (parsedConflict.success) {
      contradictions.push(parsedConflict.data);
      for (const cid of parsedConflict.data.claimIds) {
        const claim = claimsById.get(cid);
        if (claim) {
          claim.confidence = 'disputed';
          claim.verificationStatus = 'contradicted';
          const otherId = claim.sourceId === idA ? idB : idA;
          const otherPassage = claim.sourceId === idA ? parsedConflict.data.sourceB.passage : parsedConflict.data.sourceA.passage;
          claim.contradiction = {
            detected: true,
            conflictingSourceId: otherId,
            conflictingPassage: otherPassage,
            summary: parsedConflict.data.resolutionNote,
          };
          claim.explanation = `${claim.explanation} Disputed: ${parsedConflict.data.resolutionNote}`;
        }
      }
    }
  }

  return { claims, contradictions };
}

const ARBITRARY_SCORE_REGEX = /\b(?:score\s*(?:of\s*)?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|\d{1,3}\s*\/\s*100|\d(?:\.\d+)?\s*\/\s*5\s*(?:rating|score)?)\b/i;

export function containsArbitraryCompetitiveScore(text = '') {
  return ARBITRARY_SCORE_REGEX.test(String(text || ''));
}

/**
 * Classifies a claim into one of four distinct epistemic categories:
 *   - FACTUAL: externally verifiable factual or numerical assertion
 *   - COMPANY_REPORTED: self-reported claim substantiated only by the company's own site/materials
 *   - ANALYTICAL_JUDGMENT: subjective rating, score, or strategic judgment (requires rubric/methodology)
 *   - ESTIMATE: projection, guesstimate, or modeled assumption
 */
export function classifyClaimCategory(claimText = '', claimType = 'factual', source = null) {
  if (claimType === 'estimate' || claimType === 'assumption' || looksLikeEstimateOrAssumption(claimText)) {
    return 'ESTIMATE';
  }
  if (containsArbitraryCompetitiveScore(claimText) || /\b(harvey ball|moat depth|pricing transparency|positioning score|best-in-class)\b/i.test(String(claimText || ''))) {
    return 'ANALYTICAL_JUDGMENT';
  }
  if (source?.tier === 'Company Website') {
    return 'COMPANY_REPORTED';
  }
  return 'FACTUAL';
}

/**
 * Guards against a company's own marketing website independently verifying
 * an arbitrary numerical competitive rating or score.
 * Never mutates sections[]; returns a new claim annotation object.
 */
export function applySelfReportedRatingGuard(claim, source) {
  if (!claim || typeof claim !== 'object') return claim;
  const claimCategory = classifyClaimCategory(claim.claimText, claim.claimType, source);
  const next = { ...claim, claimCategory };

  if (
    source?.tier === 'Company Website' &&
    containsArbitraryCompetitiveScore(claim.claimText) &&
    claim.confidence === 'verified'
  ) {
    next.confidence = 'unsupported';
    next.verificationStatus = 'unverified';
    next.explanation = `${claim.explanation ? `${claim.explanation} ` : ''}Downgraded: a company's own marketing website cannot independently verify an arbitrary numerical competitive rating without a sourced scoring rubric.`;
    return next;
  }

  if (source?.tier === 'Company Website' && claimCategory === 'COMPANY_REPORTED' && claim.confidence === 'verified') {
    next.explanation = `${claim.explanation ? `${claim.explanation} ` : ''}Company-reported fact (substantiates what the company claims about itself, not independent third-party verification).`;
  }

  return next;
}

/**
 * Groups contradictions by root cause while preserving EVERY affected claim's disputed status.
 * Prevents the exact same underlying contradiction repeated across multiple exhibits
 * from multiplying penalties, while keeping genuinely distinct contradictions separate.
 */
export function groupContradictionsByRootCause(contradictions = [], claims = []) {
  const claimToExhibit = new Map();
  for (const cl of claims || []) {
    if (cl?.id) claimToExhibit.set(cl.id, cl.sectionIndex ?? 0);
  }

  const normalizeTopic = (t = '') =>
    String(t || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .filter((w) => w.length >= 3)
      .slice(0, 5)
      .join('_');

  const rootCauseSeen = new Map();
  return (contradictions || []).map((cf, idx) => {
    const cid = cf.id || `conflict-${idx + 1}`;
    const topicKey = normalizeTopic(cf.topic) || cid;
    if (!rootCauseSeen.has(topicKey)) {
      rootCauseSeen.set(topicKey, `rc_${topicKey}`);
    }
    const affectedClaimIds = Array.from(new Set(cf.claimIds || []));
    const affectedExhibitIds = Array.from(
      new Set(affectedClaimIds.map((id) => claimToExhibit.get(id)).filter((v) => v !== undefined))
    );
    return {
      contradiction_id: cid,
      root_cause_id: rootCauseSeen.get(topicKey),
      topic: cf.topic || '',
      severity: cf.severity || 'medium',
      affected_claim_ids: affectedClaimIds,
      affected_exhibit_ids: affectedExhibitIds,
      resolutionNote: cf.resolutionNote || '',
    };
  });
}

/**
 * Computes fail-safe AUDIT_STATUS strictly from batch & stage outcomes.
 * Never returns PASSED when any verification batch failed, extraction degraded,
 * or the contradiction scan failed.
 */
export function computeAuditStatus({
  totalClaims = 0,
  totalBatches = 0,
  succeededBatches = 0,
  failedBatches = 0,
  extractionMode = 'llm',
  contradictionScanStatus = 'passed',
} = {}) {
  if (totalClaims === 0 || totalBatches === 0) return 'NOT_RUN';
  if (succeededBatches === 0 && failedBatches > 0) return 'FAILED';
  if (failedBatches > 0) return 'PARTIAL';
  if (extractionMode !== 'llm') return 'PARTIAL';
  if (contradictionScanStatus === 'failed') return 'PARTIAL';
  return 'PASSED';
}

/**
 * Full Stage 4 Pipeline (fail-safe):
 *   1. Extract material factual/numerical/estimate claims
 *   2. Map to retrieved sources & extract exact passages/tables/data points
 *   3. Verify claim entailment & classify confidence (tracks failed batches explicitly)
 *   4. Detect cross-source contradictions (tracks scan status explicitly)
 *
 * Returns explicit auditStatus (PASSED | PARTIAL | FAILED | NOT_RUN) and separate
 * accounting for extracted, verified, partially_supported, estimated, disputed,
 * unsupported, unverified (failed-batch), and batch failure counts.
 */
export async function verifyReportClaims({
  sections,
  sources,
  depth = 'detailed',
  calculationModels = [],
  onProgress = null,
}) {
  const emit = (msg) => {
    if (typeof onProgress === 'function') onProgress(msg);
  };

  if (!Array.isArray(sections) || sections.length === 0 || !Array.isArray(sources) || sources.length === 0) {
    return {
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
  }

  emit('Extracting material factual & numerical claims across exhibits...');
  const extraction = await extractMaterialClaims(sections, depth);
  const rawClaims = extraction.claims;
  const extractionMode = extraction.extractionMode;

  const sourcesCatalogText = buildSourceEvidenceCatalog(sources);
  const verificationsByTempId = new Map();
  const batchErrors = [];

  if (extraction.extractionError) {
    batchErrors.push(`extraction: ${extraction.extractionError}`);
  }

  emit(`Verifying ${rawClaims.length} material claims against ${sources.length} retrieved sources...`);
  const BATCH_SIZE = 14;
  const batches = [];
  for (let i = 0; i < rawClaims.length; i += BATCH_SIZE) {
    batches.push({ start: i, items: rawClaims.slice(i, i + BATCH_SIZE) });
  }

  const batchResults = await Promise.allSettled(
    batches.map((b) => verifyClaimsBatch(b.items, b.start, sourcesCatalogText, sections))
  );

  let succeededBatches = 0;
  let failedBatches = 0;

  batchResults.forEach((res, bIdx) => {
    if (res.status === 'fulfilled') {
      succeededBatches += 1;
      for (const v of res.value) {
        if (Number.isInteger(v?.tempId)) {
          verificationsByTempId.set(v.tempId, v);
        }
      }
    } else {
      failedBatches += 1;
      const errMsg = res.reason?.message || 'Verification batch failed';
      const errKind = res.reason?.kind || 'ERROR';
      batchErrors.push(`batch-${bIdx + 1} [${errKind}]: ${errMsg}`);
      console.warn(`[ClaimVerification] Verification batch ${bIdx + 1}/${batches.length} failed [${errKind}]: ${errMsg}`);
    }
  });

  // Fail-safe accounting: claims from failed batches MUST remain explicitly UNVERIFIED
  // (never silently promoted to verified or partially_supported).
  let unverifiedCount = 0;
  for (let i = 0; i < rawClaims.length; i++) {
    if (verificationsByTempId.has(i)) continue;
    unverifiedCount += 1;
    const raw = rawClaims[i];
    const candidateId = Array.isArray(raw.citedIds)
      ? raw.citedIds.find((id) => id >= 1 && id <= sources.length)
      : null;
    const src = candidateId ? sources[candidateId - 1] : null;
    const isEst =
      looksLikeEstimateOrAssumption(raw.claimText) ||
      raw.claimType === 'estimate' ||
      raw.claimType === 'assumption';

    verificationsByTempId.set(i, {
      tempId: i,
      sourceId: src ? src.id : null,
      supportingSourceIds: src ? [src.id] : [],
      evidenceType: 'none',
      exactEvidence: '',
      dataDate: src?.dataDate || '',
      verificationStatus: isEst ? 'estimate_or_assumption' : 'unverified',
      confidence: isEst ? 'estimated' : 'unsupported',
      explanation: isEst
        ? 'Verification batch failed; claim retained as an unverified modeled estimate/assumption.'
        : 'Claim was NOT verified because the claim-verification batch failed. Re-run audit before relying on this claim.',
      _batchFailed: true,
    });
  }

  // Contradiction Detection across retrieved sources
  emit('Scanning retrieved sources for conflicting figures or facts...');
  const provisionalClaims = rawClaims.map((raw, idx) => ({
    id: `claim-${idx + 1}`,
    claimText: raw.claimText,
    sourceId: verificationsByTempId.get(idx)?.sourceId ?? null,
    confidence: verificationsByTempId.get(idx)?.confidence ?? 'unsupported',
  }));
  const contradictionScan = await detectSourceContradictions(sourcesCatalogText, provisionalClaims);
  if (contradictionScan.error) {
    batchErrors.push(`contradiction-scan: ${contradictionScan.error}`);
  }

  const { claims, contradictions } = enforceVerificationGuardrails(
    rawClaims,
    verificationsByTempId,
    contradictionScan.contradictions,
    sources,
    sections,
    calculationModels
  );

  // Preserve explicit batch-failure unverified status even after guardrails
  for (let i = 0; i < claims.length; i++) {
    if (verificationsByTempId.get(i)?._batchFailed) {
      const isEst = claims[i].claimType === 'estimate' || claims[i].claimType === 'assumption';
      claims[i].verificationStatus = isEst ? 'estimate_or_assumption' : 'unverified';
      claims[i].confidence = isEst ? 'estimated' : 'unsupported';
      claims[i].exactEvidence = 'Audit incomplete: verification batch failed before checking source passages.';
    }
  }

  const auditStatus = computeAuditStatus({
    totalClaims: rawClaims.length,
    totalBatches: batches.length,
    succeededBatches,
    failedBatches,
    extractionMode,
    contradictionScanStatus: contradictionScan.status,
  });

  const stats = {
    totalClaims: claims.length,
    extractedClaimsCount: rawClaims.length,
    verifiedCount: claims.filter((c) => c.confidence === 'verified').length,
    partiallySupportedCount: claims.filter((c) => c.confidence === 'partially_supported').length,
    estimatedCount: claims.filter((c) => c.confidence === 'estimated').length,
    disputedCount: claims.filter((c) => c.confidence === 'disputed').length,
    unsupportedCount: claims.filter((c) => c.confidence === 'unsupported').length,
    unverifiedCount,
    contradictionCount: contradictions.length,
    totalBatches: batches.length,
    succeededBatches,
    failedBatches,
    extractionMode,
    contradictionScanStatus: contradictionScan.status,
  };

  return { auditStatus, claims, contradictions, batchErrors, stats };
}
