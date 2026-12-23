/**
 * Live external research & primary-source retrieval tools:
 *  - SEC EDGAR company facts (audited 10-K GAAP financials for US public companies)
 *  - OpenRouter Web Search plugin (live web citations + snippets)
 *  - Optional Perplexity Sonar Pro (if PERPLEXITY_API_KEY is configured)
 *  - Wikipedia REST summary (canonical entity disambiguation)
 */

import { callUnifiedLLM } from './llmRouter.js';

const SEC_USER_AGENT = 'ConsultItResearchEngine/1.0 (research@consultit.app)';
let secTickersCache = null;
let secTickersLoadedAt = 0;
let openRouterWebAvailable = true;

function decodeXmlEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/**
 * Fetches live dated articles from Google News RSS (free, fast, no API key required).
 */
export async function fetchGoogleNewsRss(query, maxResults = 6, geography = '') {
  try {
    const geoLower = String(geography || '').toLowerCase();
    let regionParams = 'hl=en-US&gl=US&ceid=US:en';
    if (
      geoLower.includes('india') ||
      geoLower.includes('bengaluru') ||
      geoLower.includes('bangalore') ||
      geoLower.includes('mumbai') ||
      geoLower.includes('delhi')
    ) {
      regionParams = 'hl=en-IN&gl=IN&ceid=IN:en';
    } else if (geoLower.includes('united kingdom') || geoLower.includes('london') || geoLower.includes('uk')) {
      regionParams = 'hl=en-GB&gl=GB&ceid=GB:en';
    }

    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${regionParams}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [];
    const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
    for (const m of itemMatches) {
      if (items.length >= maxResults) break;
      const block = m[1];
      const title = decodeXmlEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      const link = decodeXmlEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '');
      const pubDate = decodeXmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '');
      const rawDesc = decodeXmlEntities((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
      const cleanDesc = stripHtmlToText(rawDesc).slice(0, 420);
      const sourceMatch = block.match(/<source[^>]*url="([^"]*)"[^>]*>([\s\S]*?)<\/source>/);
      const publisher = sourceMatch ? decodeXmlEntities(sourceMatch[2]) : 'Google News';
      const sourceDomainUrl = sourceMatch?.[1] || '';

      if (!title || !link) continue;
      const isoPubDate = pubDate ? new Date(pubDate).toISOString().slice(0, 10) : '';
      const yearMatch = `${title} ${cleanDesc}`.match(/\b(20\d{2}|FY\d{2,4})\b/i);
      const snippet = cleanDesc && cleanDesc.toLowerCase() !== title.toLowerCase()
        ? `${title} — ${cleanDesc}`
        : `${title} (${publisher}${pubDate ? `, ${pubDate.slice(0, 16)}` : ''})`;

      items.push({
        title,
        url: link,
        publisher,
        date: isoPubDate,
        publicationDate: isoPubDate,
        dataDate: yearMatch ? yearMatch[1].toUpperCase() : isoPubDate.slice(0, 7),
        tier: classifySourceTier(sourceDomainUrl || publisher, title),
        snippet,
        evidencePassages: [snippet],
      });
    }
    return items;
  } catch (err) {
    console.warn(`[ResearchTools] Google News RSS failed: ${err.message}`);
    return [];
  }
}

/**
 * Classifies a retrieved URL/title into an evidence tier for audit transparency.
 */
export function classifySourceTier(url = '', title = '') {
  const haystack = `${url} ${title}`.toLowerCase();
  if (
    haystack.includes('sec.gov') ||
    haystack.includes('edgar') ||
    haystack.includes('investor.') ||
    haystack.includes('/ir/') ||
    haystack.includes('10-k') ||
    haystack.includes('annual report')
  ) {
    return 'Primary Filing';
  }
  if (
    haystack.includes('mckinsey') ||
    haystack.includes('bcg.com') ||
    haystack.includes('bain.com') ||
    haystack.includes('gartner') ||
    haystack.includes('idc.com') ||
    haystack.includes('statista') ||
    haystack.includes('forrester') ||
    haystack.includes('pitchbook') ||
    haystack.includes('cbinsights') ||
    haystack.includes('imf.org') ||
    haystack.includes('worldbank') ||
    haystack.includes('grandviewresearch')
  ) {
    return 'Industry Report';
  }
  if (
    haystack.includes('reuters') ||
    haystack.includes('bloomberg') ||
    haystack.includes('ft.com') ||
    haystack.includes('wsj.com') ||
    haystack.includes('cnbc') ||
    haystack.includes('techcrunch') ||
    haystack.includes('forbes') ||
    haystack.includes('economist') ||
    haystack.includes('apnews')
  ) {
    return 'News';
  }
  if (haystack.includes('wikipedia.org')) {
    return 'Reference';
  }
  return 'Web Research';
}

export function extractDomain(url = '') {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Web Source';
  }
}

async function getSecTickers() {
  const now = Date.now();
  if (secTickersCache && now - secTickersLoadedAt < 3600_000) {
    return secTickersCache;
  }
  const res = await fetch('https://www.sec.gov/files/company_tickers.json', {
    headers: { 'User-Agent': SEC_USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`SEC tickers returned ${res.status}`);
  const data = await res.json();
  secTickersCache = Object.values(data);
  secTickersLoadedAt = now;
  return secTickersCache;
}

function normalizeCompanyToken(name = '') {
  return name
    .toLowerCase()
    .replace(/\b(inc|corp|corporation|llc|ltd|plc|co|company|holdings|group)\b\.?/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAnnualSeries(facts, tagCandidates, limit = 5) {
  const usGaap = facts?.facts?.['us-gaap'] || {};
  for (const tag of tagCandidates) {
    const unitData = usGaap[tag]?.units?.USD;
    if (!Array.isArray(unitData)) continue;
    const annual = unitData.filter(
      (entry) =>
        (entry.form === '10-K' || entry.form === '10-K/A') &&
        entry.fp === 'FY' &&
        typeof entry.val === 'number' &&
        entry.end
    );
    if (annual.length === 0) continue;

    const byYear = new Map();
    for (const item of annual) {
      const year = item.end.slice(0, 4);
      const existing = byYear.get(year);
      // Prefer longest period (~full year) or latest filed value
      const spanDays =
        item.start && item.end
          ? (new Date(item.end) - new Date(item.start)) / 86400000
          : 365;
      if (spanDays < 300) continue;
      if (!existing || item.filed > existing.filed) {
        byYear.set(year, { year, value: item.val, filed: item.filed, end: item.end, accn: item.accn });
      }
    }
    const sorted = Array.from(byYear.values()).sort((a, b) => a.year.localeCompare(b.year));
    if (sorted.length > 0) {
      return sorted.slice(-limit);
    }
  }
  return [];
}

function formatUsdCompact(num) {
  if (typeof num !== 'number' || Number.isNaN(num)) return null;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return `${sign}$${abs.toLocaleString('en-US')}`;
}

/**
 * Queries SEC EDGAR XBRL CompanyFacts for US-listed companies.
 * Returns structured audited financials + SEC filing citation, or null if unavailable.
 */
export async function fetchSecEdgarFinancials(companyName) {
  try {
    const tickers = await getSecTickers();
    const queryUpper = companyName.trim().toUpperCase();
    const queryNorm = normalizeCompanyToken(companyName);
    if (!queryNorm) return null;

    let match = tickers.find((t) => t.ticker === queryUpper);
    if (!match) {
      const candidates = tickers.filter((t) => {
        const titleNorm = normalizeCompanyToken(t.title);
        return (
          titleNorm === queryNorm ||
          titleNorm.startsWith(`${queryNorm} `) ||
          titleNorm.includes(queryNorm)
        );
      });
      candidates.sort((a, b) => a.title.length - b.title.length);
      match = candidates[0];
    }
    if (!match) return null;

    const cik = String(match.cik_str).padStart(10, '0');
    const res = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      headers: { 'User-Agent': SEC_USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const facts = await res.json();

    const revenues = extractAnnualSeries(facts, [
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'Revenues',
      'SalesRevenueNet',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
    ]);
    const costOfRevenue = extractAnnualSeries(facts, [
      'CostOfRevenue',
      'CostOfGoodsAndServicesSold',
      'CostOfGoodsSold',
    ]);
    const grossProfit = extractAnnualSeries(facts, ['GrossProfit']);
    const operatingIncome = extractAnnualSeries(facts, ['OperatingIncomeLoss']);
    const netIncome = extractAnnualSeries(facts, ['NetIncomeLoss']);
    const rnd = extractAnnualSeries(facts, ['ResearchAndDevelopmentExpense']);
    const sga = extractAnnualSeries(facts, [
      'SellingGeneralAndAdministrativeExpense',
      'GeneralAndAdministrativeExpense',
    ]);
    const depreciationAmortization = extractAnnualSeries(facts, [
      'DepreciationDepletionAndAmortization',
      'DepreciationAndAmortization',
      'Depreciation',
    ]);
    const cash = extractAnnualSeries(facts, [
      'CashAndCashEquivalentsAtCarryingValue',
      'CashCashEquivalentsAndShortTermInvestments',
    ]);

    if (revenues.length === 0 && netIncome.length === 0) return null;

    const latestRev = revenues[revenues.length - 1];
    const prevRev = revenues.length >= 2 ? revenues[revenues.length - 2] : null;
    const yoyGrowth =
      latestRev && prevRev && prevRev.value > 0
        ? (((latestRev.value - prevRev.value) / prevRev.value) * 100).toFixed(1)
        : null;

    const latestCost = costOfRevenue.find((c) => c.year === latestRev?.year) || costOfRevenue[costOfRevenue.length - 1];
    const latestGP = grossProfit.find((g) => g.year === latestRev?.year) || grossProfit[grossProfit.length - 1];
    const latestOp = operatingIncome.find((o) => o.year === latestRev?.year) || operatingIncome[operatingIncome.length - 1];
    const latestNet = netIncome.find((n) => n.year === latestRev?.year) || netIncome[netIncome.length - 1];
    const latestCash = cash[cash.length - 1];
    const latestRnd = rnd.find((r) => r.year === latestRev?.year) || rnd[rnd.length - 1];
    const latestSga = sga.find((s) => s.year === latestRev?.year) || sga[sga.length - 1];
    const latestDA = depreciationAmortization.find((d) => d.year === latestRev?.year) || depreciationAmortization[depreciationAmortization.length - 1];

    const secUrl = `https://www.sec.gov/edgar/browse/?CIK=${cik}`;
    const filingDate = latestRev?.filed || latestNet?.filed || '';
    const periodEndDate = latestRev?.end || latestNet?.end || (latestRev?.year ? `FY${latestRev.year}` : '');

    const revSeriesText = revenues
      .map((r) => `FY${r.year} (ended ${r.end}): ${formatUsdCompact(r.value)}`)
      .join(' | ');
    const opSeriesText = operatingIncome
      .map((o) => `FY${o.year}: ${formatUsdCompact(o.value)}`)
      .join(' | ');
    const netSeriesText = netIncome
      .map((n) => `FY${n.year}: ${formatUsdCompact(n.value)}`)
      .join(' | ');

    const secPassages = [
      `Entity: ${match.title} (${match.ticker}, CIK ${cik}) | Form 10-K XBRL filed ${filingDate || 'N/A'} | Latest fiscal period ended ${periodEndDate || 'N/A'}.`,
      revenues.length ? `Annual Revenue (GAAP 10-K): ${revSeriesText}${yoyGrowth ? ` | YoY Growth (FY${latestRev.year} vs FY${prevRev.year}): ${yoyGrowth}%` : ''}.` : '',
      latestGP && latestRev?.value
        ? `Gross Profit (FY${latestGP.year}): ${formatUsdCompact(latestGP.value)} (Gross Margin: ${((latestGP.value / latestRev.value) * 100).toFixed(1)}%).`
        : '',
      operatingIncome.length
        ? `Operating Income (GAAP 10-K): ${opSeriesText}${latestOp && latestRev?.value ? ` | FY${latestOp.year} Operating Margin: ${((latestOp.value / latestRev.value) * 100).toFixed(1)}%` : ''}.`
        : '',
      netIncome.length ? `Net Income (GAAP 10-K): ${netSeriesText}.` : '',
      latestRnd ? `R&D Expense (FY${latestRnd.year}): ${formatUsdCompact(latestRnd.value)}.` : '',
      latestSga ? `SG&A Expense (FY${latestSga.year}): ${formatUsdCompact(latestSga.value)}.` : '',
      latestCost ? `Cost of Revenue (FY${latestCost.year}): ${formatUsdCompact(latestCost.value)}.` : '',
      latestDA ? `Depreciation & Amortization (FY${latestDA.year}): ${formatUsdCompact(latestDA.value)}.` : '',
      latestCash ? `Cash & Cash Equivalents (FY${latestCash.year}): ${formatUsdCompact(latestCash.value)}.` : '',
    ].filter(Boolean);

    return {
      entityName: match.title,
      ticker: match.ticker,
      cik,
      url: secUrl,
      latestYear: latestRev?.year || latestNet?.year,
      summary: {
        latestRevenue: latestRev ? `${formatUsdCompact(latestRev.value)} (FY${latestRev.year})` : null,
        yoyRevenueGrowth: yoyGrowth ? `${yoyGrowth}%` : null,
        grossMargin:
          latestGP && latestRev?.value
            ? `${((latestGP.value / latestRev.value) * 100).toFixed(1)}%`
            : null,
        operatingMargin:
          latestOp && latestRev?.value
            ? `${((latestOp.value / latestRev.value) * 100).toFixed(1)}%`
            : null,
        netIncome: latestNet ? `${formatUsdCompact(latestNet.value)} (FY${latestNet.year})` : null,
        rndSpend: latestRnd ? `${formatUsdCompact(latestRnd.value)} (FY${latestRnd.year})` : null,
        sgaSpend: latestSga ? `${formatUsdCompact(latestSga.value)} (FY${latestSga.year})` : null,
        cash: latestCash ? `${formatUsdCompact(latestCash.value)} (FY${latestCash.year})` : null,
      },
      annualSeries: {
        revenues: revenues.map((r) => ({ year: r.year, valueBillions: Number((r.value / 1e9).toFixed(2)) })),
        operatingIncome: operatingIncome.map((o) => ({ year: o.year, valueBillions: Number((o.value / 1e9).toFixed(2)) })),
        netIncome: netIncome.map((n) => ({ year: n.year, valueBillions: Number((n.value / 1e9).toFixed(2)) })),
      },
      rawAnnualSeries: {
        revenues,
        costOfRevenue,
        grossProfit,
        operatingIncome,
        netIncome,
        rnd,
        sga,
        depreciationAmortization,
        cash,
      },
      source: {
        title: `${match.title} (${match.ticker}) — SEC EDGAR 10-K XBRL Filings`,
        url: secUrl,
        publisher: 'U.S. SEC EDGAR',
        date: filingDate,
        publicationDate: filingDate,
        dataDate: periodEndDate ? `FY${latestRev?.year || latestNet?.year} (ended ${periodEndDate})` : '',
        tier: 'Primary Filing',
        snippet: secPassages.slice(0, 3).join(' '),
        evidencePassages: secPassages,
      },
    };
  } catch (err) {
    console.warn(`[ResearchTools] SEC EDGAR lookup skipped for "${companyName}": ${err.message}`);
    return null;
  }
}

/**
 * Fetches canonical overview from Wikipedia REST API.
 */
export async function fetchWikipediaSummary(companyName) {
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      companyName
    )}&srlimit=1&format=json`;
    const sRes = await fetch(searchUrl, {
      headers: { 'User-Agent': SEC_USER_AGENT },
      signal: AbortSignal.timeout(5000),
    });
    if (!sRes.ok) return null;
    const sData = await sRes.json();
    const topTitle = sData?.query?.search?.[0]?.title;
    if (!topTitle) return null;

    const sumRes = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle)}`,
      {
        headers: { 'User-Agent': SEC_USER_AGENT },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!sumRes.ok) return null;
    const sumData = await sumRes.json();
    const pageUrl = sumData?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(topTitle)}`;

    const wikiDate = sumData.timestamp?.slice(0, 10) || '';
    const extractText = sumData.extract || '';
    return {
      title: sumData.title,
      extract: extractText,
      source: {
        title: `${sumData.title} — Wikipedia Company Profile`,
        url: pageUrl,
        publisher: 'Wikipedia',
        date: wikiDate,
        publicationDate: wikiDate,
        dataDate: wikiDate,
        tier: 'Reference',
        snippet: extractText.slice(0, 650),
        evidencePassages: extractText ? [extractText.slice(0, 1200)] : [],
      },
    };
  } catch {
    return null;
  }
}

/**
 * Performs live web-grounded search:
 *  1. Perplexity Sonar Pro (if PERPLEXITY_API_KEY configured)
 *  2. Live Google News RSS (free, real-time dated articles) + optional OpenRouter Web plugin
 *  3. Fast OpenRouter synthesis over retrieved snippets
 */
export async function webGroundedSearch(query, { maxResults = 5, systemPrompt, geography = '' } = {}) {
  const perplexityKey = process.env.PERPLEXITY_API_KEY;
  if (perplexityKey && !perplexityKey.includes('your_')) {
    try {
      const pRes = await fetch('https://api.perplexity.ai/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${perplexityKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'sonar-pro',
          messages: [
            {
              role: 'system',
              content: systemPrompt || 'You are a meticulous institutional research analyst. Cite exact figures, dates, and URLs.',
            },
            { role: 'user', content: query },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (pRes.ok) {
        const pj = await pRes.json();
        const text = pj?.choices?.[0]?.message?.content || '';
        const searchResults = Array.isArray(pj?.search_results) ? pj.search_results : [];
        const citations = (pj?.citations || []).map((url, idx) => {
          const sr = searchResults[idx] || searchResults.find((r) => r?.url === url);
          const snip = (sr?.snippet || '').slice(0, 650);
          const pubDate = sr?.date ? String(sr.date).slice(0, 10) : '';
          return {
            title: sr?.title || extractDomain(url),
            url,
            publisher: extractDomain(url),
            date: pubDate,
            publicationDate: pubDate,
            dataDate: pubDate.slice(0, 7),
            tier: classifySourceTier(url, sr?.title || ''),
            snippet: snip,
            evidencePassages: snip ? [snip] : [],
          };
        });
        if (text) return { text, citations, provider: 'perplexity:sonar-pro' };
      }
    } catch (err) {
      console.warn(`[ResearchTools] Perplexity fallback: ${err.message}`);
    }
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if ((!openRouterKey || openRouterKey.includes('your_')) && (!geminiKey || geminiKey.includes('your_'))) {
    throw new Error('OPENROUTER_API_KEY or GEMINI_API_KEY is required for live research.');
  }

  // Always fetch live dated news/research headlines for zero-cost real-time grounding
  // Google News RSS works best with concise 3-5 keyword queries
  const cleanTokens = query
    .split(':')[0]
    .replace(/[^\w\s-]/g, ' ')
    .replace(/\b(in|and|the|of|for|Global|Markets|TAM|SAM|SOM|7|Powers|Pre-Mortem|Catalysts)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 5)
    .join(' ');
  let newsCitations = await fetchGoogleNewsRss(cleanTokens || query.slice(0, 60), maxResults, geography);
  if (newsCitations.length === 0) {
    const fallbackTerms = cleanTokens.split(' ').slice(0, 2).join(' ');
    if (fallbackTerms) {
      newsCitations = await fetchGoogleNewsRss(fallbackTerms, maxResults, geography);
    }
  }

  // Try OpenRouter paid web plugin once if credits are available; auto-disable if 402
  if (openRouterWebAvailable && openRouterKey && !openRouterKey.includes('your_')) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:5000',
          'X-Title': 'ConsultIt Research Engine',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          temperature: 0.2,
          max_tokens: 1600,
          plugins: [{ id: 'web', max_results: maxResults }],
          messages: [
            {
              role: 'system',
              content:
                systemPrompt ||
                'You are a McKinsey & Sequoia senior research analyst. Extract only verified, dated quantitative facts and competitive specifics from the search results.',
            },
            { role: 'user', content: query },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error?.message || '';
        if (res.status === 402 || errMsg.toLowerCase().includes('credit')) {
          openRouterWebAvailable = false;
        }
        throw new Error(errMsg || `OpenRouter HTTP ${res.status}`);
      }
      const msg = data?.choices?.[0]?.message;
      const text = msg?.content?.trim();
      if (text) {
        const annotations = Array.isArray(msg?.annotations) ? msg.annotations : [];
        const webCitations = annotations
          .filter((a) => a?.type === 'url_citation' && a?.url_citation?.url)
          .map((a) => {
            const c = a.url_citation;
            const content = (c.content || '').slice(0, 650);
            const yearMatch = `${c.title || ''} ${content}`.match(/\b(20\d{2})\b/);
            return {
              title: c.title && c.title !== extractDomain(c.url) ? c.title : extractDomain(c.url),
              url: c.url,
              publisher: extractDomain(c.url),
              date: '',
              publicationDate: '',
              dataDate: yearMatch ? yearMatch[1] : '',
              tier: classifySourceTier(c.url, c.title),
              snippet: content,
              evidencePassages: content ? [content] : [],
            };
          });
        return {
          text,
          citations: [...webCitations, ...newsCitations],
          provider: `openrouter-web:${data.model || 'free'}`,
        };
      }
    } catch (err) {
      console.warn(`[ResearchTools] OpenRouter web plugin skipped (${err.message}); using live News RSS + LLM specialist.`);
    }
  }

  // Grounded synthesis over live Google News RSS articles via unified OpenRouter + Gemini router
  const newsContext =
    newsCitations.length > 0
      ? `\n\nLIVE RECENT NEWS & ARTICLES RETRIEVED:\n${newsCitations
          .map((c, idx) => `- [${idx + 1}] ${c.title} (${c.publisher}, ${c.date})`)
          .join('\n')}`
      : '';

  const specialistSystem =
    systemPrompt ||
    'You are a McKinsey & Sequoia senior research analyst. Combine the live retrieved news headlines below with verified institutional knowledge. Explicitly distinguish verified facts/dates from modeled estimates; if a company is niche/private with limited public disclosures, state that candidly and provide structured industry benchmarks marked (Est.).';

  try {
    const { data: text, modelUsed } = await callUnifiedLLM(`${query}${newsContext}`, specialistSystem, {
      isJson: false,
      temperature: 0.2,
      maxTokens: 2000,
      fast: true,
    });
    return {
      text,
      citations: newsCitations,
      provider: `news-rss+${modelUsed}`,
    };
  } catch (err) {
    if (newsCitations.length > 0) {
      return {
        text: newsCitations.map((c) => `• ${c.snippet}`).join('\n'),
        citations: newsCitations,
        provider: 'news-rss-only',
      };
    }
    throw err;
  }
}

function normalizeUrlInput(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname.includes('.')) return '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function stripHtmlToText(html = '') {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchSinglePageMarkdown(targetUrl) {
  try {
    const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (jinaRes.ok) {
      const md = await jinaRes.text();
      if (md && md.length > 80 && !md.includes('"SubmittedDataMalformedError"')) {
        return md;
      }
    }
  } catch {
    // Fallback to direct HTML fetch below
  }

  try {
    const directRes = await fetch(targetUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(8000),
    });
    if (!directRes.ok) return '';
    const html = await directRes.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    const bodyText = stripHtmlToText(html);
    return `${titleMatch ? `Title: ${titleMatch[1].trim()}\n` : ''}${metaDesc ? `Description: ${metaDesc[1].trim()}\n` : ''}${bodyText}`;
  } catch {
    return '';
  }
}

/**
 * Crawls a company or competitor website (homepage + pricing/about/services subpages)
 * using Jina Reader (free SPA-friendly markdown extractor) with direct HTML fallback.
 */
export async function fetchWebsiteContent(urlOrDomain, { maxChars = 7000 } = {}) {
  const baseUrl = normalizeUrlInput(urlOrDomain);
  if (!baseUrl) return null;

  const homeText = await fetchSinglePageMarkdown(baseUrl);
  if (!homeText) return null;

  const domain = extractDomain(baseUrl);
  const titleLine = (homeText.match(/Title:\s*(.+)/i) || [])[1]?.trim() || domain;

  // Detect social/app channels mentioned on the homepage for Content Audit
  const detectedChannels = [];
  for (const [label, regex] of [
    ['Instagram', /https?:\/\/(?:www\.)?instagram\.com\/[^\s)"'\]]+/i],
    ['LinkedIn', /https?:\/\/(?:www\.)?linkedin\.com\/[^\s)"'\]]+/i],
    ['Play Store', /https?:\/\/play\.google\.com\/store\/apps\/[^\s)"'\]]+/i],
    ['App Store', /https?:\/\/apps\.apple\.com\/[^\s)"'\]]+/i],
    ['YouTube', /https?:\/\/(?:www\.)?youtube\.com\/[^\s)"'\]]+/i],
  ]) {
    const m = homeText.match(regex);
    if (m) detectedChannels.push({ channel: label, url: m[0] });
  }

  // Discover up to 2 relevant internal subpages (/about, /pricing, /services, /faq)
  const subUrls = new Set();
  const linkMatches = homeText.matchAll(/\((https?:\/\/[^\s)]+)\)/g);
  for (const m of linkMatches) {
    const link = m[1];
    if (!link.includes(domain)) continue;
    if (/\/(about|pricing|price|plans|services|product|faq|how-it-works)/i.test(link)) {
      subUrls.add(link);
      if (subUrls.size >= 2) break;
    }
  }

  let extraText = '';
  if (subUrls.size > 0) {
    const subResults = await Promise.allSettled(Array.from(subUrls).map((u) => fetchSinglePageMarkdown(u)));
    for (const sr of subResults) {
      if (sr.status === 'fulfilled' && sr.value) {
        extraText += `\n\n--- SUBPAGE ---\n${sr.value.slice(0, 2200)}`;
      }
    }
  }

  const combined = `${homeText.slice(0, 4800)}${extraText}`.slice(0, maxChars);
  const crawlDate = new Date().toISOString().slice(0, 10);
  const pubMatch = combined.match(/(?:published|updated|copyright|\(c\))\D*(20\d{2}(?:-\d{2}-\d{2})?)/i);
  const passages = combined
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 40)
    .slice(0, 8)
    .map((p) => p.slice(0, 500));

  return {
    url: baseUrl,
    domain,
    title: titleLine,
    text: combined,
    detectedChannels,
    source: {
      title: `${titleLine} — Official Website`,
      url: baseUrl,
      publisher: domain,
      date: crawlDate,
      publicationDate: pubMatch ? pubMatch[1] : '',
      dataDate: `${crawlDate} (Live Crawl)`,
      tier: 'Company Website',
      snippet: combined.slice(0, 600),
      evidencePassages: passages.length > 0 ? passages : [combined.slice(0, 800)],
    },
  };
}

/**
 * General web search using Tavily / Serper if configured, supplemented by regional News RSS.
 */
export async function searchWebGeneral(query, { maxResults = 5, geography = '' } = {}) {
  const results = [];

  const tavilyKey = process.env.TAVILY_API_KEY;
  if (tavilyKey && !tavilyKey.includes('your_')) {
    try {
      const r = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: tavilyKey, query, max_results: maxResults, include_answer: false }),
        signal: AbortSignal.timeout(12000),
      });
      if (r.ok) {
        const j = await r.json();
        for (const item of j.results || []) {
          const snip = (item.content || '').slice(0, 650);
          const pubDate = item.published_date ? String(item.published_date).slice(0, 10) : '';
          const yearMatch = `${item.title || ''} ${snip}`.match(/\b(20\d{2}|FY\d{2,4})\b/i);
          results.push({
            title: item.title || extractDomain(item.url),
            url: item.url,
            publisher: extractDomain(item.url),
            date: pubDate,
            publicationDate: pubDate,
            dataDate: yearMatch ? yearMatch[1].toUpperCase() : pubDate.slice(0, 7),
            tier: classifySourceTier(item.url, item.title),
            snippet: snip,
            evidencePassages: snip ? [snip] : [],
          });
        }
      }
    } catch (e) {
      console.warn(`[ResearchTools] Tavily search failed: ${e.message}`);
    }
  }

  const serperKey = process.env.SERPER_API_KEY;
  if (results.length === 0 && serperKey && !serperKey.includes('your_')) {
    try {
      const r = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query, num: maxResults }),
        signal: AbortSignal.timeout(10000),
      });
      if (r.ok) {
        const j = await r.json();
        for (const item of j.organic || []) {
          const snip = item.snippet || '';
          const pubDate = item.date || '';
          const yearMatch = `${item.title || ''} ${snip}`.match(/\b(20\d{2}|FY\d{2,4})\b/i);
          results.push({
            title: item.title || extractDomain(item.link),
            url: item.link,
            publisher: extractDomain(item.link),
            date: pubDate,
            publicationDate: pubDate,
            dataDate: yearMatch ? yearMatch[1].toUpperCase() : '',
            tier: classifySourceTier(item.link, item.title),
            snippet: snip,
            evidencePassages: snip ? [snip] : [],
          });
        }
      }
    } catch (e) {
      console.warn(`[ResearchTools] Serper search failed: ${e.message}`);
    }
  }

  if (results.length === 0) {
    const news = await fetchGoogleNewsRss(query, maxResults, geography);
    results.push(...news);
  }

  return results;
}

/**
 * Parses comma/newline separated competitor entries such as:
 * "Snuglet (snuglet.in), Maasi, Careoff (https://careoff.in)"
 */
export function parseCompetitorsInput(raw = '') {
  if (!raw || !String(raw).trim()) return [];
  return String(raw)
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((entry) => {
      const parenMatch = entry.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (parenMatch) {
        const urlCandidate = normalizeUrlInput(parenMatch[2]);
        return { name: parenMatch[1].trim(), website: urlCandidate };
      }
      if (/https?:\/\/|\.[a-z]{2,}(\/|$)/i.test(entry) && !entry.includes(' ')) {
        const urlCandidate = normalizeUrlInput(entry);
        const domain = extractDomain(urlCandidate);
        const cleanName = domain.split('.')[0];
        return {
          name: cleanName.charAt(0).toUpperCase() + cleanName.slice(1),
          website: urlCandidate,
        };
      }
      return { name: entry, website: '' };
    });
}

/**
 * Builds a structured Entity Profile from crawled site + description + SEC/Wiki/News
 * so small/private companies are accurately categorized before running market & competitor research.
 */
export async function profileTargetEntity({
  company,
  website,
  description,
  geography,
  secData,
  wikiData,
  siteData,
  webHits,
}) {
  const contextParts = [
    `Company Name: ${company}`,
    `Geography: ${geography}`,
    website ? `Provided Website: ${website}` : '',
    description ? `User Description: ${description}` : '',
    secData ? `SEC EDGAR: ${secData.entityName} (${secData.ticker}), ${JSON.stringify(secData.summary)}` : '',
    wikiData ? `Wikipedia: ${wikiData.extract}` : '',
    siteData ? `Crawled Website (${siteData.url}):\n${siteData.text.slice(0, 3500)}` : '',
    webHits?.length
      ? `Web/News Snippets:\n${webHits.map((w) => `- ${w.title}: ${w.snippet}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const system = `You are an Entity Disambiguation & Industry Analyst. Extract what this company does and its exact market category.
Return ONLY valid JSON:
{
  "whatTheyDo": "1-2 sentence factual summary",
  "industryCategory": "short broad industry e.g. Childcare & Nanny Services",
  "subVertical": "specific niche e.g. On-demand verified nanny and babysitting platform",
  "businessModel": "D2C Marketplace | B2B SaaS | Consumer App | Local Service | etc.",
  "targetCustomer": "primary buyer segment",
  "pricingSummary": "observed pricing or 'Not publicly disclosed'",
  "valueProposition": "key differentiation",
  "isPrivateOrSmall": true
}`;

  try {
    const { data } = await callUnifiedLLM(contextParts, system, {
      isJson: true,
      temperature: 0.15,
      maxTokens: 900,
      fast: true,
    });
    return {
      whatTheyDo: data?.whatTheyDo || description || `${company} operating in ${geography}`,
      industryCategory: data?.industryCategory || 'Technology & Services',
      subVertical: data?.subVertical || data?.industryCategory || 'Industry Services',
      businessModel: data?.businessModel || 'Unknown',
      targetCustomer: data?.targetCustomer || 'Target Consumers / Enterprises',
      pricingSummary: data?.pricingSummary || 'Not publicly disclosed',
      valueProposition: data?.valueProposition || '',
      isPrivateOrSmall: secData ? false : Boolean(data?.isPrivateOrSmall ?? true),
    };
  } catch {
    return {
      whatTheyDo: description || `${company} operating in ${geography}`,
      industryCategory: description || company,
      subVertical: description || company,
      businessModel: 'Private / Emerging',
      targetCustomer: 'Primary Segment',
      pricingSummary: 'Not publicly disclosed',
      valueProposition: '',
      isPrivateOrSmall: !secData,
    };
  }
}

/**
 * Researches a single competitor (website crawl + web search + structured breakdown).
 */
export async function researchSingleCompetitor({
  compName,
  compWebsite,
  company,
  entityProfile,
  geography,
}) {
  let siteData = null;
  if (compWebsite) {
    siteData = await fetchWebsiteContent(compWebsite, { maxChars: 4500 });
  }

  const webHits = await searchWebGeneral(`${compName} ${entityProfile.subVertical} ${geography}`, {
    maxResults: 4,
    geography,
  });

  if (!siteData && webHits.length > 0) {
    const candidate = webHits.find(
      (h) =>
        h.url &&
        !h.url.includes('news.google.com') &&
        !h.url.includes('linkedin.com') &&
        !h.url.includes('wikipedia.org')
    );
    if (candidate) {
      siteData = await fetchWebsiteContent(candidate.url, { maxChars: 4000 });
    }
  }

  const citations = [];
  if (siteData) citations.push(siteData.source);
  citations.push(...webHits);

  const evidenceBlock = [
    siteData ? `CRAWLED WEBSITE (${siteData.url}):\n${siteData.text.slice(0, 3200)}` : 'No website crawled.',
    webHits.length
      ? `WEB/NEWS HITS:\n${webHits.map((w) => `- ${w.title} (${w.url}): ${w.snippet}`).join('\n')}`
      : 'No news hits.',
  ].join('\n\n');

  const prompt = `OUR COMPANY: ${company} (${entityProfile.whatTheyDo}; Pricing: ${entityProfile.pricingSummary})
COMPETITOR TO ANALYZE: ${compName} (${compWebsite || siteData?.url || 'website unknown'})
CATEGORY & REGION: ${entityProfile.subVertical} in ${geography}

RETRIEVED EVIDENCE FOR ${compName}:
${evidenceBlock}

Produce a concise factual & strategic breakdown of ${compName} covering:
- Services Offered
- Pricing (exact if found, else clearly marked (Est.) or Not Disclosed)
- Market Positioning
- Marketing Channels & Sales Strategy
- Customer Feedback & Journey Friction (website/app UX)
- SWOT (Strengths, Weaknesses, Opportunities, Threats)
- Direct Comparison & Takeaway for ${company}.`;

  try {
    const { data: text } = await callUnifiedLLM(
      prompt,
      'You are a Senior Competitive Intelligence Analyst. Ground every specific claim in the provided evidence and mark inferred/benchmark details as (Est.).',
      { isJson: false, temperature: 0.2, maxTokens: 1200, fast: true }
    );
    return {
      name: compName,
      website: siteData?.url || compWebsite || '',
      brief: text,
      citations,
    };
  } catch {
    return {
      name: compName,
      website: siteData?.url || compWebsite || '',
      brief: evidenceBlock,
      citations,
    };
  }
}

