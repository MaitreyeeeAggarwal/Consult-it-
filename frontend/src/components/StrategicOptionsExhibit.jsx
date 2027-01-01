import React, { useState } from 'react';
import {
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  ZAxis,
  CartesianGrid,
  ReferenceLine,
  Tooltip as RechartTooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from 'recharts';

const GOLD = '#c8a84b';
const NAVY = '#0b253a';

function DecisionBlock({ decision, CitationText, onSelectCitation }) {
  const alternatives = decision.alternatives || [];
  const scatterData = alternatives.map((alt) => ({
    name: alt.optionName,
    feasibility: alt.feasibilityScore,
    impact: alt.impactScore,
    recommended: alt.recommended,
  }));

  return (
    <div className="space-y-6">
      {/* Recommended Option Banner + Rationale + Assumptions & Reversal Triggers */}
      <div className="rounded-2xl border border-[#c8a84b]/50 bg-[#0b253a] text-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[9px] font-black uppercase tracking-widest text-[#c8a84b]">
              Recommended Strategic Path · {decision.decisionTitle}
            </div>
            <h3 className="text-xl font-serif text-white mt-1">
              {decision.recommendedOptionName}
            </h3>
          </div>
          {decision.citationIds?.length > 0 && (
            <div className="flex gap-1">
              {decision.citationIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectCitation?.(id)}
                  className="px-2 py-0.5 text-[10px] font-bold rounded bg-white/10 text-[#c8a84b] hover:bg-[#c8a84b] hover:text-white transition-colors"
                >
                  [{id}]
                </button>
              ))}
            </div>
          )}
        </div>

        {decision.opportunitySummary && (
          <p className="text-xs text-gray-300 leading-relaxed">
            <strong className="text-white">Context &amp; Opportunity:</strong>{' '}
            <CitationText text={decision.opportunitySummary} onSelectCitation={onSelectCitation} />
          </p>
        )}

        <p className="text-sm text-gray-100 leading-relaxed border-l-2 border-[#c8a84b] pl-3.5">
          <CitationText text={decision.recommendationRationale} onSelectCitation={onSelectCitation} />
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="p-3.5 rounded-xl bg-white/5 border border-white/10">
            <div className="text-[9px] font-black uppercase tracking-widest text-[#c8a84b] mb-2">
              Supporting Assumptions
            </div>
            <ul className="list-disc pl-4 space-y-1.5 text-xs text-gray-200 marker:text-[#c8a84b]">
              {decision.supportingAssumptions?.map((a, i) => (
                <li key={i}>
                  <CitationText text={a} onSelectCitation={onSelectCitation} />
                </li>
              ))}
            </ul>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-400/30">
            <div className="text-[9px] font-black uppercase tracking-widest text-amber-300 mb-2">
              What Evidence Would Change This Recommendation
            </div>
            <ul className="list-disc pl-4 space-y-1.5 text-xs text-amber-100 marker:text-amber-300">
              {decision.reversalTriggers?.map((rt, i) => (
                <li key={i}>
                  <CitationText text={rt} onSelectCitation={onSelectCitation} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Impact vs Feasibility 2x2 Matrix */}
      {scatterData.length > 0 && (
        <div className="border border-gray-100 rounded-xl p-5 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-gray-400">
                Impact vs. Feasibility Evaluation
              </div>
              <div className="text-xs text-gray-500">
                Comparing risk-adjusted strategic payoff (Y) against execution feasibility (X)
              </div>
            </div>
            <div className="flex items-center gap-3 text-[10px] font-semibold">
              <span className="flex items-center gap-1 text-[#8c7233]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#c8a84b] inline-block" /> Recommended
              </span>
              <span className="flex items-center gap-1 text-[#0b253a]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0b253a] inline-block" /> Alternative
              </span>
            </div>
          </div>

          <div className="w-full h-[230px]">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 18, right: 36, bottom: 20, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis
                  type="number"
                  dataKey="feasibility"
                  domain={[0, 10]}
                  tick={{ fontSize: 10, fill: '#9ca3af' }}
                  label={{ value: 'Execution Feasibility (1–10) →', position: 'bottom', fontSize: 10, fill: '#6b7280' }}
                />
                <YAxis
                  type="number"
                  dataKey="impact"
                  domain={[0, 10]}
                  tick={{ fontSize: 10, fill: '#9ca3af' }}
                  label={{ value: 'Strategic Impact (1–10) →', angle: -90, position: 'insideLeft', fontSize: 10, fill: '#6b7280' }}
                />
                <ZAxis range={[140, 180]} />
                <ReferenceLine x={5.5} stroke="#d1d5db" strokeDasharray="4 4" />
                <ReferenceLine y={5.5} stroke="#d1d5db" strokeDasharray="4 4" />
                <RechartTooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const pt = payload[0].payload;
                    return (
                      <div className="bg-white p-2.5 rounded-lg shadow-md border border-gray-100 text-xs">
                        <div className="font-bold text-[#0b253a]">
                          {pt.name} {pt.recommended ? '★' : ''}
                        </div>
                        <div className="text-gray-500">
                          Impact: {pt.impact}/10 · Feasibility: {pt.feasibility}/10
                        </div>
                      </div>
                    );
                  }}
                />
                <Scatter data={scatterData} isAnimationActive={false}>
                  {scatterData.map((pt, idx) => (
                    <Cell key={idx} fill={pt.recommended ? GOLD : NAVY} />
                  ))}
                  <LabelList
                    dataKey="name"
                    position="top"
                    style={{ fontSize: '10px', fontWeight: 600, fill: '#0b253a' }}
                  />
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 pt-2 border-t border-gray-100 text-[10px] text-gray-500">
            <strong>Scoring Rubric (analytical estimates, 1–10):</strong> Impact = expected revenue/margin/moat upside; Feasibility = execution speed, cost &amp; risk. Exact coordinates shown in the comparison table below.
          </p>
        </div>
      )}

      {/* Alternatives Comparison & Cost-Benefit Matrix */}
      <div className="border border-gray-100 rounded-xl bg-white p-4 overflow-x-auto">
        <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
          Strategic Alternatives, Cost-Benefit &amp; Risk Comparison
        </div>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-200 text-left text-[10px] uppercase tracking-wider text-gray-400">
              <th className="py-2.5 pr-3">Strategic Option</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Impact / Feas.</th>
              <th className="py-2.5 px-3">Upside (Benefit)</th>
              <th className="py-2.5 px-3">Cost &amp; Opportunity Cost</th>
              <th className="py-2.5 px-3">Risks &amp; Dependencies</th>
              <th className="py-2.5 pl-3">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {alternatives.map((alt, i) => (
              <tr
                key={i}
                className={`border-b border-gray-100 align-top ${
                  alt.recommended ? 'bg-[#fdfaf3]' : 'hover:bg-gray-50/50'
                }`}
              >
                <td className="py-3 pr-3 min-w-[160px]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-[#0b253a]">{alt.optionName}</span>
                    {alt.recommended && (
                      <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-[#c8a84b] text-white uppercase">
                        Recommended
                      </span>
                    )}
                  </div>
                  {alt.evaluationFocus && (
                    <div className="text-[10px] text-[#8c7233] mt-0.5">{alt.evaluationFocus}</div>
                  )}
                  {alt.summary && (
                    <p className="text-[11px] text-gray-500 mt-1 leading-snug">{alt.summary}</p>
                  )}
                </td>
                <td className="py-3 px-2 whitespace-nowrap">
                  <div className="font-bold text-[#0b253a]">{alt.impactScore}/10 Imp.</div>
                  <div className="text-[11px] text-gray-500">{alt.feasibilityScore}/10 Feas.</div>
                </td>
                <td className="py-3 px-3 text-gray-700 min-w-[150px]">
                  <CitationText text={alt.upside} onSelectCitation={onSelectCitation} />
                  {alt.netBenefitAssessment && (
                    <div className="text-[10px] text-emerald-700 mt-1 font-medium">
                      {alt.netBenefitAssessment}
                    </div>
                  )}
                </td>
                <td className="py-3 px-3 text-gray-700 min-w-[160px]">
                  <div>
                    <strong className="text-[#0b253a]">Cost:</strong>{' '}
                    <CitationText text={alt.costAndInvestment} onSelectCitation={onSelectCitation} />
                  </div>
                  {alt.opportunityCost && (
                    <div className="text-[10px] text-gray-500 mt-1">
                      <strong>Opp. Cost:</strong> {alt.opportunityCost}
                    </div>
                  )}
                </td>
                <td className="py-3 px-3 text-gray-600 min-w-[160px]">
                  <ul className="list-disc pl-3.5 space-y-0.5">
                    {alt.keyRisksAndDependencies?.map((rk, j) => (
                      <li key={j}>{rk}</li>
                    ))}
                  </ul>
                </td>
                <td className="py-3 pl-3 text-[11px] font-medium text-[#0b253a] min-w-[130px]">
                  {alt.verdict}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Recommended Execution Sequence */}
      {decision.executionSequence?.length > 0 && (
        <div className="border border-gray-100 rounded-xl bg-white p-4 space-y-3">
          <div className="text-[10px] font-black uppercase tracking-widest text-gray-400">
            Recommended Execution Sequence &amp; Stage-Gates
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {decision.executionSequence.map((step, i) => (
              <div key={i} className="p-3.5 rounded-xl bg-[#fcfbf9] border border-gray-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10px] font-black uppercase text-[#8c7233]">{step.phase}</span>
                    {step.timeframe && (
                      <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-white border border-gray-200 text-gray-600">
                        {step.timeframe}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-[#0b253a] leading-snug">{step.action}</p>
                  {step.dependencies?.length > 0 && (
                    <p className="text-[10px] text-gray-500 mt-2">
                      <strong>Dependencies:</strong> {step.dependencies.join(', ')}
                    </p>
                  )}
                </div>
                <div className="mt-3 pt-2 border-t border-gray-200 text-[10px] text-gray-600 space-y-0.5">
                  <div><strong>Owner:</strong> {step.owner}</div>
                  {step.gateCriteria && (
                    <div className="text-emerald-800"><strong>Gate:</strong> {step.gateCriteria}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Expected Outcomes & Measurable KPIs */}
      {decision.expectedOutcomesAndKpis?.length > 0 && (
        <div className="border border-gray-100 rounded-xl bg-white p-4 overflow-x-auto">
          <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">
            Expected Outcomes &amp; Measurable Success Criteria (KPIs)
          </div>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-left text-[10px] uppercase text-gray-400">
                <th className="py-2 pr-3">Success KPI</th>
                <th className="py-2 px-3">Baseline</th>
                <th className="py-2 px-3">Target Outcome</th>
                <th className="py-2 px-3">Timeframe</th>
                <th className="py-2 pl-3">Measurement Method</th>
              </tr>
            </thead>
            <tbody>
              {decision.expectedOutcomesAndKpis.map((k, i) => (
                <tr key={i} className="border-b border-gray-100">
                  <td className="py-2.5 pr-3 font-semibold text-[#0b253a]">{k.kpi}</td>
                  <td className="py-2.5 px-3 text-gray-500">{k.baseline}</td>
                  <td className="py-2.5 px-3 font-semibold text-emerald-700">
                    <CitationText text={k.target} onSelectCitation={onSelectCitation} />
                  </td>
                  <td className="py-2.5 px-3 text-gray-600">{k.timeframe}</td>
                  <td className="py-2.5 pl-3 text-gray-500">{k.measurementMethod}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function StrategicOptionsExhibit({
  section,
  CitationText,
  SectionCitationsBar,
  onSelectCitation,
}) {
  const opportunities = section?.opportunitiesIdentified || [];
  const decisions = section?.decisions || [];
  const [activeDecisionIdx, setActiveDecisionIdx] = useState(0);

  const activeDecision = decisions[activeDecisionIdx] || decisions[0];

  return (
    <div className="animate-in space-y-6">
      {/* Opportunity Identification */}
      {opportunities.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-[10px] font-black uppercase tracking-widest text-gray-400">
            Identified Strategic Opportunities
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {opportunities.map((opp, i) => (
              <div key={opp.id || i} className="p-4 rounded-xl border border-gray-200 bg-[#fcfbf9] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0b253a]">{opp.opportunity}</span>
                  <span
                    className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${
                      opp.urgency === 'Immediate'
                        ? 'bg-[#c8a84b] text-white'
                        : 'bg-[#0b253a]/10 text-[#0b253a]'
                    }`}
                  >
                    {opp.urgency}
                  </span>
                </div>
                {opp.evidenceSummary && (
                  <p className="text-[11px] text-gray-600 leading-relaxed">
                    <CitationText text={opp.evidenceSummary} onSelectCitation={onSelectCitation} />
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Decision Selector Tabs when multiple strategic decisions exist */}
      {decisions.length > 1 && (
        <div className="flex flex-wrap gap-2 no-print">
          {decisions.map((d, idx) => (
            <button
              key={d.id || idx}
              type="button"
              onClick={() => setActiveDecisionIdx(idx)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                idx === activeDecisionIdx
                  ? 'bg-[#0b253a] text-white border-[#0b253a]'
                  : 'bg-white text-gray-600 border-gray-200 hover:border-[#c8a84b]'
              }`}
            >
              Decision {idx + 1}: {d.decisionTitle}
            </button>
          ))}
        </div>
      )}

      {activeDecision && (
        <DecisionBlock
          decision={activeDecision}
          CitationText={CitationText}
          onSelectCitation={onSelectCitation}
        />
      )}

      {section.insight && (
        <p className="text-xs text-gray-500 italic border-l-2 border-[#c8a84b] pl-3">
          <CitationText text={section.insight} onSelectCitation={onSelectCitation} />
        </p>
      )}
      <SectionCitationsBar citations={section.citations} onSelectCitation={onSelectCitation} />
    </div>
  );
}
