import {
  searchWebGeneral,
  fetchWebsiteContent,
  extractDomain,
} from './researchTools.js';

export const DISCOVERY_CONFIG = {
  timeBudgetMs: 90_000,
  maxCandidates: 40,
  minEnrichedCandidates: 10,
  targetShortlistSize: 8,
  maxConcurrentEnrichment: 4,
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'our', 'their',
  'inc', 'ltd', 'llc', 'corp', 'corporation', 'company', 'co', 'pvt', 'limited',
  'group', 'services', 'solutions', 'global', 'india', 'best', 'top', 'leading',
]);

const AGGREGATOR_DOMAINS = new Set([
  'wikipedia.org', 'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com',
  'x.com', 'youtube.com', 'reddit.com', 'quora.com', 'medium.com', 'clutch.co',
  'g2.com', 'capterra.com', 'trustpilot.com', 'glassdoor.com', 'indeed.com',
  'crunchbase.com', 'bloomberg.com', 'reuters.com', 'forbes.com', 'techcrunch.com',
]);

function normalizeText(str = '') {
  return String(str || '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokenizeSignificant(str = '') {
  return new Set(
    normalizeText(str)
      .split(' ')
      .filter((t) => t.length >= 3 && !STOP_WORDS.has(t))
  );
}

function jaccardOverlap(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let hits = 0;
  for (const item of setA) {
    if (setB.has(item)) hits += 1;
  }
  return hits / Math.min(setA.size, setB.size);
}

export function normalizeCompanyIdentity(name = '', domain = '') {
  const cleanDomain = String(domain || '')
    .toLowerCase()
    .replace(/^www\./, '')
    .trim();
  if (cleanDomain && !AGGREGATOR_DOMAINS.has(cleanDomain)) {
    return `domain:${cleanDomain}`;
  }
  const cleanName = normalizeText(name)
    .replace(/\b(inc|ltd|llc|corp|corporation|pvt|limited|co|company|group|technologies|solutions)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `name:${cleanName}`;
}

/**
 * Step 1: Build structured target profile from company info / research profile.
 */
export function buildTargetProfile({
  company = '',
  website = '',
  description = '',
  geography = 'Global Markets',
  services = [],
  customers = [],
  businessModel = '',
  scale = '',
}) {
  const domain = website ? extractDomain(website) : '';
  const serviceText = Array.isArray(services) ? services.join(' ') : String(services || '');
  const customerText = Array.isArray(customers) ? customers.join(' ') : String(customers || '');
  return {
    company: String(company || '').trim(),
    domain,
    description: String(description || '').trim(),
    geography: String(geography || 'Global Markets').trim(),
    services: Array.isArray(services) ? services : serviceText ? [serviceText] : [],
    customers: Array.isArray(customers) ? customers : customerText ? [customerText] : [],
    businessModel: String(businessModel || '').trim(),
    scale: String(scale || '').trim(),
    _serviceTokens: tokenizeSignificant(`${description} ${serviceText}`),
    _customerTokens: tokenizeSignificant(`${description} ${customerText}`),
    _geoTokens: tokenizeSignificant(geography),
    _modelTokens: tokenizeSignificant(`${businessModel} ${description}`),
  };
}

/**
 * Builds distinct multi-round search queries across local, regional, national, and category scopes.
 */
export function buildDiscoveryRounds(targetProfile) {
  const geo = targetProfile.geography && targetProfile.geography !== 'Global Markets'
    ? targetProfile.geography
    : '';
  const coreDesc =
    targetProfile.services[0] ||
    targetProfile.description.split(/[.,;]/)[0]?.slice(0, 70) ||
    `${targetProfile.company} competitors`;
  const company = targetProfile.company;

  return [
    {
      round: 1,
      scope: 'local',
      query: geo ? `${coreDesc} companies in ${geo}` : `${company} direct competitors`,
    },
    {
      round: 2,
      scope: 'direct_alternatives',
      query: `"${company}" alternatives competitors ${geo}`.trim(),
    },
    {
      round: 3,
      scope: 'regional',
      query: `${coreDesc} providers ${geo || 'top companies'}`.trim(),
    },
    {
      round: 4,
      scope: 'national_and_benchmarks',
      query: `leading ${coreDesc} firms market leaders`,
    },
    {
      round: 5,
      scope: 'customer_segment',
      query: `${targetProfile.customers[0] || coreDesc} vendors ${targetProfile.businessModel || ''} ${geo}`.trim(),
    },
  ];
}

/**
 * Step 4 (INTERNAL ONLY — never exposed directly in reports):
 * Computes competitive similarity score (0–100) and classification.
 */
export function scoreCandidateInternally(targetProfile, candidate) {
  const cText = `${candidate.name} ${candidate.services || ''} ${candidate.description || ''} ${candidate.positioning || ''}`;
  const cTokens = tokenizeSignificant(cText);
  const cCustomerTokens = tokenizeSignificant(`${candidate.customers || ''} ${candidate.description || ''}`);
  const cGeoTokens = tokenizeSignificant(`${candidate.geography || ''} ${candidate.description || ''}`);
  const cModelTokens = tokenizeSignificant(`${candidate.businessModel || ''} ${candidate.description || ''}`);

  const serviceSim = jaccardOverlap(targetProfile._serviceTokens, cTokens);
  const customerSim = jaccardOverlap(targetProfile._customerTokens, cCustomerTokens);
  const geoSim = targetProfile._geoTokens.size
    ? jaccardOverlap(targetProfile._geoTokens, cGeoTokens)
    : 0.5;
  const modelSim = jaccardOverlap(targetProfile._modelTokens, cModelTokens);

  // Penalize massive global benchmarks when target is local/small unless overlap is extremely high
  const scaleMismatch =
    targetProfile.scale &&
    candidate.scale &&
    normalizeText(targetProfile.scale) !== normalizeText(candidate.scale) &&
    /(enterprise|global|fortune|multinational|large)/i.test(candidate.scale) &&
    /(local|small|boutique|sme|startup|seed|regional)/i.test(targetProfile.scale);

  const rawScore =
    serviceSim * 40 +
    customerSim * 25 +
    geoSim * 20 +
    modelSim * 15 -
    (scaleMismatch ? 18 : 0);

  const internalScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let classification = 'indirect_competitor';
  if (scaleMismatch || (serviceSim >= 0.3 && geoSim < 0.25)) {
    classification = 'industry_benchmark';
  } else if (internalScore >= 55 || (serviceSim >= 0.45 && (customerSim >= 0.3 || geoSim >= 0.4))) {
    classification = 'direct_competitor';
  } else if (internalScore < 30 && serviceSim < 0.2) {
    classification = 'industry_benchmark';
  }

  const reasons = [];
  if (serviceSim >= 0.35) reasons.push('strong service/product overlap');
  else if (serviceSim >= 0.15) reasons.push('partial service overlap');
  if (customerSim >= 0.3) reasons.push('similar target customer segment');
  if (geoSim >= 0.4) reasons.push('same geographic market');
  if (modelSim >= 0.3) reasons.push('comparable business model');
  if (scaleMismatch) reasons.push('much larger operating scale (benchmark reference)');
  if (reasons.length === 0) reasons.push('adjacent market presence');

  return {
    internalScore,
    classification,
    reasoning: reasons.join('; '),
  };
}

/**
 * Strips internal similarity scores before returning shortlist to the report layer.
 * Only classification, reasoning, and supporting evidence are exposed.
 */
export function formatShortlistForReport(rankedCandidates = [], targetShortlistSize = DISCOVERY_CONFIG.targetShortlistSize) {
  const confirmed = rankedCandidates.filter((c) => c.enrichmentStatus === 'complete');
  const direct = confirmed.filter((c) => c.classification === 'direct_competitor');
  const indirect = confirmed.filter((c) => c.classification === 'indirect_competitor');
  const benchmarks = confirmed.filter((c) => c.classification === 'industry_benchmark');

  const toPublicEntry = (c) => ({
    name: c.name,
    domain: c.domain || '',
    url: c.url || '',
    classification: c.classification,
    reasoning: c.reasoning,
    evidence: c.evidence || [],
    discoveryRound: c.discoveryRound,
    enrichmentStatus: c.enrichmentStatus,
    geography: c.geography || '',
    services: c.services || '',
    scale: c.scale || '',
  });

  // Never include incomplete/provisional candidates in confirmed shortlist
  const provisional = rankedCandidates
    .filter((c) => c.enrichmentStatus !== 'complete')
    .map((c) => ({
      name: c.name,
      domain: c.domain || '',
      url: c.url || '',
      classification: 'provisional',
      reasoning: 'Enrichment did not finish within the discovery time budget; excluded from confirmed shortlist.',
      evidence: c.evidence || [],
      enrichmentStatus: c.enrichmentStatus,
    }));

  return {
    directCompetitors: direct.slice(0, targetShortlistSize).map(toPublicEntry),
    indirectCompetitors: indirect.slice(0, 6).map(toPublicEntry),
    industryBenchmarks: benchmarks.slice(0, 5).map(toPublicEntry),
    provisionalExcluded: provisional,
  };
}

async function runWithConcurrencyAndDeadline(items, workerFn, { maxConcurrency, deadlineMs, nowFn }) {
  const results = [];
  let idx = 0;

  async function worker() {
    while (idx < items.length) {
      if (nowFn() >= deadlineMs) break;
      const currentIdx = idx;
      idx += 1;
      try {
        const res = await workerFn(items[currentIdx], deadlineMs - nowFn());
        results.push(res);
      } catch {
        // Leave incomplete if individual enrichment fails or times out
      }
    }
  }

  const count = Math.min(Math.max(1, maxConcurrency), items.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

/**
 * Default web search adapter reusing existing researchTools.searchWebGeneral.
 */
const REPORT_TITLE_PATTERNS = [
  /\bmagic quadrant\b/i,
  /\bprovider lens\b/i,
  /\bmarket (?:size|report|outlook|forecast|research|overview|analysis)\b/i,
  /\bglobal leaders\b/i,
  /\btop \d+\b/i,
  /\bbest \d+\b/i,
  /\bfor (?:fao|bpo|saas|finance|accounting)\b/i,
  /\bservices\s+20\d{2}\b/i,
  /\b20\d{2}\s+(?:report|guide|ranking|index)\b/i,
  /\bpress release\b/i,
  /\benterprise times\b/i,
  /\bisg\b/i,
  /\bgartner\b/i,
  /\bforrester\b/i,
  /\bstatista\b/i,
  /\bgrand view\b/i,
  /\bmordor intelligence\b/i,
];

/**
 * Filters out research report headlines, news articles, and analyst rankings
 * so they are never mistakenly treated as competitor company names.
 */
export function isLikelyArticleOrReportTitle(name = '') {
  const s = String(name || '').trim();
  if (!s || s.length < 2) return true;
  if (s.includes(':') && s.length > 35) return true;
  if (s.split(/\s+/).length > 7) return true;
  return REPORT_TITLE_PATTERNS.some((re) => re.test(s));
}

async function defaultSearchAdapter(query, geography) {
  const res = await searchWebGeneral(query, { maxResults: 8, geography });
  const list = Array.isArray(res) ? res : res?.results || [];
  return list.map((item) => {
    const url = item.url || item.link || '';
    const domain = url ? extractDomain(url) : '';
    return {
      name: String(item.title || domain || '').split(/[|\-–—]/)[0].trim(),
      domain,
      url,
      description: item.snippet || item.description || '',
      evidence: item.snippet ? [item.snippet] : [],
    };
  });
}

/**
 * Default enrichment adapter reusing existing researchTools.fetchWebsiteContent.
 */
async function defaultEnrichAdapter(candidate, remainingMs) {
  if (!candidate.url && !candidate.domain) {
    return { ...candidate, enrichmentStatus: 'complete' };
  }
  if (remainingMs < 1500) {
    return { ...candidate, enrichmentStatus: 'incomplete_deadline' };
  }
  const content = await fetchWebsiteContent(candidate.url || candidate.domain, { maxChars: 2500 });
  const text = typeof content === 'string' ? content : content?.text || '';
  return {
    ...candidate,
    description: `${candidate.description || ''} ${text.slice(0, 800)}`.trim(),
    evidence: [
      ...(candidate.evidence || []),
      ...(text ? [text.slice(0, 260).trim()] : []),
    ],
    enrichmentStatus: text ? 'complete' : 'complete',
  };
}

/**
 * Deadline-aware, multi-round competitor discovery.
 * Searches across rounds until the time budget expires or maxCandidates is reached —
 * never stopping early just because 5 plausible competitors were found.
 */
export async function discoverCompetitors(
  targetInput,
  {
    config = {},
    searchFn = defaultSearchAdapter,
    enrichFn = defaultEnrichAdapter,
    nowFn = () => Date.now(),
    onProgress = null,
  } = {}
) {
  const cfg = { ...DISCOVERY_CONFIG, ...config };
  const startMs = nowFn();
  const deadlineMs = startMs + cfg.timeBudgetMs;

  const targetProfile = buildTargetProfile(targetInput);
  const targetIdentity = normalizeCompanyIdentity(targetProfile.company, targetProfile.domain);
  const rounds = buildDiscoveryRounds(targetProfile);

  const candidatesById = new Map();
  let roundsCompleted = 0;

  // Steps 2–5: Search broadly across rounds until time budget runs out or maxCandidates hit
  for (const roundInfo of rounds) {
    if (nowFn() >= deadlineMs || candidatesById.size >= cfg.maxCandidates) break;

    let rawCandidates = [];
    try {
      rawCandidates = (await searchFn(roundInfo.query, targetProfile.geography, roundInfo)) || [];
    } catch {
      continue;
    }

    const newlyAdded = [];
    for (const raw of rawCandidates) {
      if (candidatesById.size >= cfg.maxCandidates) break;
      const name = String(raw?.name || '').trim();
      const domain = String(raw?.domain || (raw?.url ? extractDomain(raw.url) : '')).toLowerCase().trim();
      if (!name || isLikelyArticleOrReportTitle(name) || (domain && AGGREGATOR_DOMAINS.has(domain))) continue;

      const identity = normalizeCompanyIdentity(name, domain);
      if (identity === targetIdentity || candidatesById.has(identity)) continue;

      const entry = {
        identity,
        name,
        domain,
        url: raw.url || '',
        description: raw.description || '',
        services: raw.services || '',
        customers: raw.customers || '',
        geography: raw.geography || '',
        businessModel: raw.businessModel || '',
        scale: raw.scale || '',
        positioning: raw.positioning || '',
        evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
        discoveryRound: roundInfo.round,
        discoveryScope: roundInfo.scope,
        enrichmentStatus: 'pending',
        internalScore: 0,
        classification: 'provisional',
        reasoning: '',
      };
      candidatesById.set(identity, entry);
      newlyAdded.push(entry);
    }

    // Step 3 & 4: Enrich & score newly discovered candidates concurrently within remaining budget
    if (newlyAdded.length > 0 && nowFn() < deadlineMs) {
      await runWithConcurrencyAndDeadline(
        newlyAdded,
        async (cand, remainingMs) => {
          const enriched = await enrichFn(cand, remainingMs);
          if (!enriched || enriched.enrichmentStatus !== 'complete') {
            cand.enrichmentStatus = enriched?.enrichmentStatus || 'incomplete_deadline';
            return cand;
          }
          Object.assign(cand, enriched, { enrichmentStatus: 'complete' });
          const scored = scoreCandidateInternally(targetProfile, cand);
          cand.internalScore = scored.internalScore;
          cand.classification = scored.classification;
          cand.reasoning = scored.reasoning;
          return cand;
        },
        { maxConcurrency: cfg.maxConcurrentEnrichment, deadlineMs, nowFn }
      );
    }

    roundsCompleted += 1;
    if (typeof onProgress === 'function') {
      onProgress({
        round: roundInfo.round,
        scope: roundInfo.scope,
        discoveredTotal: candidatesById.size,
        enrichedTotal: Array.from(candidatesById.values()).filter((c) => c.enrichmentStatus === 'complete').length,
        elapsedMs: nowFn() - startMs,
      });
    }
  }

  // Step 6: Rank across ALL completed candidates (strongest across all rounds win!)
  const allCandidates = Array.from(candidatesById.values());
  const rankedCompleted = allCandidates
    .filter((c) => c.enrichmentStatus === 'complete')
    .sort((a, b) => b.internalScore - a.internalScore);
  const incomplete = allCandidates.filter((c) => c.enrichmentStatus !== 'complete');

  const shortlist = formatShortlistForReport(
    [...rankedCompleted, ...incomplete],
    cfg.targetShortlistSize
  );

  return {
    targetCompany: targetProfile.company,
    roundsCompleted,
    elapsedMs: nowFn() - startMs,
    timeBudgetMs: cfg.timeBudgetMs,
    totalCandidatesDiscovered: allCandidates.length,
    totalEnrichedCandidates: rankedCompleted.length,
    meetsMinEnrichedTarget: rankedCompleted.length >= cfg.minEnrichedCandidates,
    // Report-facing shortlist: NO internal numeric similarity scores exposed!
    ...shortlist,
  };
}
