import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartTooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  ScatterChart,
  Scatter,
  ZAxis,
  ReferenceLine,
  CartesianGrid,
  LabelList,
} from 'recharts';
import { exportReportAsWord, exportReportAsPdf, buildExportFileName } from '../utils/reportExport';
import EvidencePanel, { getConfidenceMeta } from './EvidencePanel';
import StrategicOptionsExhibit from './StrategicOptionsExhibit';
import { apiUrl } from '../config/api';

const GOLD = '#c8a84b';
const NAVY = '#0b253a';
const PIE_PALETTE = ['#c8a84b', '#0b253a', '#4f6d8a', '#9ca3af', '#d4b86a', '#64748b'];

const EvidenceContext = createContext({
  activeSectionClaims: [],
  selectedClaimId: null,
  onSelectClaim: null,
  onSelectCitation: null,
  onInspectMath: null,
});

function ValidatedDatasetBadge({ section }) {
  const ctx = useContext(EvidenceContext);
  if (!section?.validatedChart) return null;
  return (
    <button
      type="button"
      onClick={() => ctx?.onInspectMath?.()}
      title={`Deterministic dataset validated (${(section.calculationModelIds || []).join(', ')})`}
      className="no-print inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-bold uppercase tracking-wider hover:bg-emerald-100 transition-colors"
    >
      <span className="material-symbols-outlined text-[12px]">verified</span>
      Validated Model Dataset
    </button>
  );
}

function normalizeClaimMatch(str = '') {
  return String(str)
    .replace(/\[\d+\]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9.%$+-]+/g, ' ')
    .trim();
}

function findMatchingClaimForText(text, claims = []) {
  if (!text || !Array.isArray(claims) || claims.length === 0) return null;
  const textNorm = normalizeClaimMatch(text);
  if (textNorm.length < 10) return null;
  const textTokens = new Set(textNorm.split(/\s+/).filter((t) => t.length >= 3));
  const textNums = (text.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);

  let bestClaim = null;
  let bestScore = 0;

  for (const claim of claims) {
    const claimNorm = normalizeClaimMatch(claim.claimText);
    if (!claimNorm || claimNorm.length < 10) continue;

    if (textNorm.includes(claimNorm) || claimNorm.includes(textNorm)) {
      const lenRatio = Math.min(textNorm.length, claimNorm.length) / Math.max(textNorm.length, claimNorm.length);
      const score = 0.7 + lenRatio * 0.3;
      if (score > bestScore) {
        bestScore = score;
        bestClaim = claim;
      }
      continue;
    }

    const claimTokens = claimNorm.split(/\s+/).filter((t) => t.length >= 3);
    if (claimTokens.length === 0) continue;
    let hits = 0;
    for (const tok of claimTokens) {
      if (textTokens.has(tok)) hits++;
    }
    const tokenOverlap = hits / Math.min(claimTokens.length, Math.max(1, textTokens.size));
    const claimNums = (claim.claimText.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const numBonus =
      claimNums.length > 0 && claimNums.some((cn) => textNums.includes(cn)) ? 0.2 : 0;

    const score = tokenOverlap + numBonus;
    if (tokenOverlap >= 0.62 && score > bestScore) {
      bestScore = score;
      bestClaim = claim;
    }
  }

  return bestClaim;
}

function ClaimRegion({ matchText, className = '', children }) {
  const ctx = useContext(EvidenceContext);
  const matched = useMemo(
    () => (matchText ? findMatchingClaimForText(matchText, ctx?.activeSectionClaims) : null),
    [matchText, ctx?.activeSectionClaims]
  );

  if (!matched || !ctx?.onSelectClaim) {
    return <div className={className}>{children}</div>;
  }

  const isSelected = ctx.selectedClaimId === matched.id;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => ctx.onSelectClaim(matched.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          ctx.onSelectClaim(matched.id);
        }
      }}
      title="Click to inspect evidence for this metric"
      className={`${className} cursor-pointer transition-all ${
        isSelected ? 'ring-2 ring-[#c8a84b] shadow-sm' : 'hover:ring-1 hover:ring-[#c8a84b]/60'
      }`}
    >
      {children}
    </div>
  );
}

/* ─── Citation & Helper Components ─── */

function renderCitationTokens(segment, onSelectCitation, contextText) {
  const parts = String(segment).split(/(\[\d+\])/g);
  return parts.map((part, idx) => {
    const match = part.match(/^\[(\d+)\]$/);
    if (match) {
      const id = Number(match[1]);
      return (
        <button
          key={idx}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectCitation?.(id, contextText);
          }}
          title={`Inspect evidence for source [${id}]`}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 text-[10px] font-bold rounded bg-[#c8a84b]/15 text-[#8c7233] hover:bg-[#c8a84b] hover:text-white transition-colors align-baseline"
        >
          [{id}]
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CitationText({ text, onSelectCitation }) {
  const ctx = useContext(EvidenceContext);
  if (!text) return null;

  const claims = ctx?.activeSectionClaims || [];
  const effectiveSelectCitation = onSelectCitation || ctx?.onSelectCitation;
  const sentences = claims.length > 0 ? String(text).split(/(?<=[.!?])\s+(?=[A-Z0-9$“"[])/g) : [String(text)];

  return (
    <>
      {sentences.map((sentence, sIdx) => {
        const matchedClaim = claims.length > 0 ? findMatchingClaimForText(sentence, claims) : null;
        const suffix = sIdx < sentences.length - 1 ? ' ' : '';

        if (matchedClaim && ctx?.onSelectClaim) {
          const meta = getConfidenceMeta(matchedClaim.confidence);
          const isSelected = ctx.selectedClaimId === matchedClaim.id;
          return (
            <React.Fragment key={sIdx}>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation();
                  ctx.onSelectClaim(matchedClaim.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    ctx.onSelectClaim(matchedClaim.id);
                  }
                }}
                title={`Audited claim (${meta.label}) — click to inspect evidence`}
                className={`cursor-pointer rounded-xs transition-colors ${meta.underlineClass} ${
                  isSelected ? 'bg-[#c8a84b]/20 ring-1 ring-[#c8a84b]/50 px-0.5' : ''
                }`}
              >
                {renderCitationTokens(sentence, effectiveSelectCitation, sentence)}
                <span
                  className={`inline-flex items-center ml-1 px-1 py-0 text-[9px] font-bold rounded border align-middle ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
              </span>
              {suffix}
            </React.Fragment>
          );
        }

        return (
          <React.Fragment key={sIdx}>
            {renderCitationTokens(sentence, effectiveSelectCitation, sentence)}
            {suffix}
          </React.Fragment>
        );
      })}
    </>
  );
}

function SectionCitationsBar({ citations = [], onSelectCitation }) {
  const ctx = useContext(EvidenceContext);
  const sectionClaims = ctx?.activeSectionClaims || [];
  const hasCitations = Array.isArray(citations) && citations.length > 0;

  if (!hasCitations && sectionClaims.length === 0) return null;

  return (
    <div className="mt-6 pt-4 border-t border-gray-100 space-y-3">
      {sectionClaims.length > 0 && (
        <div className="no-print">
          <div className="text-[10px] uppercase font-bold tracking-widest text-gray-400 mb-2">
            Audited Material Claims in This Exhibit ({sectionClaims.length}) — Click to Inspect Evidence
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sectionClaims.map((claim) => {
              const meta = getConfidenceMeta(claim.confidence);
              const isSelected = ctx?.selectedClaimId === claim.id;
              const shortText =
                claim.claimText.length > 78
                  ? `${claim.claimText.slice(0, 75)}...`
                  : claim.claimText;
              return (
                <button
                  key={claim.id}
                  type="button"
                  onClick={() => ctx?.onSelectClaim?.(claim.id)}
                  title={claim.claimText}
                  className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center gap-2 transition-all ${
                    isSelected
                      ? 'border-[#c8a84b] bg-[#fdfaf3] shadow-xs ring-1 ring-[#c8a84b]/40'
                      : 'border-gray-200 bg-white hover:border-[#c8a84b]/60'
                  }`}
                >
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 ${meta.badgeClass}`}>
                    {meta.label}
                  </span>
                  <span className="text-[#0b253a] line-clamp-1">{shortText}</span>
                  {claim.sourceId && (
                    <span className="text-[9px] font-black text-[#8c7233] flex-shrink-0">
                      [{claim.sourceId}]
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {hasCitations && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold tracking-widest text-gray-400 mr-1">
            Grounded Sources:
          </span>
          {citations.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => (onSelectCitation || ctx?.onSelectCitation)?.(id)}
              className="px-2 py-0.5 text-[10px] font-bold rounded-full border border-[#c8a84b]/40 text-[#8c7233] hover:bg-[#c8a84b] hover:text-white transition-colors"
            >
              Source [{id}]
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HarveyBall({ score = 0 }) {
  const clamped = Math.max(0, Math.min(5, Math.round(Number(score) || 0)));
  // Render a crisp 5-segment Harvey-style meter + visual glyph
  return (
    <span className="inline-flex items-center gap-1" title={`${clamped}/5`}>
      {[1, 2, 3, 4, 5].map((dot) => (
        <span
          key={dot}
          className={`w-2 h-2 rounded-full ${
            dot <= clamped ? 'bg-[#0b253a]' : 'bg-gray-200'
          }`}
        />
      ))}
    </span>
  );
}

/* ─── Institutional Exhibit Renderers ─── */

const renderExecutiveSummary = (section, onSelectCitation) => {
  const hasScqa = section.situation || section.complication || section.question || section.answer;
  return (
    <div className="animate-in space-y-8">
      <div className="flex items-center gap-2">
        <div className="h-[1px] flex-grow bg-gray-100"></div>
        <span className="text-[10px] uppercase font-black text-gray-400 tracking-[0.2em] whitespace-nowrap">
          SCQA Strategic Synthesis
        </span>
        <div className="h-[1px] flex-grow bg-gray-100"></div>
      </div>

      {hasScqa && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {section.situation && (
            <div className="p-4 rounded-xl border border-gray-100 bg-white">
              <div className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
                Situation
              </div>
              <p className="text-xs text-gray-700 leading-relaxed">
                <CitationText text={section.situation} onSelectCitation={onSelectCitation} />
              </p>
            </div>
          )}
          {section.complication && (
            <div className="p-4 rounded-xl border border-amber-100 bg-amber-50/30">
              <div className="text-[9px] font-black uppercase tracking-widest text-amber-700 mb-1.5">
                Complication
              </div>
              <p className="text-xs text-gray-700 leading-relaxed">
                <CitationText text={section.complication} onSelectCitation={onSelectCitation} />
              </p>
            </div>
          )}
          {section.question && (
            <div className="p-4 rounded-xl border border-gray-100 bg-gray-50/70">
              <div className="text-[9px] font-black uppercase tracking-widest text-gray-500 mb-1.5">
                Key Strategic Question
              </div>
              <p className="text-xs font-medium text-[#0b253a] leading-relaxed">
                <CitationText text={section.question} onSelectCitation={onSelectCitation} />
              </p>
            </div>
          )}
          {section.answer && (
            <div className="p-4 rounded-xl border border-[#c8a84b]/40 bg-[#fdfaf3]">
              <div className="text-[9px] font-black uppercase tracking-widest text-[#8c7233] mb-1.5">
                Governing Answer (Pyramid Lead)
              </div>
              <p className="text-xs font-medium text-[#0b253a] leading-relaxed">
                <CitationText text={section.answer} onSelectCitation={onSelectCitation} />
              </p>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-10 items-start">
        <div className="space-y-5">
          {section.pullQuote && (
            <blockquote className="text-xl font-serif italic text-[#0b253a] leading-snug pl-4 border-l-2 border-[#c8a84b]">
              “<CitationText text={section.pullQuote} onSelectCitation={onSelectCitation} />”
            </blockquote>
          )}
          {section.body && (
            <p className="text-sm text-gray-600 leading-relaxed">
              <CitationText text={section.body} onSelectCitation={onSelectCitation} />
            </p>
          )}
        </div>

        <div className="bg-[#fcfbf9] border border-[#f0efeb] rounded-2xl p-6 shadow-sm">
          <label className="text-[9px] font-black uppercase text-[#c8a84b] tracking-widest mb-5 block">
            Headline Financial &amp; Operating Metrics
          </label>
          <div className="grid grid-cols-2 gap-y-6 gap-x-4">
            {section.quickStats?.map((s, i) => (
              <ClaimRegion
                key={i}
                matchText={`${s.label} ${s.value}`}
                className="flex flex-col border-l border-gray-200 pl-3 rounded-r-lg py-1"
              >
                <span className="text-2xl font-serif text-[#0b253a] mb-1">
                  <CitationText text={s.value} onSelectCitation={onSelectCitation} />
                </span>
                <span className="text-[9px] uppercase font-bold text-gray-400 tracking-wider leading-tight">
                  {s.label}
                </span>
              </ClaimRegion>
            ))}
          </div>

          <div className="mt-8 pt-5 border-t border-gray-100 flex items-center justify-between">
            <div className="flex flex-col">
              <span className="text-[9px] uppercase font-black text-gray-400">Analytical Confidence</span>
              <span className="text-[10px] font-bold text-gray-800 uppercase tracking-widest mt-0.5">
                Tier {section.confidence === 'HIGH' ? 'I' : section.confidence === 'MEDIUM' ? 'II' : 'III'}
              </span>
            </div>
            <span
              className={`px-3.5 py-1 rounded-full text-[9px] font-black tracking-widest ${
                section.confidence === 'HIGH'
                  ? 'bg-green-50 text-green-700'
                  : section.confidence === 'MEDIUM'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-red-50 text-red-700'
              }`}
            >
              {section.confidence || 'MEDIUM'}
            </span>
          </div>
        </div>
      </div>

      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderWhyNow = (section, onSelectCitation) => (
  <div className="animate-in space-y-6">
    {(section.catalyst || section.timingAssessment) && (
      <div className="rounded-xl p-6 bg-[#0b253a] text-white">
        <div className="text-[10px] uppercase tracking-widest text-[#c8a84b] font-bold mb-2">
          CORE INFLECTION CATALYST
        </div>
        <p className="text-base font-serif leading-relaxed">
          <CitationText text={section.catalyst} onSelectCitation={onSelectCitation} />
        </p>
        {section.timingAssessment && (
          <p className="text-xs text-gray-300 mt-3 pt-3 border-t border-white/10">
            <strong>Timing Window:</strong>{' '}
            <CitationText text={section.timingAssessment} onSelectCitation={onSelectCitation} />
          </p>
        )}
      </div>
    )}

    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {section.drivers?.map((d, i) => (
        <div key={i} className="border border-gray-100 rounded-xl p-5 bg-white flex flex-col justify-between">
          <div>
            <span className="inline-block text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded bg-[#c8a84b]/15 text-[#8c7233] mb-3">
              {d.category || 'Driver'}
            </span>
            <h4 className="text-sm font-semibold text-[#0b253a] mb-2">{d.title}</h4>
            <p className="text-xs text-gray-600 leading-relaxed">
              <CitationText text={d.evidence} onSelectCitation={onSelectCitation} />
            </p>
          </div>
          {Array.isArray(d.citationIds) && d.citationIds.length > 0 && (
            <div className="mt-4 pt-2 border-t border-gray-50 flex gap-1">
              {d.citationIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectCitation?.(id)}
                  className="text-[10px] font-bold text-[#8c7233] hover:underline"
                >
                  [{id}]
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderMarketSizing = (section, onSelectCitation) => {
  const tiers = [
    { key: 'TAM', data: section.tam, style: 'bg-[#0b253a] text-white' },
    { key: 'SAM', data: section.sam, style: 'bg-[#fcfbf9] border border-[#c8a84b]/40 text-[#0b253a]' },
    { key: 'SOM', data: section.som, style: 'bg-[#f8f8f6] border border-gray-200 text-[#0b253a]' },
  ].filter((t) => t.data?.value);

  const chartData = section.chartData || [];

  return (
    <div className="animate-in space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {tiers.map((t) => (
          <ClaimRegion
            key={t.key}
            matchText={`${t.key} ${t.data.value} ${t.data.description || ''}`}
            className={`rounded-xl p-5 ${t.style}`}
          >
            <div className="text-[10px] font-black uppercase tracking-widest opacity-75 mb-1">
              {t.key}
            </div>
            <div className="text-3xl font-serif mb-2">{t.data.value}</div>
            <p className="text-xs opacity-85 leading-relaxed">
              <CitationText text={t.data.description} onSelectCitation={onSelectCitation} />
            </p>
          </ClaimRegion>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        {chartData.length > 0 && (
          <div className="border border-gray-100 rounded-xl p-5 bg-white">
            <div className="flex justify-between items-center mb-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                Addressable Funnel ({section.unit || '$B'})
              </span>
              {section.cagr && (
                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-green-50 text-green-700">
                  CAGR: {section.cagr}
                </span>
              )}
            </div>
            <div className="w-full h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 24, right: 12, left: -12, bottom: 0 }}>
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#6b7280' }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#9ca3af' }} />
                  <RechartTooltip
                    formatter={(val) => [`${val} ${section.unit || ''}`, 'Market Size']}
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.08)', fontSize: '11px' }}
                  />
                  <Bar dataKey="value" fill={GOLD} radius={[6, 6, 0, 0]} barSize={44} isAnimationActive={false}>
                    <LabelList
                      dataKey="value"
                      position="top"
                      formatter={(val) => `${val}${section.unit ? ` ${section.unit}` : ''}`}
                      style={{ fontSize: '11px', fontWeight: 700, fill: '#0b253a' }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            {/* Supporting Data Table & Conversion Ratios */}
            <table className="w-full mt-3 border-collapse text-[11px] border-t border-gray-100">
              <thead>
                <tr className="text-left text-[9px] uppercase tracking-wider text-gray-400">
                  <th className="py-1.5 pr-2">Tier</th>
                  <th className="py-1.5 pr-2 text-right">Value ({section.unit || '$B'})</th>
                  <th className="py-1.5 text-right">% of Prior Tier</th>
                </tr>
              </thead>
              <tbody>
                {chartData.map((d, idx) => {
                  const prev = idx > 0 ? Number(chartData[idx - 1].value) : null;
                  const pct = prev && prev > 0 ? `${((Number(d.value) / prev) * 100).toFixed(1)}%` : '—';
                  return (
                    <tr key={idx} className="border-t border-gray-50">
                      <td className="py-1 pr-2 font-semibold text-[#0b253a]">{d.label}</td>
                      <td className="py-1 pr-2 text-right font-mono text-gray-700">{d.value}</td>
                      <td className="py-1 text-right text-gray-500">{pct}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="border border-gray-100 rounded-xl p-5 bg-[#fcfbf9]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
              Sizing Methodology &amp; Explicit Assumptions
            </div>
            <ValidatedDatasetBadge section={section} />
          </div>
          {section.methodology && (
            <p className="text-xs text-gray-600 mb-3 leading-relaxed">
              <CitationText text={section.methodology} onSelectCitation={onSelectCitation} />
            </p>
          )}
          {section.assumptions?.length > 0 && (
            <ul className="list-disc pl-4 space-y-2 text-xs text-gray-600 marker:text-[#c8a84b]">
              {section.assumptions.map((a, i) => (
                <li key={i}>
                  <CitationText text={a} onSelectCitation={onSelectCitation} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {section.insight && (
        <p className="text-xs text-gray-500 italic border-l-2 border-[#c8a84b] pl-3">
          <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderBarChart = (section, onSelectCitation) => {
  const data = section.chartData || section.data || section.items || [];
  const description = section.description || section.context || '';
  if (data.length === 0) return renderTextSection(section, onSelectCitation);

  return (
    <div className="border border-gray-100 rounded-xl p-5 bg-white animate-in">
      <div className="flex items-start justify-between gap-3 mb-4">
        {description ? (
          <p className="text-sm text-gray-500">
            <CitationText text={description} onSelectCitation={onSelectCitation} />
          </p>
        ) : (
          <span />
        )}
        <ValidatedDatasetBadge section={section} />
      </div>
      <div className="w-full h-[250px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 24, right: 16, left: -10, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
            <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#6b7280' }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#9ca3af' }} />
            <RechartTooltip
              cursor={{ fill: '#f9fafb' }}
              formatter={(val) => [`${val}${section.unit ? ` ${section.unit}` : ''}`, 'Value']}
              contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 10px rgba(0,0,0,0.08)', fontSize: '11px' }}
            />
            <Bar dataKey="value" fill={GOLD} radius={[5, 5, 0, 0]} barSize={38} isAnimationActive={false}>
              <LabelList
                dataKey="value"
                position="top"
                formatter={(val) => `${val}${section.unit ? ` ${section.unit}` : ''}`}
                style={{ fontSize: '10px', fontWeight: 700, fill: '#0b253a' }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Supporting Data Table (always visible in exports & PDF) */}
      <div className="mt-3 pt-2 border-t border-gray-100 overflow-x-auto">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="text-left text-[9px] uppercase tracking-wider text-gray-400">
              <th className="py-1 pr-3">Period / Category</th>
              <th className="py-1 pr-3 text-right">Value ({section.unit || 'units'})</th>
              <th className="py-1 text-right">Series Type</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d, idx) => (
              <tr key={idx} className="border-t border-gray-50">
                <td className="py-1 pr-3 font-medium text-[#0b253a]">{d.label}</td>
                <td className="py-1 pr-3 text-right font-mono text-gray-700">{d.value}</td>
                <td className="py-1 text-right text-gray-500">
                  {/E$/i.test(String(d.label || '')) ? 'Forecast (Est.)' : 'Historical / Reported'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(section.sourceNote || section.insight) && (
        <div className="mt-4 pt-3 border-t border-gray-100 space-y-1.5">
          {section.insight && (
            <p className="text-xs text-gray-600 italic">
              <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
            </p>
          )}
          {section.sourceNote && (
            <p className="text-[10px] text-gray-400">
              <CitationText text={section.sourceNote} onSelectCitation={onSelectCitation} />
            </p>
          )}
        </div>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderWaterfallChart = (section, onSelectCitation) => {
  const steps = section.steps || [];
  if (steps.length === 0) return renderTextSection(section, onSelectCitation);

  let running = 0;
  const chartData = steps.map((s, idx) => {
    const val = Number(s.value) || 0;
    const kind = s.kind || (idx === 0 ? 'start' : val < 0 ? 'negative' : 'positive');
    let base = 0;
    let delta = Math.abs(val);

    if (kind === 'start' || kind === 'total') {
      base = 0;
      delta = Math.abs(val);
      running = val;
    } else if (val >= 0) {
      base = running;
      delta = val;
      running += val;
    } else {
      running += val;
      base = Math.max(0, running);
      delta = Math.abs(val);
    }

    const fill =
      kind === 'start'
        ? NAVY
        : kind === 'total'
        ? GOLD
        : val >= 0
        ? '#16a34a'
        : '#dc2626';

    return { label: s.label, base, delta, rawValue: val, fill };
  });

  return (
    <div className="border border-gray-100 rounded-xl p-5 bg-white animate-in">
      <div className="flex items-start justify-between gap-3 mb-4">
        {section.description ? (
          <p className="text-sm text-gray-500">
            <CitationText text={section.description} onSelectCitation={onSelectCitation} />
          </p>
        ) : (
          <span />
        )}
        <ValidatedDatasetBadge section={section} />
      </div>
      <div className="w-full h-[250px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 12, right: 16, left: -10, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
            <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#6b7280' }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#9ca3af' }} />
            <RechartTooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div className="bg-white p-2.5 rounded-lg shadow-md border border-gray-100 text-xs">
                    <div className="font-semibold text-[#0b253a]">{d.label}</div>
                    <div className="text-gray-600">
                      {d.rawValue > 0 ? `+${d.rawValue}` : d.rawValue} {section.unit || ''}
                    </div>
                  </div>
                );
              }}
            />
            <Bar dataKey="base" stackId="wf" fill="transparent" />
            <Bar dataKey="delta" stackId="wf" radius={[4, 4, 4, 4]} barSize={38}>
              {chartData.map((entry, idx) => (
                <Cell key={idx} fill={entry.fill} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {section.insight && (
        <p className="text-xs text-gray-600 italic mt-4 pt-3 border-t border-gray-100">
          <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderDonutChart = (section, onSelectCitation) => {
  const data = section.segments || [];
  if (data.length === 0) return renderTextSection(section, onSelectCitation);
  const maxSegment = [...data].sort((a, b) => b.value - a.value)[0];

  return (
    <div className="border border-gray-100 rounded-xl p-5 bg-white animate-in">
      <div className="flex items-start justify-between gap-3 mb-4">
        {section.description ? (
          <p className="text-sm text-gray-500">
            <CitationText text={section.description} onSelectCitation={onSelectCitation} />
          </p>
        ) : (
          <span />
        )}
        <ValidatedDatasetBadge section={section} />
      </div>
      <div className="flex flex-col sm:flex-row items-center gap-8">
        <div className="relative w-44 h-44 flex-shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                innerRadius={60}
                outerRadius={82}
                paddingAngle={4}
                dataKey="value"
                stroke="none"
              >
                {data.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={entry.color || PIE_PALETTE[index % PIE_PALETTE.length]}
                  />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-xl font-bold text-[#0b253a] leading-none">
              {maxSegment?.value ?? 0}%
            </span>
            <span className="text-[8px] uppercase font-bold text-gray-400 tracking-tighter mt-1">
              TOP SHARE
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          {data.map((s, i) => (
            <div key={i} className="flex items-center gap-2.5">
              <span
                className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                style={{ backgroundColor: s.color || PIE_PALETTE[i % PIE_PALETTE.length] }}
              ></span>
              <span className="text-xs text-gray-700 font-medium">
                {s.label}: <strong>{s.value}%</strong>
              </span>
            </div>
          ))}
        </div>
      </div>
      {section.insight && (
        <p className="text-xs text-gray-600 italic mt-6 border-t border-gray-100 pt-3">
          <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderPositioningMatrix = (section, onSelectCitation) => {
  const points = section.points || [];
  if (points.length === 0) return renderTextSection(section, onSelectCitation);
  const q = section.quadrants || {};

  return (
    <div className="border border-gray-100 rounded-xl p-5 bg-white animate-in">
      {section.description && (
        <p className="text-sm text-gray-500 mb-3">
          <CitationText text={section.description} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider text-gray-400 px-8 mb-1">
        <span>{q.topLeft || 'Niche Innovators'}</span>
        <span className="text-[#8c7233]">{q.topRight || 'Category Leaders'}</span>
      </div>
      <div className="w-full h-[270px]">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 16, right: 32, bottom: 20, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
            <XAxis
              type="number"
              dataKey="x"
              domain={[0, 100]}
              tick={{ fontSize: 10, fill: '#9ca3af' }}
              label={{ value: section.xAxisLabel || 'GTM & Execution →', position: 'bottom', fontSize: 10, fill: '#6b7280' }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[0, 100]}
              tick={{ fontSize: 10, fill: '#9ca3af' }}
              label={{ value: section.yAxisLabel || 'Moat Depth →', angle: -90, position: 'insideLeft', fontSize: 10, fill: '#6b7280' }}
            />
            <ZAxis range={[120, 180]} />
            <ReferenceLine x={50} stroke="#d1d5db" strokeDasharray="4 4" />
            <ReferenceLine y={50} stroke="#d1d5db" strokeDasharray="4 4" />
            <RechartTooltip
              cursor={{ strokeDasharray: '3 3' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload;
                return (
                  <div className="bg-white p-2 rounded-lg shadow-md border border-gray-100 text-xs">
                    <div className="font-bold text-[#0b253a]">{pt.name}</div>
                    <div className="text-gray-500">Execution: {pt.x} · Moat: {pt.y}</div>
                  </div>
                );
              }}
            />
            <Scatter data={points} isAnimationActive={false}>
              {points.map((pt, idx) => (
                <Cell key={idx} fill={pt.highlight ? GOLD : NAVY} />
              ))}
              <LabelList dataKey="name" position="top" style={{ fontSize: '10px', fontWeight: 600, fill: '#0b253a' }} />
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider text-gray-400 px-8 mt-1">
        <span>{q.bottomLeft || 'Legacy / Emerging'}</span>
        <span>{q.bottomRight || 'Scale Challengers'}</span>
      </div>
      {/* Supporting Coordinates Table */}
      <table className="w-full mt-3 pt-2 border-collapse text-[11px] border-t border-gray-100">
        <thead>
          <tr className="text-left text-[9px] uppercase tracking-wider text-gray-400">
            <th className="py-1 pr-2">Company</th>
            <th className="py-1 pr-2 text-right">{section.xAxisLabel || 'X-Axis'}</th>
            <th className="py-1 pr-2 text-right">{section.yAxisLabel || 'Y-Axis'}</th>
            <th className="py-1 text-right">Note</th>
          </tr>
        </thead>
        <tbody>
          {points.map((pt, idx) => (
            <tr key={idx} className="border-t border-gray-50">
              <td className="py-1 pr-2 font-semibold text-[#0b253a]">{pt.name}</td>
              <td className="py-1 pr-2 text-right font-mono text-gray-700">{pt.x}</td>
              <td className="py-1 pr-2 text-right font-mono text-gray-700">{pt.y}</td>
              <td className="py-1 text-right text-gray-500">
                {pt.highlight ? 'Target (analytical estimate)' : 'Analytical estimate'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {section.insight && (
        <p className="text-xs text-gray-600 italic mt-4 pt-3 border-t border-gray-100">
          <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderCompetitorTable = (section, onSelectCitation) => (
  <div className="w-full animate-in space-y-5">
    <div className="overflow-x-auto border border-gray-100 rounded-xl bg-white p-4">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {section.columns?.map((col, i) => (
              <th
                key={i}
                className="text-left text-[10px] uppercase font-bold tracking-widest text-gray-400 border-b border-gray-100 pb-3 px-2 font-sans"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows?.map((row, i) => (
            <tr key={i} className="border-b border-gray-50 hover:bg-gray-50/60 transition-colors">
              {row.map((cell, j) => {
                const isStructured = cell && typeof cell === 'object';
                return (
                  <td
                    key={j}
                    className={`py-3.5 px-2 text-xs align-top ${
                      j === 0 ? 'font-semibold text-[#0b253a]' : 'text-gray-600'
                    }`}
                  >
                    {isStructured ? (
                      <div className="flex flex-col gap-1">
                        {cell.score !== undefined && <HarveyBall score={cell.score} />}
                        {cell.label && (
                          <span className="text-[11px] text-gray-600">
                            <CitationText text={cell.label} onSelectCitation={onSelectCitation} />
                          </span>
                        )}
                        {cell.score === undefined && !cell.label && (
                          <div className="space-y-0.5 text-[11px] text-gray-600">
                            {Object.entries(cell).map(([ck, cv]) => (
                              <div key={ck}>
                                <span className="font-semibold text-[#0b253a]">{humanizeKey(ck)}:</span>{' '}
                                <span>{typeof cv === 'object' ? Object.values(cv || {}).join(', ') : String(cv)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      (() => {
                        const parsedCell = tryParseJsonString(cell);
                        if (parsedCell) {
                          return (
                            <div className="space-y-0.5 text-[11px] text-gray-600">
                              {Object.entries(parsedCell).map(([ck, cv]) => (
                                <div key={ck}>
                                  <span className="font-semibold text-[#0b253a]">{humanizeKey(ck)}:</span>{' '}
                                  <span>{typeof cv === 'object' ? Object.values(cv || {}).join(', ') : String(cv)}</span>
                                </div>
                              ))}
                            </div>
                          );
                        }
                        return <CitationText text={String(cell)} onSelectCitation={onSelectCitation} />;
                      })()
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    {section.sevenPowersSummary && (
      <div className="p-4 rounded-xl bg-[#fdfaf3] border border-[#c8a84b]/30">
        <div className="text-[9px] font-black uppercase tracking-widest text-[#8c7233] mb-1">
          7 Powers Structural Moat Synthesis
        </div>
        <p className="text-xs text-gray-700 leading-relaxed">
          <CitationText text={section.sevenPowersSummary} onSelectCitation={onSelectCitation} />
        </p>
      </div>
    )}

    {section.insight && (
      <p className="text-xs text-gray-500 italic">
        <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
      </p>
    )}
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderScenarioTable = (section, onSelectCitation) => (
  <div className="animate-in space-y-5">
    <div className="flex items-start justify-between gap-3">
      {section.description ? (
        <p className="text-sm text-gray-500">
          <CitationText text={section.description} onSelectCitation={onSelectCitation} />
        </p>
      ) : (
        <span />
      )}
      <ValidatedDatasetBadge section={section} />
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {section.scenarios?.map((sc, i) => {
        const lower = (sc.name || '').toLowerCase();
        const badgeStyle = lower.includes('bull')
          ? 'bg-green-50 text-green-700 border-green-200'
          : lower.includes('bear')
          ? 'bg-red-50 text-red-700 border-red-200'
          : 'bg-amber-50 text-amber-800 border-amber-200';

        return (
          <div key={i} className="border border-gray-100 rounded-xl p-5 bg-white flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h4 className="text-sm font-semibold text-[#0b253a]">{sc.name}</h4>
                {sc.probability && (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badgeStyle}`}>
                    {sc.probability}
                  </span>
                )}
              </div>
              {sc.financialOutcome && (
                <div className="p-2.5 rounded-lg bg-[#fcfbf9] border border-gray-100 mb-3">
                  <div className="text-[9px] uppercase font-bold text-gray-400">Implied Outcome</div>
                  <div className="text-xs font-semibold text-[#0b253a] mt-0.5">
                    <CitationText text={sc.financialOutcome} onSelectCitation={onSelectCitation} />
                  </div>
                </div>
              )}
              <ul className="list-disc pl-4 space-y-1.5 text-xs text-gray-600 marker:text-[#c8a84b]">
                {sc.keyDrivers?.map((kd, j) => (
                  <li key={j}>
                    <CitationText text={kd} onSelectCitation={onSelectCitation} />
                  </li>
                ))}
              </ul>
            </div>
            {sc.strategicImplication && (
              <div className="mt-4 pt-3 border-t border-gray-100 text-[11px] text-gray-500">
                <strong className="text-[#0b253a]">Playbook:</strong>{' '}
                <CitationText text={sc.strategicImplication} onSelectCitation={onSelectCitation} />
              </div>
            )}
          </div>
        );
      })}
    </div>

    {section.sensitivityMatrix?.rows?.length > 0 && (
      <div className="border border-gray-100 rounded-xl bg-[#fcfbf9] p-4 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233]">
              2D Sensitivity Analysis ({section.sensitivityMatrix.baseYear} → {section.sensitivityMatrix.targetYear})
            </div>
            <div className="text-[11px] text-gray-500">
              {section.sensitivityMatrix.rowLabel} vs. {section.sensitivityMatrix.colLabel} (Base: {section.sensitivityMatrix.baseValueDisplay})
            </div>
          </div>
        </div>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-200 text-left text-[10px] uppercase text-gray-500">
              <th className="py-2 pr-3">{section.sensitivityMatrix.rowLabel}</th>
              {section.sensitivityMatrix.columns?.map((col, ci) => (
                <th key={ci} className="py-2 px-3 text-right">{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {section.sensitivityMatrix.rows.map((row, ri) => (
              <tr key={ri} className={`border-b border-gray-100 ${ri === 1 ? 'bg-white font-semibold' : ''}`}>
                <td className="py-2 pr-3 text-[#0b253a]">{row.cagrLabel}</td>
                {row.cells?.map((cell, ci) => (
                  <td key={ci} className="py-2 px-3 text-right text-gray-700">
                    <span className="text-[#0b253a] font-semibold">{cell.profit}</span>
                    <span className="text-[10px] text-gray-400 ml-1">Op. Profit</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}

    {section.insight && (
      <p className="text-xs text-gray-500 italic">
        <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
      </p>
    )}
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderInsightCards = (section, onSelectCitation) => (
  <div className="animate-in space-y-4">
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {section.cards?.map((card, i) => (
        <div
          key={i}
          className={`rounded-xl p-5 flex flex-col justify-between transition-transform hover:scale-[1.01] ${
            card.highlighted
              ? 'bg-[#c8a84b] text-white shadow-lg shadow-[#c8a84b]/20'
              : 'bg-[#fcfbf9] border border-gray-200'
          }`}
        >
          <div>
            {card.horizon && (
              <span
                className={`text-[9px] font-black uppercase tracking-widest ${
                  card.highlighted ? 'text-white/80' : 'text-[#8c7233]'
                }`}
              >
                {card.horizon}
              </span>
            )}
            <h4 className={`text-sm font-semibold mt-1 ${card.highlighted ? 'text-white' : 'text-[#0b253a]'}`}>
              {card.title}
            </h4>
            <p className={`text-xs mt-2 leading-relaxed ${card.highlighted ? 'text-white/90' : 'text-gray-600'}`}>
              <CitationText text={card.description} onSelectCitation={onSelectCitation} />
            </p>
          </div>
          <div
            className={`text-[10px] uppercase font-bold tracking-widest mt-6 flex items-center gap-1 ${
              card.highlighted ? 'text-white' : 'text-[#8c7233]'
            }`}
          >
            {card.ctaLabel || 'Strategic Action'} <span className="text-base leading-none">→</span>
          </div>
        </div>
      ))}
    </div>
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderOpportunitiesRisks = (section, onSelectCitation) => (
  <div className="animate-in space-y-4">
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
      <div className="space-y-5">
        <h4 className="text-[10px] uppercase font-bold tracking-widest text-gray-400 border-b border-gray-100 pb-2">
          ASYMMETRIC UPSIDE OPPORTUNITIES
        </h4>
        {section.opportunities?.map((o, i) => (
          <div key={i} className="flex gap-3.5 items-start">
            <div className="w-8 h-8 rounded-lg bg-[#c8a84b]/15 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[#8c7233] text-lg">rocket_launch</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h5 className="text-sm font-semibold text-[#0b253a]">{o.title}</h5>
                {o.impact && (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-green-50 text-green-700">
                    {o.impact}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                <CitationText text={o.description} onSelectCitation={onSelectCitation} />
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-5">
        <h4 className="text-[10px] uppercase font-bold tracking-widest text-gray-400 border-b border-gray-100 pb-2">
          PRE-MORTEM &amp; CRITICAL RISKS
        </h4>
        {section.risks?.map((r, i) => (
          <div key={i} className="flex gap-3.5 items-start">
            <div className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-red-500 text-lg">warning</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h5 className="text-sm font-semibold text-[#0b253a]">{r.title}</h5>
                {r.severity && (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-red-50 text-red-700">
                    {r.severity}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                <CitationText text={r.description} onSelectCitation={onSelectCitation} />
              </p>
              {r.mitigation && (
                <p className="text-[11px] text-gray-500 mt-1">
                  <strong>Mitigation:</strong>{' '}
                  <CitationText text={r.mitigation} onSelectCitation={onSelectCitation} />
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderPersonaCards = (section, onSelectCitation) => (
  <div className="animate-in space-y-4">
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {section.personas?.map((p, i) => (
        <div key={i} className="border border-gray-100 rounded-xl p-5 bg-white hover:border-[#c8a84b]/40 transition-colors">
          <div className="flex justify-between items-start gap-2">
            <h4 className="text-sm font-semibold text-[#0b253a]">{p.name}</h4>
            <span className="text-[10px] font-bold bg-gray-100 rounded-full px-2.5 py-1 text-gray-600 uppercase tracking-tight">
              {p.segment}
            </span>
          </div>
          <div className="mt-4">
            <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">PAIN POINTS</label>
            <ul className="text-xs text-gray-600 mt-1.5 space-y-1.5 list-disc pl-4 marker:text-[#c8a84b]">
              {p.painPoints?.map((pt, j) => (
                <li key={j}>
                  <CitationText text={pt} onSelectCitation={onSelectCitation} />
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 pt-3 border-t border-gray-100 space-y-1">
            <div>
              <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">CORE MOTIVATION</label>
              <p className="text-xs text-[#8c7233] mt-0.5 font-medium">
                <CitationText text={p.motivation} onSelectCitation={onSelectCitation} />
              </p>
            </div>
            {p.willingnessToPay && (
              <p className="text-[11px] text-gray-500">
                <strong>Budget / WTP:</strong> {p.willingnessToPay}
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderStatHighlight = (section, onSelectCitation) => (
  <div className="animate-in space-y-5">
    <div className={`grid gap-4 ${section.stats?.length > 2 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'}`}>
      {section.stats?.map((s, i) => (
        <div key={i} className="bg-[#fcfbf9] rounded-xl p-5 border border-gray-100">
          <span className="text-3xl font-serif text-[#0b253a] tracking-tight">{s.value}</span>
          <div className="flex items-center gap-1.5 mt-2">
            {s.change && (
              <span className={`text-xs font-bold leading-none ${s.trend === 'down' ? 'text-red-500' : 'text-green-600'}`}>
                {s.trend === 'down' ? '↓' : '↑'} {s.change}
              </span>
            )}
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{s.label}</span>
          </div>
        </div>
      ))}
    </div>
    {section.context && (
      <p className="text-xs text-gray-500 italic px-1">
        <CitationText text={section.context} onSelectCitation={onSelectCitation} />
      </p>
    )}
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderCompetitorDeepDives = (section, onSelectCitation) => {
  const competitors = section.competitors || [];
  if (competitors.length === 0) return renderTextSection(section, onSelectCitation);

  return (
    <div className="animate-in space-y-6">
      {section.whitespaceSummary && (
        <div className="p-4 rounded-xl bg-[#0b253a] text-white">
          <div className="text-[9px] font-black uppercase tracking-widest text-[#c8a84b] mb-1">
            Market Whitespace &amp; Competitive Opportunity
          </div>
          <p className="text-xs leading-relaxed text-gray-100">
            <CitationText text={section.whitespaceSummary} onSelectCitation={onSelectCitation} />
          </p>
        </div>
      )}

      <div className="space-y-5">
        {competitors.map((comp, idx) => (
          <div key={idx} className="border border-gray-200 rounded-2xl bg-white overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 bg-[#fcfbf9] border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#0b253a] text-[#c8a84b] text-[11px] font-bold flex items-center justify-center">
                  {idx + 1}
                </span>
                <h4 className="text-base font-serif font-semibold text-[#0b253a]">{comp.name}</h4>
                {comp.website && (
                  <a
                    href={comp.website.startsWith('http') ? comp.website : `https://${comp.website}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-[#8c7233] hover:underline"
                  >
                    {comp.website.replace(/^https?:\/\//, '')} ↗
                  </a>
                )}
              </div>
              {comp.pricing && (
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#c8a84b]/15 text-[#8c7233]">
                  Pricing: {comp.pricing.slice(0, 48)}{comp.pricing.length > 48 ? '...' : ''}
                </span>
              )}
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {comp.servicesOffered && (
                  <div className="p-3 rounded-lg bg-gray-50/70">
                    <div className="text-[9px] font-black uppercase tracking-wider text-gray-400 mb-1">Services Offered</div>
                    <p className="text-gray-700 leading-relaxed"><CitationText text={comp.servicesOffered} onSelectCitation={onSelectCitation} /></p>
                  </div>
                )}
                {comp.pricing && (
                  <div className="p-3 rounded-lg bg-gray-50/70">
                    <div className="text-[9px] font-black uppercase tracking-wider text-gray-400 mb-1">Pricing &amp; Packaging</div>
                    <p className="text-gray-700 leading-relaxed"><CitationText text={comp.pricing} onSelectCitation={onSelectCitation} /></p>
                  </div>
                )}
                {comp.marketPositioning && (
                  <div className="p-3 rounded-lg bg-gray-50/70">
                    <div className="text-[9px] font-black uppercase tracking-wider text-gray-400 mb-1">Market Positioning</div>
                    <p className="text-gray-700 leading-relaxed"><CitationText text={comp.marketPositioning} onSelectCitation={onSelectCitation} /></p>
                  </div>
                )}
                {(comp.marketingChannels || comp.salesStrategy) && (
                  <div className="p-3 rounded-lg bg-gray-50/70">
                    <div className="text-[9px] font-black uppercase tracking-wider text-gray-400 mb-1">Marketing &amp; Sales Motion</div>
                    <p className="text-gray-700 leading-relaxed">
                      <CitationText
                        text={[comp.marketingChannels, comp.salesStrategy].filter(Boolean).join(' · ')}
                        onSelectCitation={onSelectCitation}
                      />
                    </p>
                  </div>
                )}
                {comp.customerFeedback && (
                  <div className="p-3 rounded-lg bg-amber-50/40 border border-amber-100">
                    <div className="text-[9px] font-black uppercase tracking-wider text-amber-800 mb-1">Customer Feedback &amp; Pain Points</div>
                    <p className="text-gray-700 leading-relaxed"><CitationText text={comp.customerFeedback} onSelectCitation={onSelectCitation} /></p>
                  </div>
                )}
                {comp.customerJourney && (
                  <div className="p-3 rounded-lg bg-blue-50/40 border border-blue-100">
                    <div className="text-[9px] font-black uppercase tracking-wider text-blue-900 mb-1">D2C Customer Journey</div>
                    <p className="text-gray-700 leading-relaxed"><CitationText text={comp.customerJourney} onSelectCitation={onSelectCitation} /></p>
                  </div>
                )}
              </div>

              {comp.swot && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-2">
                  {[
                    ['Strengths', comp.swot.strengths, 'bg-green-50/60 text-green-800'],
                    ['Weaknesses', comp.swot.weaknesses, 'bg-red-50/60 text-red-800'],
                    ['Opportunities', comp.swot.opportunities, 'bg-amber-50/60 text-amber-900'],
                    ['Threats', comp.swot.threats, 'bg-gray-100 text-gray-700'],
                  ].map(([label, arr, cls]) => (
                    <div key={label} className={`p-2.5 rounded-lg text-[11px] ${cls}`}>
                      <div className="text-[9px] font-black uppercase tracking-wider mb-1">{label}</div>
                      <ul className="list-disc pl-3.5 space-y-0.5">
                        {(arr || []).slice(0, 3).map((item, k) => (
                          <li key={k}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              {(comp.comparisonVsUs || comp.takeawayForUs) && (
                <div className="p-3.5 rounded-xl bg-[#fdfaf3] border border-[#c8a84b]/40 text-xs space-y-1.5">
                  {comp.comparisonVsUs && (
                    <p className="text-[#0b253a]">
                      <strong className="text-[#8c7233] uppercase text-[10px] tracking-wider mr-1.5">Head-to-Head Comparison:</strong>
                      <CitationText text={comp.comparisonVsUs} onSelectCitation={onSelectCitation} />
                    </p>
                  )}
                  {comp.takeawayForUs && (
                    <p className="text-gray-700">
                      <strong className="text-[#0b253a] uppercase text-[10px] tracking-wider mr-1.5">Takeaway:</strong>
                      <CitationText text={comp.takeawayForUs} onSelectCitation={onSelectCitation} />
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderContentPlan = (section, onSelectCitation) => (
  <div className="animate-in space-y-6">
    {section.brandStoryAndTone && (
      <div className="p-5 rounded-xl bg-[#0b253a] text-white">
        <div className="text-[9px] font-black uppercase tracking-widest text-[#c8a84b] mb-1.5">
          Brand Story &amp; Tone of Voice
        </div>
        <p className="text-xs leading-relaxed text-gray-100">
          <CitationText text={section.brandStoryAndTone} onSelectCitation={onSelectCitation} />
        </p>
      </div>
    )}

    {section.channelAudit?.length > 0 && (
      <div className="border border-gray-100 rounded-xl bg-white p-4 overflow-x-auto">
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
          Channel &amp; Content Audit
        </div>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-100 text-left text-[10px] uppercase text-gray-400">
              <th className="py-2 pr-3">Channel</th>
              <th className="py-2 pr-3">What Works</th>
              <th className="py-2">What Is Missing</th>
            </tr>
          </thead>
          <tbody>
            {section.channelAudit.map((ca, i) => (
              <tr key={i} className="border-b border-gray-50">
                <td className="py-2.5 pr-3 font-semibold text-[#0b253a]">{ca.channel}</td>
                <td className="py-2.5 pr-3 text-gray-600">{ca.whatWorks}</td>
                <td className="py-2.5 text-amber-800">{ca.whatIsMissing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}

    {section.contentPillars?.length > 0 && (
      <div>
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2.5">
          Core Content Pillars
        </div>
        <div className="flex flex-wrap gap-2">
          {section.contentPillars.map((pillar, i) => (
            <span key={i} className="px-3 py-1.5 rounded-lg bg-[#fdfaf3] border border-[#c8a84b]/40 text-xs font-semibold text-[#0b253a]">
              {pillar}
            </span>
          ))}
        </div>
      </div>
    )}

    {section.threeMonthCalendar?.length > 0 && (
      <div className="border border-gray-100 rounded-xl bg-white p-4 overflow-x-auto">
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
          3-Month Content Calendar
        </div>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-100 text-left text-[10px] uppercase text-gray-400">
              <th className="py-2 pr-3">Month</th>
              <th className="py-2 pr-3">Theme</th>
              <th className="py-2 pr-3">Formats</th>
              <th className="py-2 pr-3">Platforms</th>
              <th className="py-2">Cadence</th>
            </tr>
          </thead>
          <tbody>
            {section.threeMonthCalendar.map((row, i) => (
              <tr key={i} className="border-b border-gray-50">
                <td className="py-2.5 pr-3 font-semibold text-[#8c7233]">{row.month}</td>
                <td className="py-2.5 pr-3 font-medium text-[#0b253a]">{row.theme}</td>
                <td className="py-2.5 pr-3 text-gray-600">{row.formats}</td>
                <td className="py-2.5 pr-3 text-gray-600">{row.platforms}</td>
                <td className="py-2.5 text-gray-600">{row.cadence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}

    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {section.influencerTargets?.length > 0 && (
        <div className="p-4 rounded-xl border border-gray-100 bg-white">
          <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233] mb-2">
            Influencer &amp; Creator Collaborations
          </div>
          <ul className="list-disc pl-4 space-y-1.5 text-xs text-gray-600 marker:text-[#c8a84b]">
            {section.influencerTargets.map((inf, i) => {
              if (inf && typeof inf === 'object') {
                const label = inf.handle || inf.name || 'Creator';
                return (
                  <li key={i}>
                    <strong className="text-[#0b253a]">{label}</strong>
                    {inf.platform ? <span className="text-gray-400"> ({inf.platform})</span> : null}
                    {inf.reason || inf.audience ? ` — ${inf.reason || inf.audience}` : ''}
                  </li>
                );
              }
              return <li key={i}>{String(inf)}</li>;
            })}
          </ul>
        </div>
      )}
      {section.repeatBookingIdeas?.length > 0 && (
        <div className="p-4 rounded-xl border border-gray-100 bg-white">
          <div className="text-[10px] font-black uppercase tracking-widest text-[#0b253a] mb-2">
            Repeat-Booking &amp; Referral Hooks
          </div>
          <ul className="list-disc pl-4 space-y-1.5 text-xs text-gray-600 marker:text-[#c8a84b]">
            {section.repeatBookingIdeas.map((idea, i) => {
              if (idea && typeof idea === 'object') {
                const label = idea.idea || idea.title || '';
                const desc = idea.description || idea.impact || '';
                return (
                  <li key={i}>
                    {label ? <strong className="text-[#0b253a]">{label}</strong> : null}
                    {label && desc ? ` — ${desc}` : desc}
                  </li>
                );
              }
              return <li key={i}>{String(idea)}</li>;
            })}
          </ul>
        </div>
      )}
    </div>

    {section.platformPlan && (
      <p className="text-xs text-gray-600 italic border-l-2 border-[#c8a84b] pl-3">
        <strong>Platform Strategy:</strong> <CitationText text={section.platformPlan} onSelectCitation={onSelectCitation} />
      </p>
    )}
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

const renderGtmExpansion = (section, onSelectCitation) => (
  <div className="animate-in space-y-6">
    {section.geographicExpansion?.length > 0 && (
      <div>
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
          Priority Local Neighbourhoods / Sub-Markets
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {section.geographicExpansion.map((geo, i) => (
            <div key={i} className="p-4 rounded-xl border border-gray-200 bg-white space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-[#0b253a]">{geo.area}</h4>
                {geo.competitionLevel && (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-600 uppercase">
                    Comp: {geo.competitionLevel}
                  </span>
                )}
              </div>
              {geo.demandSignal && (
                <p className="text-xs text-gray-600"><strong className="text-[#8c7233]">Demand:</strong> {geo.demandSignal}</p>
              )}
              {geo.entryPlaybook && (
                <p className="text-xs text-gray-700 pt-2 border-t border-gray-100">{geo.entryPlaybook}</p>
              )}
            </div>
          ))}
        </div>
      </div>
    )}

    {section.localAcquisitionChannels?.length > 0 && (
      <div className="border border-gray-100 rounded-xl bg-white p-4">
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
          Local &amp; Community Acquisition Channels
        </div>
        <div className="space-y-3">
          {section.localAcquisitionChannels.map((ch, i) => (
            <div key={i} className="p-4 rounded-lg bg-[#fcfbf9] border border-gray-100 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="text-xs font-semibold text-[#0b253a] min-w-0 flex-1 break-words">{ch.channel}</div>
                {ch.expectedImpact && ch.expectedImpact.length <= 28 && (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-[#c8a84b]/15 text-[#8c7233] uppercase whitespace-nowrap flex-shrink-0">
                    {ch.expectedImpact}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-600 leading-relaxed break-words">
                <CitationText text={ch.tactic} onSelectCitation={onSelectCitation} />
              </p>
              {ch.expectedImpact && ch.expectedImpact.length > 28 && (
                <div className="text-[11px] px-3 py-1.5 rounded-md bg-[#c8a84b]/10 border border-[#c8a84b]/25 text-[#8c7233] leading-snug break-words">
                  <strong className="uppercase text-[9px] tracking-wider mr-1.5">Expected Impact:</strong>
                  {ch.expectedImpact}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    )}

    {section.insight && (
      <p className="text-xs text-gray-500 italic">
        <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
      </p>
    )}
    <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
  </div>
);

function formatAuditStatusLabel(status) {
  const s = String(status || 'NOT_RUN').toUpperCase();
  if (s === 'PASSED') return 'COMPLETED';
  if (s === 'NOT_RUN') return 'NOT RUN';
  return s;
}

function tryParseJsonString(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!(trimmed.startsWith('{') && trimmed.endsWith('}')) && !(trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function humanizeKey(key) {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function renderStructuredFallback(data, onSelectCitation) {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data)) {
    return (
      <div className="space-y-2.5">
        {data.map((item, idx) => (
          <div key={idx} className="p-3 rounded-lg border border-gray-100 bg-gray-50/60 text-xs text-gray-700">
            {item && typeof item === 'object' ? renderStructuredFallback(item, onSelectCitation) : (
              <CitationText text={String(item)} onSelectCitation={onSelectCitation} />
            )}
          </div>
        ))}
      </div>
    );
  }
  const entries = Object.entries(data).filter(
    ([k, v]) => v !== null && v !== undefined && v !== '' && !['type', 'citations'].includes(k)
  );
  if (entries.length === 0) return null;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {entries.map(([k, v]) => (
        <div key={k} className="p-3 rounded-lg border border-gray-100 bg-white text-xs space-y-1">
          <div className="text-[9px] font-black uppercase tracking-wider text-gray-400">
            {humanizeKey(k)}
          </div>
          {Array.isArray(v) ? (
            <ul className="list-disc pl-4 space-y-0.5 text-gray-700">
              {v.map((el, i) => (
                <li key={i}>
                  {el && typeof el === 'object' ? (
                    <span>{el.name || el.label || el.title || Object.values(el).filter((x) => typeof x === 'string' || typeof x === 'number').join(' · ')}</span>
                  ) : (
                    <CitationText text={String(el)} onSelectCitation={onSelectCitation} />
                  )}
                </li>
              ))}
            </ul>
          ) : typeof v === 'object' ? (
            <div className="text-gray-700 space-y-0.5">
              {Object.entries(v).map(([sk, sv]) => (
                <div key={sk}>
                  <span className="font-semibold text-[#0b253a]">{humanizeKey(sk)}:</span>{' '}
                  <span>{typeof sv === 'object' ? Object.values(sv || {}).join(', ') : String(sv)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-gray-700 leading-relaxed">
              <CitationText text={String(v)} onSelectCitation={onSelectCitation} />
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

const renderTextSection = (section, onSelectCitation) => {
  const bodyText = section.body || section.content || section.text || section.analysis || section.description;
  const bullets = section.bulletPoints || section.bullets || section.points || [];
  const parsedBody = tryParseJsonString(bodyText);
  const looksLikeTruncatedJson =
    !parsedBody &&
    typeof bodyText === 'string' &&
    /^\s*\{\s*"type"\s*:/.test(bodyText);

  if (!bodyText && bullets.length === 0) {
    return (
      <div className="p-4 border border-dashed border-gray-200 rounded-lg text-gray-400 text-xs italic">
        No additional details recorded for this section.
      </div>
    );
  }

  return (
    <div className="max-w-3xl animate-in space-y-4">
      {parsedBody ? (
        renderStructuredFallback(parsedBody, onSelectCitation)
      ) : looksLikeTruncatedJson ? (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 text-xs text-amber-900 space-y-1">
          <div className="font-bold uppercase tracking-wider text-[10px]">
            Unformatted Exhibit (Legacy Saved Output)
          </div>
          <p className="leading-relaxed">
            This previously saved exhibit was truncated during schema serialization. Regenerate the report to view the full structured exhibit.
          </p>
        </div>
      ) : bodyText ? (
        <p className="text-sm text-gray-600 leading-relaxed">
          <CitationText text={bodyText} onSelectCitation={onSelectCitation} />
        </p>
      ) : null}
      {bullets.length > 0 && (
        <ul className="list-disc pl-6 space-y-2.5 text-sm text-gray-600 marker:text-[#c8a84b]">
          {bullets.map((p, i) => {
            const parsedItem = tryParseJsonString(p);
            if (parsedItem) {
              return (
                <li key={i} className="list-none -ml-6">
                  {renderStructuredFallback(parsedItem, onSelectCitation)}
                </li>
              );
            }
            return (
              <li key={i}>
                <CitationText text={String(p)} onSelectCitation={onSelectCitation} />
              </li>
            );
          })}
        </ul>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
};

const renderSection = (section, onSelectCitation) => {
  if (!section) return null;
  const { type, data, title } = section;
  const payload = data || section;

  switch (type) {
    case 'executive_summary':   return renderExecutiveSummary(payload, onSelectCitation);
    case 'why_now':             return renderWhyNow(payload, onSelectCitation);
    case 'market_sizing':       return renderMarketSizing(payload, onSelectCitation);
    case 'bar_chart':           return renderBarChart(payload, onSelectCitation);
    case 'waterfall_chart':     return renderWaterfallChart(payload, onSelectCitation);
    case 'donut_chart':         return renderDonutChart(payload, onSelectCitation);
    case 'positioning_matrix':  return renderPositioningMatrix(payload, onSelectCitation);
    case 'competitor_table':    return renderCompetitorTable(payload, onSelectCitation);
    case 'scenario_table':      return renderScenarioTable(payload, onSelectCitation);
    case 'insight_cards':       return renderInsightCards(payload, onSelectCitation);
    case 'opportunities_risks': return renderOpportunitiesRisks(payload, onSelectCitation);
    case 'persona_cards':       return renderPersonaCards(payload, onSelectCitation);
    case 'competitor_deep_dives': return renderCompetitorDeepDives(payload, onSelectCitation);
    case 'content_plan':        return renderContentPlan(payload, onSelectCitation);
    case 'gtm_expansion':       return renderGtmExpansion(payload, onSelectCitation);
    case 'strategic_options':   return (
      <StrategicOptionsExhibit
        section={payload}
        CitationText={CitationText}
        SectionCitationsBar={SectionCitationsBar}
        onSelectCitation={onSelectCitation}
      />
    );
    case 'stat_highlight':      return renderStatHighlight(payload, onSelectCitation);
    case 'text_section':
    default:                    return renderTextSection({ ...payload, title: title || payload.title }, onSelectCitation);
  }
};

function iconForSection(section) {
  switch (section?.type) {
    case 'executive_summary':   return 'view_agenda';
    case 'why_now':             return 'bolt';
    case 'market_sizing':       return 'radar';
    case 'bar_chart':           return 'bar_chart';
    case 'waterfall_chart':     return 'stacked_bar_chart';
    case 'donut_chart':         return 'pie_chart';
    case 'positioning_matrix':  return 'scatter_plot';
    case 'competitor_table':    return 'table_chart';
    case 'scenario_table':      return 'tune';
    case 'opportunities_risks': return 'shield';
    case 'persona_cards':       return 'groups';
    case 'competitor_deep_dives': return 'compare_arrows';
    case 'content_plan':        return 'campaign';
    case 'gtm_expansion':       return 'location_on';
    case 'strategic_options':   return 'alt_route';
    case 'insight_cards':       return 'lightbulb';
    default:                    return 'description';
  }
}

function buildMarkdownExport(report, company, type, geography, reportId, persistenceStatus) {
  const cred = report?.credibility && typeof report.credibility === 'object' ? report.credibility : null;
  const gate = report?.publicationGate || null;
  const lines = [
    `# ConsultIt.`,
    `## ${company} — ${type} (${geography})`,
    `Report ID: ${reportId} | Data Mode: ${report?.meta?.dataMode || 'Grounded Research'}`,
    '',
  ];

  // Research Verification & Status Summary
  if (report?.research_status || report?.audit_status || persistenceStatus || gate) {
    lines.push('## Research Verification & Status Summary');
    lines.push(`- **Research Status:** ${report?.research_status || 'N/A'}`);
    lines.push(`- **Audit Execution:** ${formatAuditStatusLabel(report?.audit_status || cred?.auditStatus || 'NOT_RUN')}`);
    lines.push(`- **Persistence Status:** ${persistenceStatus || report?.persistence_status || 'PENDING'}`);
    if (gate) {
      lines.push(`- **Publication Gate:** ${gate.decision}`);
      if (gate.blockingIssues?.length) lines.push(`- **Blocking Issues:** ${gate.blockingIssues.join('; ')}`);
      if (gate.warnings?.length) lines.push(`- **Warnings:** ${gate.warnings.join('; ')}`);
    }
    if (cred) {
      lines.push(`- **Audit Score:** ${cred.score}% — ${cred.methodologyNote}`);
      lines.push(
        `- **Audit Accounting:** Extracted: ${cred.extractedClaimsCount ?? report?.claims?.length ?? 0} | Verified: ${cred.verifiedCount ?? 0} | Partial: ${cred.partiallySupportedCount ?? 0} | Estimated: ${cred.estimatedCount ?? 0} | Disputed: ${cred.disputedCount ?? 0} | Unsupported: ${cred.unsupportedCount ?? 0} | Unverified (failed batches): ${cred.unverifiedCount ?? 0} | Batches: ${cred.succeededBatches ?? 0}/${cred.totalBatches ?? 0}`
      );
    }
    lines.push('');
  }

  for (const s of report?.sections || []) {
    lines.push(`## ${s.title}`);
    if (s.situation) lines.push(`- **Situation:** ${s.situation}`);
    if (s.complication) lines.push(`- **Complication:** ${s.complication}`);
    if (s.question) lines.push(`- **Question:** ${s.question}`);
    if (s.answer) lines.push(`- **Answer:** ${s.answer}`);
    if (s.catalyst) lines.push(`**Catalyst:** ${s.catalyst}`);
    if (s.body) lines.push(s.body);
    if (Array.isArray(s.competitors)) {
      for (const c of s.competitors) {
        lines.push(`### ${c.name} (${c.website || 'n/a'})`);
        if (c.servicesOffered) lines.push(`- **Services:** ${c.servicesOffered}`);
        if (c.pricing) lines.push(`- **Pricing:** ${c.pricing}`);
        if (c.comparisonVsUs) lines.push(`- **Vs Us:** ${c.comparisonVsUs}`);
        if (c.takeawayForUs) lines.push(`- **Takeaway:** ${c.takeawayForUs}`);
      }
    }
    if (s.brandStoryAndTone) lines.push(`- **Brand Story & Tone:** ${s.brandStoryAndTone}`);
    if (Array.isArray(s.geographicExpansion)) {
      for (const g of s.geographicExpansion) {
        lines.push(`- **${g.area}**: ${g.demandSignal} | ${g.entryPlaybook}`);
      }
    }
    if (Array.isArray(s.localAcquisitionChannels)) {
      for (const ch of s.localAcquisitionChannels) {
        lines.push(`- **${ch.channel}**: ${ch.tactic}${ch.expectedImpact ? ` (Impact: ${ch.expectedImpact})` : ''}`);
      }
    }
    if (Array.isArray(s.decisions)) {
      for (const d of s.decisions) {
        lines.push(`### Decision: ${d.decisionTitle}`);
        lines.push(`- **Recommended Option:** ${d.recommendedOptionName}`);
        lines.push(`- **Rationale:** ${d.recommendationRationale}`);
        if (d.alternatives?.length) {
          lines.push(`- **Alternatives Evaluated:** ${d.alternatives.map((a) => `${a.optionName} (Impact ${a.impactScore}/10, Feasibility ${a.feasibilityScore}/10)`).join('; ')}`);
        }
        if (d.reversalTriggers?.length) {
          lines.push(`- **Reversal Triggers:** ${d.reversalTriggers.join('; ')}`);
        }
      }
    }
    if (s.insight) lines.push(`> **So What:** ${s.insight}`);
    lines.push('');
  }

  if (report?.financialValidation || report?.calculationModels?.length) {
    lines.push('## Financial Validation & Deterministic Calculation Models');
    if (report.financialValidation) {
      const fv = report.financialValidation;
      lines.push(`- **Validation Status:** ${fv.status} (${fv.passedCount}/${fv.totalChecks} checks passed, ${fv.warningCount} warnings, ${fv.failedCount} failed)`);
      if (fv.blockedCalculations?.length) lines.push(`- **Comparability Guards:** ${fv.blockedCalculations.join('; ')}`);
    }
    for (const m of report?.calculationModels || []) {
      lines.push(`- **${m.label || m.metric}** (\`${m.id}\`): \`${m.formula}\` = **${m.result}** (${m.period || 'N/A'})`);
    }
    lines.push('');
  }

  if (report?.claims?.length) {
    lines.push(`## Claim Verification & Evidence Audit (${report.claims.length})`);
    for (const c of report.claims) {
      lines.push(`- **[${String(c.confidence || '').toUpperCase()}]** ${c.claimText}`);
      lines.push(`  - Source: ${c.sourceId ? `[${c.sourceId}]` : 'None'} | Data Date: ${c.dataDate || 'N/A'} | Status: ${c.verificationStatus}`);
      lines.push(`  - Evidence: "${c.exactEvidence || 'None'}"`);
      lines.push(`  - Explanation: ${c.explanation || ''}`);
    }
    lines.push('');
  }

  if (report?.contradictions?.length) {
    lines.push(`## Source Contradictions Detected (${report.contradictions.length})`);
    for (const cf of report.contradictions) {
      lines.push(`- **${cf.topic}** (${cf.severity}): [${cf.sourceA?.sourceId}] "${cf.sourceA?.claimOrValue}" vs [${cf.sourceB?.sourceId}] "${cf.sourceB?.claimOrValue}" — ${cf.resolutionNote}`);
    }
    lines.push('');
  }

  if (report?.sources?.length) {
    lines.push('## Verified Sources');
    for (const src of report.sources) {
      lines.push(`[${src.id}] ${src.title} (${src.tier}) | Pub: ${src.publicationDate || src.date || 'N/A'} | Data: ${src.dataDate || 'N/A'} — ${src.url || src.publisher}`);
    }
  }
  return lines.join('\n');
}

/* ─── Main ReportView ─── */

export default function ReportView({
  report,
  company,
  type,
  geography,
  depth,
  persistenceStatus,
  persistenceError,
  onRetrySave,
  onSignIn,
  onHome,
  onNewReport,
  onViewHistory,
  onPlanInterviews,
}) {
  const sections = report?.sections || [];
  const sources = report?.sources || [];
  const claims = report?.claims || [];
  const contradictions = report?.contradictions || [];

  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedClaimId, setSelectedClaimId] = useState(() => claims[0]?.id || null);
  const [highlightedSourceId, setHighlightedSourceId] = useState(() => claims[0]?.sourceId || null);
  const [matchingClaimIdsForCitation, setMatchingClaimIdsForCitation] = useState([]);
  const [rightTab, setRightTab] = useState('evidence');
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const printRootRef = useRef(null);

  const activeSectionClaims = useMemo(
    () => claims.filter((c) => c.sectionIndex === activeIdx),
    [claims, activeIdx]
  );

  // Keep selected claim aligned when changing exhibits via left sidebar if nothing in that exhibit is selected
  useEffect(() => {
    if (claims.length === 0) return;
    const current = claims.find((c) => c.id === selectedClaimId);
    if (!current || current.sectionIndex !== activeIdx) {
      const firstInExhibit = claims.find((c) => c.sectionIndex === activeIdx);
      if (firstInExhibit) {
        setSelectedClaimId(firstInExhibit.id);
        setHighlightedSourceId(firstInExhibit.sourceId || null);
        setMatchingClaimIdsForCitation([]);
      }
    }
  }, [activeIdx, claims]);

  const stableReportId = useMemo(() => {
    if (report?.reportId) return report.reportId;
    const clean = (company || 'CI').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || 'DOSS';
    return `CI-${clean}-${sections.length}EX`;
  }, [report?.reportId, company, sections.length]);

  const handleSelectClaim = (claimId) => {
    const target = claims.find((c) => c.id === claimId);
    if (!target) return;
    setSelectedClaimId(target.id);
    setHighlightedSourceId(target.sourceId || null);
    setMatchingClaimIdsForCitation([]);
    setRightTab('evidence');
    if (Number.isInteger(target.sectionIndex) && target.sectionIndex !== activeIdx) {
      setActiveIdx(target.sectionIndex);
    }
  };

  const handleSelectCitation = (id, contextText = '') => {
    setHighlightedSourceId(id);
    setRightTab('evidence');

    const mapped = claims.filter(
      (c) => c.sourceId === id || c.supportingSourceIds?.includes(id)
    );
    const inActiveExhibit = mapped.filter((c) => c.sectionIndex === activeIdx);
    const pool = inActiveExhibit.length > 0 ? inActiveExhibit : mapped;

    if (pool.length > 0) {
      let best = pool[0];
      if (contextText) {
        const matched = findMatchingClaimForText(contextText, pool);
        if (matched) best = matched;
      }
      setMatchingClaimIdsForCitation(pool.map((c) => c.id));
      setSelectedClaimId(best.id);
    } else {
      setMatchingClaimIdsForCitation([]);
      setSelectedClaimId(null);
    }
  };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownExport(report, company, type, geography, stableReportId, persistenceStatus);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${buildExportFileName(company, type)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setExportOpen(false);
  };

  const handleDownloadWord = async () => {
    if (exportingWord) return;
    setExportingWord(true);
    try {
      await exportReportAsWord({
        report,
        company,
        type,
        geography,
        reportId: stableReportId,
        persistenceStatus,
        printRootEl: printRootRef.current,
      });
    } finally {
      setExportingWord(false);
      setExportOpen(false);
    }
  };

  const handleDownloadPdf = () => {
    setExportOpen(false);
    setTimeout(() => exportReportAsPdf({ company, type }), 80);
  };

  const handleAskSubmit = async (e) => {
    e.preventDefault();
    const q = chatInput.trim();
    if (!q || chatLoading) return;
    const nextHistory = [...chatMessages, { role: 'user', content: q }];
    setChatMessages(nextHistory);
    setChatInput('');
    setChatLoading(true);
    try {
      const res = await fetch(apiUrl('/api/reports/ask'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report,
          company,
          type,
          geography,
          question: q,
          history: nextHistory,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to answer question');
      setChatMessages([...nextHistory, { role: 'assistant', content: data.answer }]);
    } catch (err) {
      setChatMessages([...nextHistory, { role: 'assistant', content: `Error: ${err.message}` }]);
    } finally {
      setChatLoading(false);
    }
  };

  if (!sections.length) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', gap: '16px' }}>
        <p style={{ color: 'var(--color-text-muted)' }}>No report data available.</p>
        <button className="btn-primary" onClick={onHome}>Return Home</button>
      </div>
    );
  }

  const activeSection = sections[activeIdx] || sections[0];

  return (
    <div className="report-view-layout">
      {/* Top Navbar */}
      <div className="report-top-nav no-print">
        <div style={{ display: 'flex', gap: '32px', alignItems: 'center', overflow: 'hidden' }}>
          <div className="nav-logo" onClick={onHome} style={{ cursor: 'pointer', flexShrink: 0 }}>ConsultIt.</div>
        </div>
        <div className="nav-actions items-center relative">
          {onPlanInterviews && (
            <button
              type="button"
              onClick={onPlanInterviews}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#8c7233] hover:text-[#0b253a] px-2.5 py-1.5 rounded border border-[#c8a84b]/40 bg-[#fdfaf3]"
              title="Open Research Planner & Interview Designer"
            >
              <span className="material-symbols-outlined text-base">psychology</span>
              <span className="hidden sm:inline">Plan Interviews</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setChatOpen((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-[#0b253a] hover:text-[#c8a84b] px-2.5 py-1.5 rounded border border-gray-200"
            title="Ask Analyst Follow-up"
          >
            <span className="material-symbols-outlined text-base">chat_bubble</span>
            <span className="hidden sm:inline">Ask Analyst</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#0b253a] hover:text-[#c8a84b] px-2.5 py-1.5 rounded border border-gray-200 bg-white"
              title="Download Report as PDF, Word, or Markdown"
            >
              <span className="material-symbols-outlined text-base">download</span>
              <span className="hidden sm:inline">Export</span>
              <span className="material-symbols-outlined text-sm">expand_more</span>
            </button>

            {exportOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white shadow-xl border border-gray-200 py-1.5 z-50">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#fdfaf3] flex items-center gap-2.5 text-[#0b253a]"
                >
                  <span className="material-symbols-outlined text-base text-[#8c7233]">picture_as_pdf</span>
                  <div>
                    <div className="font-semibold">Download PDF</div>
                    <div className="text-[10px] text-gray-400">Executive layout &amp; charts</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadWord}
                  disabled={exportingWord}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#fdfaf3] flex items-center gap-2.5 text-[#0b253a] disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base text-[#0b253a]">article</span>
                  <div>
                    <div className="font-semibold">{exportingWord ? 'Preparing Word...' : 'Download Word (.doc)'}</div>
                    <div className="text-[10px] text-gray-400">Styled tables &amp; chart images</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#fdfaf3] flex items-center gap-2.5 text-[#0b253a] border-t border-gray-100 mt-1 pt-2"
                >
                  <span className="material-symbols-outlined text-base text-gray-500">markdown</span>
                  <div>
                    <div className="font-semibold">Download Markdown (.md)</div>
                    <div className="text-[10px] text-gray-400">Plain structured text</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {onNewReport && (
            <button
              type="button"
              onClick={onNewReport}
              className="text-xs font-semibold bg-[#c8a84b] text-white px-3 py-1.5 rounded hover:bg-[#b39540]"
            >
              + New
            </button>
          )}
        </div>
      </div>

      <div className="report-container">
        {/* Left Sidebar */}
        <aside className="report-left-menu no-print">
          <ul className="menu-list">
            <p className="qs-label" style={{ padding: '0 16px', marginBottom: '12px' }}>
              {company?.toUpperCase()} · {sections.length} EXHIBITS
            </p>
            {sections.map((section, i) => {
              const fullTitle = section.title || `Exhibit ${i + 1}`;
              const displayTitle = fullTitle.length > 34 ? `${fullTitle.substring(0, 31)}...` : fullTitle;
              return (
                <li
                  key={i}
                  title={fullTitle}
                  className={`menu-item ${i === activeIdx ? 'active' : ''} truncate overflow-hidden whitespace-nowrap relative`}
                  onClick={() => setActiveIdx(i)}
                >
                  <span className="material-symbols-outlined menu-icon">{iconForSection(section)}</span>
                  <span className="truncate">{displayTitle}</span>
                </li>
              );
            })}
            {onViewHistory && (
              <li className="menu-item mt-4 border-t border-gray-100 pt-4" onClick={onViewHistory}>
                <span className="material-symbols-outlined menu-icon">inventory_2</span>
                MY RESEARCH
              </li>
            )}
          </ul>

          <div className="profile-footer">
            <div className="w-8 h-8 rounded bg-[#0b253a] text-[#c8a84b] flex items-center justify-center font-serif font-bold text-sm">
              C
            </div>
            <div className="profile-info">
              <span className="profile-name">ConsultIt IC Engine</span>
              <span className="profile-role">{report?.meta?.dataMode || 'Web + SEC Grounded'}</span>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="report-main-content">
          {/* Interactive single-exhibit view on screen */}
          <div className="no-print">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-[#8c7233] mb-3">
              <span>{company}</span>
              <span>·</span>
              <span>{type}</span>
              <span>·</span>
              <span>{geography || report?.meta?.geography || 'Global Markets'}</span>
              {depth && (
                <>
                  <span>·</span>
                  <span>{depth.toUpperCase()}</span>
                </>
              )}
            </div>

            {/* 3-Status & Publication Gate Strip */}
            {(report?.research_status || report?.audit_status || persistenceStatus || report?.publicationGate) && (
              <div className="mb-5 p-3 rounded-xl border border-gray-200 bg-[#fcfbf9] space-y-2 no-print">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider">
                  {report?.research_status && (
                    <span
                      className={`px-2 py-0.5 rounded-full border ${
                        report.research_status === 'SUCCESS'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : report.research_status === 'PARTIAL'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      Research: {report.research_status}
                    </span>
                  )}
                  {report?.audit_status && (
                    <span
                      title={
                        report.audit_status === 'PASSED'
                          ? 'All verification batches finished running. See Gate badge for whether the report passed quality requirements.'
                          : 'Audit execution status'
                      }
                      className={`px-2 py-0.5 rounded-full border ${
                        report.audit_status === 'PASSED'
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : report.audit_status === 'PARTIAL'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      Audit: {formatAuditStatusLabel(report.audit_status)}
                    </span>
                  )}
                  {persistenceStatus && (
                    <span
                      className={`px-2 py-0.5 rounded-full border ${
                        persistenceStatus === 'SAVED'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : persistenceStatus === 'PENDING'
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      Save: {persistenceStatus}
                    </span>
                  )}
                  {report?.publicationGate?.decision && (
                    <span
                      className={`px-2 py-0.5 rounded-full border ${
                        report.publicationGate.decision === 'PUBLISH'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : report.publicationGate.decision === 'PUBLISH_WITH_WARNINGS'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-100 text-red-800 border-red-300'
                      }`}
                    >
                      Gate: {report.publicationGate.decision.replace(/_/g, ' ')}
                    </span>
                  )}
                  {persistenceStatus === 'FAILED' && onRetrySave && (
                    <button
                      type="button"
                      onClick={onRetrySave}
                      className="ml-auto px-2.5 py-0.5 rounded-full bg-[#0b253a] text-white text-[10px] font-bold hover:bg-[#c8a84b] transition-colors"
                    >
                      Retry Save
                    </button>
                  )}
                </div>

                {persistenceStatus === 'FAILED' && persistenceError && (
                  <div className="text-[11px] text-red-700 leading-snug space-y-1">
                    <div>
                      <strong>Cloud save failed (separate from quality gate):</strong>{' '}
                      {persistenceError} (preserved in local browser history).
                    </div>
                    {String(persistenceError).toLowerCase().includes('authentication') && onSignIn && (
                      <button
                        type="button"
                        onClick={onSignIn}
                        className="text-[11px] font-bold text-[#0b253a] underline hover:text-[#8c7233]"
                      >
                        Sign in to save this report to your account →
                      </button>
                    )}
                  </div>
                )}

                {report?.publicationGate?.blockingIssues?.length > 0 && (
                  <div className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                    <strong>Publication Gate Blocked:</strong> {report.publicationGate.blockingIssues.join(' · ')}
                  </div>
                )}

                {report?.publicationGate?.warnings?.length > 0 && (
                  <div className="text-[11px] text-amber-800">
                    <strong>Warnings:</strong> {report.publicationGate.warnings.join(' · ')}
                  </div>
                )}
              </div>
            )}

            <div className="mb-8 border-l-4 border-[#c8a84b] bg-[#fdfaf3] px-4 py-3 rounded-r-lg">
              <div className="text-[10px] font-black uppercase tracking-widest text-[#8c7233] mb-1">
                Exhibit {String(activeIdx + 1).padStart(2, '0')} · {String(activeSection.type || 'analysis').replace(/_/g, ' ')}
              </div>
              <h1 className="text-2xl md:text-3xl font-serif font-medium leading-tight max-w-3xl text-[#0b253a]">
                {activeSection.title}
              </h1>
            </div>

            <EvidenceContext.Provider
              value={{
                activeSectionClaims,
                selectedClaimId,
                onSelectClaim: handleSelectClaim,
                onSelectCitation: handleSelectCitation,
                onInspectMath: () => setRightTab('math'),
              }}
            >
              <div>{renderSection(activeSection, handleSelectCitation)}</div>
            </EvidenceContext.Provider>

            <div className="flex justify-between items-center mt-10 pt-6 border-t border-gray-100">
              <button
                type="button"
                disabled={activeIdx === 0}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                className="text-xs font-semibold text-gray-500 hover:text-[#0b253a] disabled:opacity-30"
              >
                ← Previous Exhibit
              </button>
              <span className="text-[11px] text-gray-400">
                Exhibit {activeIdx + 1} of {sections.length}
              </span>
              <button
                type="button"
                disabled={activeIdx >= sections.length - 1}
                onClick={() => setActiveIdx((i) => Math.min(sections.length - 1, i + 1))}
                className="text-xs font-semibold text-[#8c7233] hover:text-[#0b253a] disabled:opacity-30"
              >
                Next Exhibit →
              </button>
            </div>
          </div>

          {/* Full sequential render for Print / PDF & Word chart rasterization */}
          <div ref={printRootRef} className="print-only-sections">
            <div className="flex items-center justify-between bg-[#0b253a] px-4 py-2.5 rounded-md mb-4">
              <span className="font-serif text-lg font-bold text-[#c8a84b]">ConsultIt.</span>
              <span className="text-[10px] uppercase tracking-widest text-gray-200 font-semibold">
                {company} · {type}
              </span>
            </div>
            <div className="mb-6 border-b-2 border-[#0b253a] pb-4 bg-[#fdfaf3] p-4 border-l-4 border-l-[#c8a84b] rounded-r-lg">
              <div className="text-xs uppercase tracking-widest text-[#8c7233] font-bold">
                CONSULTIT INSTITUTIONAL DOSSIER · {geography || 'Global Markets'} · ID: {stableReportId}
              </div>
              <h1 className="text-3xl font-serif text-[#0b253a] mt-1 font-semibold">{company} — {type}</h1>
              <p className="text-xs text-gray-500 mt-1">
                Data Mode: {report?.meta?.dataMode || 'Grounded Research'} · Generated {new Date().toLocaleDateString()}
              </p>
            </div>
            {sections.map((sec, idx) => (
              <div key={idx} data-export-section-idx={idx} className="print-section-break">
                <div className="print-heading-box border-l-4 border-[#c8a84b] bg-[#fdfaf3] px-4 py-2.5 mb-4 rounded-r-md">
                  <div className="text-[9px] font-black uppercase tracking-widest text-[#8c7233]">
                    EXHIBIT {String(idx + 1).padStart(2, '0')} · {String(sec.type || 'analysis').replace(/_/g, ' ')}
                  </div>
                  <h2 className="text-xl font-serif font-semibold text-[#0b253a] mt-0.5 leading-snug">
                    {sec.title}
                  </h2>
                </div>
                {renderSection(sec, handleSelectCitation)}
              </div>
            ))}
            {report?.sources?.length > 0 && (
              <div className="print-section-break">
                <div className="print-heading-box border-l-4 border-[#c8a84b] bg-[#fdfaf3] px-4 py-2.5 mb-3 rounded-r-md">
                  <div className="text-[9px] font-black uppercase tracking-widest text-[#8c7233]">APPENDIX A</div>
                  <h2 className="text-xl font-serif font-semibold text-[#0b253a] mt-0.5">
                    Verified Sources &amp; Citation Registry ({report.sources.length})
                  </h2>
                </div>
                <div className="space-y-2 text-xs text-gray-700">
                  {report.sources.map((s, i) => (
                    <div key={s.id || i}>
                      <strong>[{s.id || i + 1}]</strong> {s.title} ({s.tier || 'Source'})
                      {(s.publicationDate || s.date) ? ` · Pub: ${s.publicationDate || s.date}` : ''}
                      {s.dataDate ? ` · Data: ${s.dataDate}` : ''} — {s.url || s.publisher}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(report?.research_status || report?.audit_status || report?.publicationGate || report?.financialValidation || report?.claims?.length > 0 || report?.contradictions?.length > 0) && (
              <div className="print-section-break space-y-4">
                <div className="print-heading-box border-l-4 border-[#c8a84b] bg-[#fdfaf3] px-4 py-2.5 rounded-r-md">
                  <div className="text-[9px] font-black uppercase tracking-widest text-[#8c7233]">APPENDIX B</div>
                  <h2 className="text-xl font-serif font-semibold text-[#0b253a] mt-0.5">
                    Research Verification, Audit Accounting &amp; Publication Gate
                  </h2>
                </div>

                <div className="grid grid-cols-4 gap-2 text-[10px]">
                  <div className="p-2 rounded border border-gray-200 bg-gray-50">
                    <div className="uppercase font-bold text-gray-400">Research Status</div>
                    <div className="font-bold text-[#0b253a] mt-0.5">{report?.research_status || 'N/A'}</div>
                  </div>
                  <div className="p-2 rounded border border-gray-200 bg-gray-50">
                    <div className="uppercase font-bold text-gray-400">Audit Status</div>
                    <div className="font-bold text-[#0b253a] mt-0.5">{formatAuditStatusLabel(report?.audit_status || report?.credibility?.auditStatus || 'NOT_RUN')}</div>
                  </div>
                  <div className="p-2 rounded border border-gray-200 bg-gray-50">
                    <div className="uppercase font-bold text-gray-400">Save Status</div>
                    <div className="font-bold text-[#0b253a] mt-0.5">{persistenceStatus || report?.persistence_status || 'PENDING'}</div>
                  </div>
                  <div className="p-2 rounded border border-gray-200 bg-gray-50">
                    <div className="uppercase font-bold text-gray-400">Publication Gate</div>
                    <div className="font-bold text-[#0b253a] mt-0.5">{report?.publicationGate?.decision || 'N/A'}</div>
                  </div>
                </div>

                {report?.credibility && typeof report.credibility === 'object' && (
                  <div className="p-3 rounded border border-gray-200 text-xs text-gray-700 space-y-1">
                    <div><strong>Evidence &amp; Citation Score:</strong> {report.credibility.score}% — {report.credibility.methodologyNote}</div>
                    <div className="text-[11px] text-gray-600">
                      Extracted: <strong>{report.credibility.extractedClaimsCount ?? report?.claims?.length ?? 0}</strong> ·
                      Verified: <strong>{report.credibility.verifiedCount ?? 0}</strong> ·
                      Partial: <strong>{report.credibility.partiallySupportedCount ?? 0}</strong> ·
                      Estimated: <strong>{report.credibility.estimatedCount ?? 0}</strong> ·
                      Disputed: <strong>{report.credibility.disputedCount ?? 0}</strong> ·
                      Unsupported: <strong>{report.credibility.unsupportedCount ?? 0}</strong> ·
                      Unverified (failed batch): <strong>{report.credibility.unverifiedCount ?? 0}</strong> ·
                      Batches: <strong>{report.credibility.succeededBatches ?? 0}/{report.credibility.totalBatches ?? 0}</strong>
                    </div>
                  </div>
                )}

                {report?.financialValidation && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#0b253a]">
                      Financial Validation ({report.financialValidation.passedCount}/{report.financialValidation.totalChecks} Checks Passed)
                    </div>
                    <table className="w-full border-collapse text-[10px]">
                      <thead>
                        <tr className="bg-gray-100 text-left">
                          <th className="p-1.5 border border-gray-200">Check</th>
                          <th className="p-1.5 border border-gray-200">Status</th>
                          <th className="p-1.5 border border-gray-200">Detail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(report.financialValidation.checks || []).map((chk) => (
                          <tr key={chk.id}>
                            <td className="p-1.5 border border-gray-200 font-semibold">{chk.name}</td>
                            <td className="p-1.5 border border-gray-200 uppercase font-bold">{chk.status}</td>
                            <td className="p-1.5 border border-gray-200">{chk.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {report?.claims?.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#0b253a]">
                      Claim Verification &amp; Evidence Audit ({report.claims.length})
                    </div>
                    <table className="w-full border-collapse text-[9.5px]">
                      <thead>
                        <tr className="bg-gray-100 text-left">
                          <th className="p-1.5 border border-gray-200">Claim</th>
                          <th className="p-1.5 border border-gray-200">Confidence / Status</th>
                          <th className="p-1.5 border border-gray-200">Source &amp; Date</th>
                          <th className="p-1.5 border border-gray-200">Exact Evidence &amp; Explanation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.claims.map((c) => (
                          <tr key={c.id}>
                            <td className="p-1.5 border border-gray-200 align-top">{c.claimText}</td>
                            <td className="p-1.5 border border-gray-200 align-top font-bold uppercase">
                              {String(c.confidence || '').replace(/_/g, ' ')}
                              <div className="font-normal text-gray-500 normal-case">{c.verificationStatus}</div>
                            </td>
                            <td className="p-1.5 border border-gray-200 align-top">
                              {c.sourceId ? `[${c.sourceId}]` : 'None'}
                              {c.dataDate ? <div className="text-gray-500">{c.dataDate}</div> : null}
                            </td>
                            <td className="p-1.5 border border-gray-200 align-top">
                              <div className="italic">“{c.exactEvidence}”</div>
                              <div className="text-gray-600 mt-0.5">{c.explanation}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {report?.contradictions?.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-orange-800">
                      Source Contradictions Detected ({report.contradictions.length})
                    </div>
                    {report.contradictions.map((cf) => (
                      <div key={cf.id} className="p-2 rounded border border-orange-200 bg-orange-50/40 text-[10px]">
                        <strong>{cf.topic}</strong> ({cf.severity}): [{cf.sourceA?.sourceId}] {cf.sourceA?.claimOrValue} vs. [{cf.sourceB?.sourceId}] {cf.sourceB?.claimOrValue} — {cf.resolutionNote}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="report-bottom-footer">
            <span>CONSULTIT INSTITUTIONAL RESEARCH — GROUNDED ANALYSIS</span>
            <span>REPORT ID: {stableReportId}</span>
          </div>
        </main>

        {/* Right Sidebar: Evidence & Verification Panel */}
        <aside className="report-right-sidebar no-print">
          <EvidencePanel
            credibility={report?.credibility}
            sources={sources}
            claims={claims}
            contradictions={contradictions}
            calculationModels={report?.calculationModels || []}
            financialValidation={report?.financialValidation || null}
            activeSectionIndex={activeIdx}
            selectedClaimId={selectedClaimId}
            highlightedSourceId={highlightedSourceId}
            matchingClaimIdsForCitation={matchingClaimIdsForCitation}
            activeTab={rightTab}
            onTabChange={setRightTab}
            onSelectClaim={handleSelectClaim}
            onSelectSource={(sourceId) => handleSelectCitation(sourceId)}
          />
        </aside>
      </div>

      {/* Interactive Analyst Q&A Drawer */}
      {chatOpen && (
        <div className="fixed bottom-4 right-4 w-96 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden z-50 no-print">
          <div className="bg-[#0b253a] text-white px-4 py-3 flex justify-between items-center">
            <div>
              <div className="text-xs font-bold tracking-wider uppercase text-[#c8a84b]">Analyst Q&amp;A</div>
              <div className="text-[11px] text-gray-300">Grounded in {company} dossier</div>
            </div>
            <button
              type="button"
              onClick={() => setChatOpen(false)}
              className="material-symbols-outlined text-gray-300 hover:text-white text-lg"
            >
              close
            </button>
          </div>
          <div className="p-4 h-72 overflow-y-auto space-y-3 bg-[#fbfaf8] text-xs">
            {chatMessages.length === 0 && (
              <p className="text-gray-400 italic">
                Ask to stress-test assumptions, compare a competitor, or drill into unit economics.
              </p>
            )}
            {chatMessages.map((m, i) => (
              <div
                key={i}
                className={`p-3 rounded-xl leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[#0b253a] text-white ml-6'
                    : 'bg-white border border-gray-200 text-gray-700 mr-4'
                }`}
              >
                <CitationText text={m.content} onSelectCitation={handleSelectCitation} />
              </div>
            ))}
            {chatLoading && <div className="text-gray-400 italic">Synthesizing grounded answer...</div>}
          </div>
          <form onSubmit={handleAskSubmit} className="p-3 border-t border-gray-100 bg-white flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about TAM, moat, Bear case..."
              className="flex-1 text-xs border border-gray-200 rounded-lg px-3 py-2 outline-none focus:border-[#c8a84b]"
            />
            <button
              type="submit"
              disabled={chatLoading}
              className="px-3 py-2 rounded-lg bg-[#c8a84b] text-white text-xs font-bold hover:bg-[#b39540] disabled:opacity-50"
            >
              Ask
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
