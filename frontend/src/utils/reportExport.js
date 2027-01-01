/**
 * Exports the active ConsultIt strategic dossier to:
 *  - Word (.doc) preserving ConsultIt's Navy/Gold/Serif executive design & rasterized charts
 *  - PDF (via browser Print-to-PDF with full sequential exhibits & exact color preservation)
 *  - Markdown (.md)
 */

function sanitizeFilePart(str = '') {
  return String(str)
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildExportFileName(company, type) {
  const cleanCompany = sanitizeFilePart(company) || 'Company';
  const cleanType = sanitizeFilePart(type) || 'Strategic Report';
  return `${cleanCompany} ${cleanType} by ConsultIt`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function svgElementToPngDataUrl(svgEl) {
  try {
    const rect = svgEl.getBoundingClientRect();
    const width = Math.max(480, Math.round(rect.width || Number(svgEl.getAttribute('width')) || 620));
    const height = Math.max(180, Math.round(rect.height || Number(svgEl.getAttribute('height')) || 220));

    const cloned = svgEl.cloneNode(true);
    cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    cloned.setAttribute('width', String(width));
    cloned.setAttribute('height', String(height));

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(cloned);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    const loaded = await new Promise((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });

    if (!loaded) {
      URL.revokeObjectURL(url);
      return null;
    }

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);

    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: Math.min(width, 600),
      height: Math.round((height / width) * Math.min(width, 600)),
    };
  } catch {
    return null;
  }
}

async function collectSectionChartImages(printRootEl) {
  const map = new Map();
  if (!printRootEl) return map;

  const sectionEls = printRootEl.querySelectorAll('[data-export-section-idx]');
  for (const secEl of sectionEls) {
    const idx = Number(secEl.getAttribute('data-export-section-idx'));
    const svg = secEl.querySelector('svg.recharts-surface');
    if (svg) {
      const png = await svgElementToPngDataUrl(svg);
      if (png) map.set(idx, png);
    }
  }
  return map;
}

function renderSectionHtmlForWord(sec, idx, chartImg) {
  const header = `
    <div style="margin-top:22px;margin-bottom:12px;border-left:4px solid #c8a84b;background:#fdfaf3;padding:10px 14px;page-break-after:avoid;page-break-inside:avoid;">
      <div style="font-size:8.5pt;font-weight:bold;color:#8c7233;letter-spacing:1.5px;text-transform:uppercase;">
        EXHIBIT ${String(idx + 1).padStart(2, '0')} · ${escapeHtml(String(sec.type || 'analysis').replace(/_/g, ' '))}
      </div>
      <h2 style="font-family:Georgia,'Newsreader',serif;font-size:15.5pt;color:#0b253a;margin:4px 0 0 0;font-weight:700;">
        ${escapeHtml(sec.title)}
      </h2>
    </div>`;

  let bodyHtml = '';

  if (sec.type === 'executive_summary') {
    bodyHtml += `
      <table style="width:100%;border-collapse:separate;border-spacing:8px;margin-bottom:12px;">
        <tr>
          <td style="width:50%;vertical-align:top;padding:12px;border:1px solid #e5e7eb;background:#ffffff;">
            <div style="font-size:8pt;font-weight:bold;color:#9ca3af;text-transform:uppercase;">Situation</div>
            <div style="font-size:10pt;color:#374151;margin-top:4px;">${escapeHtml(sec.situation)}</div>
          </td>
          <td style="width:50%;vertical-align:top;padding:12px;border:1px solid #fde68a;background:#fffbeb;">
            <div style="font-size:8pt;font-weight:bold;color:#b45309;text-transform:uppercase;">Complication</div>
            <div style="font-size:10pt;color:#374151;margin-top:4px;">${escapeHtml(sec.complication)}</div>
          </td>
        </tr>
        <tr>
          <td style="width:50%;vertical-align:top;padding:12px;border:1px solid #e5e7eb;background:#f9fafb;">
            <div style="font-size:8pt;font-weight:bold;color:#6b7280;text-transform:uppercase;">Key Strategic Question</div>
            <div style="font-size:10pt;color:#0b253a;font-weight:600;margin-top:4px;">${escapeHtml(sec.question)}</div>
          </td>
          <td style="width:50%;vertical-align:top;padding:12px;border:1px solid #c8a84b;background:#fdfaf3;">
            <div style="font-size:8pt;font-weight:bold;color:#8c7233;text-transform:uppercase;">Governing Answer</div>
            <div style="font-size:10pt;color:#0b253a;font-weight:600;margin-top:4px;">${escapeHtml(sec.answer)}</div>
          </td>
        </tr>
      </table>`;
    if (sec.pullQuote) {
      bodyHtml += `<blockquote style="border-left:3px solid #c8a84b;padding-left:12px;margin:12px 0;font-family:Georgia,serif;font-style:italic;font-size:12pt;color:#0b253a;">“${escapeHtml(sec.pullQuote)}”</blockquote>`;
    }
    if (sec.body) {
      bodyHtml += `<p style="font-size:10.5pt;color:#374151;line-height:1.55;">${escapeHtml(sec.body)}</p>`;
    }
    if (sec.quickStats?.length) {
      bodyHtml += `<table style="width:100%;border-collapse:collapse;margin-top:10px;background:#fcfbf9;border:1px solid #e6e2d8;"><tr>`;
      for (const st of sec.quickStats) {
        bodyHtml += `<td style="padding:10px;border-right:1px solid #ece8dc;vertical-align:top;"><div style="font-family:Georgia,serif;font-size:15pt;color:#0b253a;font-weight:bold;">${escapeHtml(st.value)}</div><div style="font-size:8pt;color:#6b7280;text-transform:uppercase;">${escapeHtml(st.label)}</div></td>`;
      }
      bodyHtml += `</tr></table>`;
    }
  } else if (sec.type === 'why_now') {
    if (sec.catalyst) {
      bodyHtml += `<div style="background:#0b253a;color:#ffffff;padding:14px;border-radius:6px;margin-bottom:10px;"><div style="font-size:8pt;font-weight:bold;color:#c8a84b;text-transform:uppercase;">Core Inflection Catalyst</div><div style="font-family:Georgia,serif;font-size:11.5pt;margin-top:4px;">${escapeHtml(sec.catalyst)}</div>${sec.timingAssessment ? `<div style="font-size:9.5pt;color:#d1d5db;margin-top:8px;"><strong>Timing:</strong> ${escapeHtml(sec.timingAssessment)}</div>` : ''}</div>`;
    }
    if (sec.drivers?.length) {
      bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:6px;"><tr>`;
      for (const d of sec.drivers) {
        bodyHtml += `<td style="vertical-align:top;padding:10px;border:1px solid #e5e7eb;background:#ffffff;"><div style="font-size:8pt;font-weight:bold;color:#8c7233;text-transform:uppercase;">${escapeHtml(d.category)}</div><div style="font-size:10.5pt;font-weight:bold;color:#0b253a;margin:4px 0;">${escapeHtml(d.title)}</div><div style="font-size:9.5pt;color:#4b5563;">${escapeHtml(d.evidence)}</div></td>`;
      }
      bodyHtml += `</tr></table>`;
    }
  } else if (sec.type === 'market_sizing') {
    bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr>`;
    for (const [label, obj, bg, fg] of [
      ['TAM', sec.tam, '#0b253a', '#ffffff'],
      ['SAM', sec.sam, '#fdfaf3', '#0b253a'],
      ['SOM', sec.som, '#f8f8f6', '#0b253a'],
    ]) {
      if (!obj?.value) continue;
      bodyHtml += `<td style="width:33%;vertical-align:top;padding:12px;background:${bg};color:${fg};border:1px solid #e5e7eb;"><div style="font-size:8pt;font-weight:bold;text-transform:uppercase;">${label}</div><div style="font-family:Georgia,serif;font-size:18pt;margin:4px 0;">${escapeHtml(obj.value)}</div><div style="font-size:9pt;">${escapeHtml(obj.description)}</div></td>`;
    }
    bodyHtml += `</tr></table>`;
    if (chartImg) {
      bodyHtml += `<div style="margin:10px 0;text-align:center;"><img src="${chartImg.dataUrl}" width="${chartImg.width}" height="${chartImg.height}" /></div>`;
    }
    if (sec.assumptions?.length) {
      bodyHtml += `<div style="padding:10px;background:#fcfbf9;border:1px solid #ece8dc;margin-top:8px;"><div style="font-size:8.5pt;font-weight:bold;color:#8c7233;text-transform:uppercase;">Methodology &amp; Assumptions (${escapeHtml(sec.cagr || '')})</div><ul style="margin:6px 0 0 18px;font-size:9.5pt;color:#4b5563;">${sec.assumptions.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul></div>`;
    }
  } else if (
    sec.type === 'bar_chart' ||
    sec.type === 'waterfall_chart' ||
    sec.type === 'donut_chart' ||
    sec.type === 'positioning_matrix'
  ) {
    if (sec.description) bodyHtml += `<p style="font-size:10pt;color:#4b5563;">${escapeHtml(sec.description)}</p>`;
    if (chartImg) {
      bodyHtml += `<div style="margin:10px 0;padding:8px;border:1px solid #f0efeb;text-align:center;"><img src="${chartImg.dataUrl}" width="${chartImg.width}" height="${chartImg.height}" /></div>`;
    }
    if (sec.segments?.length) {
      bodyHtml += `<ul style="font-size:9.5pt;color:#374151;">${sec.segments.map((s) => `<li><strong>${escapeHtml(s.label)}</strong>: ${s.value}%</li>`).join('')}</ul>`;
    }
  } else if (sec.type === 'competitor_table') {
    bodyHtml += `<table style="width:100%;border-collapse:collapse;font-size:9.5pt;margin-top:6px;"><thead><tr style="background:#0b253a;color:#ffffff;">${(sec.columns || []).map((c) => `<th style="padding:8px;text-align:left;font-size:8.5pt;text-transform:uppercase;">${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>`;
    for (const row of sec.rows || []) {
      bodyHtml += `<tr style="border-bottom:1px solid #e5e7eb;">${row.map((cell, ci) => {
        const val = cell && typeof cell === 'object'
          ? `${cell.score !== undefined ? `${'●'.repeat(cell.score)}${'○'.repeat(Math.max(0, 5 - cell.score))} ` : ''}${cell.label || ''}`
          : String(cell);
        return `<td style="padding:8px;vertical-align:top;${ci === 0 ? 'font-weight:bold;color:#0b253a;' : 'color:#4b5563;'}">${escapeHtml(val)}</td>`;
      }).join('')}</tr>`;
    }
    bodyHtml += `</tbody></table>`;
    if (sec.sevenPowersSummary) {
      bodyHtml += `<div style="margin-top:10px;padding:10px;background:#fdfaf3;border:1px solid #c8a84b;font-size:9.5pt;color:#0b253a;"><strong>7 Powers Moat:</strong> ${escapeHtml(sec.sevenPowersSummary)}</div>`;
    }
  } else if (sec.type === 'competitor_deep_dives') {
    if (sec.whitespaceSummary) {
      bodyHtml += `<div style="padding:12px;background:#0b253a;color:#ffffff;margin-bottom:12px;"><div style="font-size:8pt;font-weight:bold;color:#c8a84b;text-transform:uppercase;">Market Whitespace</div><div style="font-size:10pt;margin-top:4px;">${escapeHtml(sec.whitespaceSummary)}</div></div>`;
    }
    for (const comp of sec.competitors || []) {
      bodyHtml += `
        <div style="border:1px solid #d1d5db;margin-bottom:14px;page-break-inside:avoid;">
          <div style="background:#fcfbf9;padding:8px 12px;border-bottom:1px solid #e5e7eb;">
            <strong style="font-family:Georgia,serif;font-size:12pt;color:#0b253a;">${escapeHtml(comp.name)}</strong>
            ${comp.website ? `<span style="font-size:9pt;color:#8c7233;margin-left:8px;">(${escapeHtml(comp.website)})</span>` : ''}
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:9.5pt;">
            <tr>
              <td style="width:50%;padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>Services:</strong> ${escapeHtml(comp.servicesOffered)}</td>
              <td style="width:50%;padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>Pricing:</strong> ${escapeHtml(comp.pricing)}</td>
            </tr>
            <tr>
              <td style="padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>Positioning:</strong> ${escapeHtml(comp.marketPositioning)}</td>
              <td style="padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>Marketing &amp; Sales:</strong> ${escapeHtml([comp.marketingChannels, comp.salesStrategy].filter(Boolean).join(' · '))}</td>
            </tr>
            <tr>
              <td style="padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>Customer Feedback:</strong> ${escapeHtml(comp.customerFeedback)}</td>
              <td style="padding:8px;border:1px solid #f3f4f6;vertical-align:top;"><strong>D2C Journey:</strong> ${escapeHtml(comp.customerJourney)}</td>
            </tr>
            ${comp.swot ? `
            <tr>
              <td colspan="2" style="padding:8px;border:1px solid #f3f4f6;background:#fafafa;">
                <strong>SWOT:</strong>
                <strong>S:</strong> ${escapeHtml((comp.swot.strengths || []).join('; '))} |
                <strong>W:</strong> ${escapeHtml((comp.swot.weaknesses || []).join('; '))} |
                <strong>O:</strong> ${escapeHtml((comp.swot.opportunities || []).join('; '))} |
                <strong>T:</strong> ${escapeHtml((comp.swot.threats || []).join('; '))}
              </td>
            </tr>` : ''}
            <tr>
              <td colspan="2" style="padding:8px;background:#fdfaf3;border-top:1px solid #c8a84b;">
                <strong style="color:#8c7233;">Vs Us:</strong> ${escapeHtml(comp.comparisonVsUs)}
                ${comp.takeawayForUs ? `<br/><strong style="color:#0b253a;">Takeaway:</strong> ${escapeHtml(comp.takeawayForUs)}` : ''}
              </td>
            </tr>
          </table>
        </div>`;
    }
  } else if (sec.type === 'content_plan') {
    if (sec.brandStoryAndTone) {
      bodyHtml += `<div style="background:#0b253a;color:#ffffff;padding:12px;margin-bottom:10px;"><strong style="color:#c8a84b;">Brand Story &amp; Tone:</strong> ${escapeHtml(sec.brandStoryAndTone)}</div>`;
    }
    if (sec.channelAudit?.length) {
      bodyHtml += `<table style="width:100%;border-collapse:collapse;font-size:9.5pt;margin-bottom:10px;"><thead><tr style="background:#f3f4f6;"><th style="padding:6px;text-align:left;">Channel</th><th style="padding:6px;text-align:left;">What Works</th><th style="padding:6px;text-align:left;">What Is Missing</th></tr></thead><tbody>${sec.channelAudit.map((ca) => `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:6px;font-weight:bold;">${escapeHtml(ca.channel)}</td><td style="padding:6px;">${escapeHtml(ca.whatWorks)}</td><td style="padding:6px;">${escapeHtml(ca.whatIsMissing)}</td></tr>`).join('')}</tbody></table>`;
    }
    if (sec.contentPillars?.length) {
      bodyHtml += `<p style="font-size:10pt;"><strong>Content Pillars:</strong> ${sec.contentPillars.map((p) => escapeHtml(p)).join(' · ')}</p>`;
    }
    if (sec.threeMonthCalendar?.length) {
      bodyHtml += `<table style="width:100%;border-collapse:collapse;font-size:9.5pt;margin:10px 0;"><thead><tr style="background:#0b253a;color:#fff;"><th style="padding:6px;text-align:left;">Month</th><th style="padding:6px;text-align:left;">Theme</th><th style="padding:6px;text-align:left;">Formats</th><th style="padding:6px;text-align:left;">Platforms</th><th style="padding:6px;text-align:left;">Cadence</th></tr></thead><tbody>${sec.threeMonthCalendar.map((r) => `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:6px;font-weight:bold;color:#8c7233;">${escapeHtml(r.month)}</td><td style="padding:6px;">${escapeHtml(r.theme)}</td><td style="padding:6px;">${escapeHtml(r.formats)}</td><td style="padding:6px;">${escapeHtml(r.platforms)}</td><td style="padding:6px;">${escapeHtml(r.cadence)}</td></tr>`).join('')}</tbody></table>`;
    }
    if (sec.influencerTargets?.length) {
      bodyHtml += `<p style="font-size:9.5pt;"><strong>Influencers:</strong> ${sec.influencerTargets.map(escapeHtml).join(', ')}</p>`;
    }
    if (sec.repeatBookingIdeas?.length) {
      bodyHtml += `<p style="font-size:9.5pt;"><strong>Repeat-Booking &amp; Referral Hooks:</strong> ${sec.repeatBookingIdeas.map(escapeHtml).join('; ')}</p>`;
    }
  } else if (sec.type === 'gtm_expansion') {
    if (sec.geographicExpansion?.length) {
      bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:6px;margin-bottom:10px;"><tr>${sec.geographicExpansion.map((g) => `<td style="vertical-align:top;padding:10px;border:1px solid #d1d5db;background:#ffffff;"><strong style="color:#0b253a;">${escapeHtml(g.area)}</strong><div style="font-size:8.5pt;color:#8c7233;">Comp: ${escapeHtml(g.competitionLevel)}</div><div style="font-size:9.5pt;margin-top:4px;">${escapeHtml(g.demandSignal)}</div><div style="font-size:9pt;color:#4b5563;margin-top:4px;">${escapeHtml(g.entryPlaybook)}</div></td>`).join('')}</tr></table>`;
    }
    if (sec.localAcquisitionChannels?.length) {
      bodyHtml += `<ul style="font-size:9.5pt;color:#374151;">${sec.localAcquisitionChannels.map((c) => `<li><strong>${escapeHtml(c.channel)}</strong>: ${escapeHtml(c.tactic)}</li>`).join('')}</ul>`;
    }
  } else if (sec.type === 'persona_cards') {
    bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr>${(sec.personas || []).map((p) => `<td style="vertical-align:top;padding:10px;border:1px solid #e5e7eb;background:#fff;"><strong style="color:#0b253a;">${escapeHtml(p.name)}</strong> <span style="font-size:8.5pt;color:#6b7280;">(${escapeHtml(p.segment)})</span><ul style="font-size:9pt;margin:6px 0 6px 16px;">${(p.painPoints || []).map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}</ul><div style="font-size:9pt;color:#8c7233;"><strong>Motivation:</strong> ${escapeHtml(p.motivation)}</div></td>`).join('')}</tr></table>`;
  } else if (sec.type === 'scenario_table') {
    bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr>${(sec.scenarios || []).map((sc) => `<td style="vertical-align:top;padding:10px;border:1px solid #e5e7eb;background:#fcfbf9;"><strong>${escapeHtml(sc.name)}</strong> (${escapeHtml(sc.probability)})<div style="font-size:9.5pt;color:#0b253a;margin:4px 0;"><strong>${escapeHtml(sc.financialOutcome)}</strong></div><ul style="font-size:9pt;margin-left:16px;">${(sc.keyDrivers || []).map((kd) => `<li>${escapeHtml(kd)}</li>`).join('')}</ul></td>`).join('')}</tr></table>`;
  } else if (sec.type === 'opportunities_risks') {
    bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr><td style="width:50%;vertical-align:top;padding:10px;border:1px solid #e5e7eb;"><strong style="color:#8c7233;">OPPORTUNITIES</strong><ul style="font-size:9.5pt;margin-left:16px;">${(sec.opportunities || []).map((o) => `<li><strong>${escapeHtml(o.title)}</strong>: ${escapeHtml(o.description)}</li>`).join('')}</ul></td><td style="width:50%;vertical-align:top;padding:10px;border:1px solid #fecaca;"><strong style="color:#b91c1c;">RISKS</strong><ul style="font-size:9.5pt;margin-left:16px;">${(sec.risks || []).map((r) => `<li><strong>${escapeHtml(r.title)}</strong>: ${escapeHtml(r.description)}</li>`).join('')}</ul></td></tr></table>`;
  } else if (sec.type === 'strategic_options') {
    for (const d of sec.decisions || []) {
      bodyHtml += `
        <div style="margin-bottom:14px;border:1px solid #0b253a;padding:12px;">
          <div style="background:#0b253a;color:#ffffff;padding:10px;margin-bottom:10px;">
            <div style="font-size:8pt;color:#c8a84b;font-weight:bold;text-transform:uppercase;">Recommended Strategy · ${escapeHtml(d.decisionTitle)}</div>
            <div style="font-family:Georgia,serif;font-size:13pt;margin-top:2px;">${escapeHtml(d.recommendedOptionName)}</div>
            <div style="font-size:9.5pt;color:#e5e7eb;margin-top:6px;">${escapeHtml(d.recommendationRationale)}</div>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:8.5pt;margin-bottom:8px;">
            <thead><tr style="background:#f3f4f6;"><th style="padding:6px;text-align:left;">Option</th><th style="padding:6px;text-align:left;">Impact / Feas.</th><th style="padding:6px;text-align:left;">Upside</th><th style="padding:6px;text-align:left;">Cost &amp; Opp. Cost</th><th style="padding:6px;text-align:left;">Risks &amp; Verdict</th></tr></thead>
            <tbody>${(d.alternatives || []).map((a) => `<tr style="border-bottom:1px solid #e5e7eb;${a.recommended ? 'background:#fdfaf3;' : ''}"><td style="padding:6px;font-weight:bold;">${escapeHtml(a.optionName)}${a.recommended ? ' (Recommended)' : ''}</td><td style="padding:6px;">${a.impactScore}/10 · ${a.feasibilityScore}/10</td><td style="padding:6px;">${escapeHtml(a.upside)}</td><td style="padding:6px;">${escapeHtml(a.costAndInvestment)}<br/><em>Opp: ${escapeHtml(a.opportunityCost)}</em></td><td style="padding:6px;">${escapeHtml((a.keyRisksAndDependencies || []).join('; '))}<br/><strong>${escapeHtml(a.verdict)}</strong></td></tr>`).join('')}</tbody>
          </table>
          <p style="font-size:9pt;"><strong>Supporting Assumptions:</strong> ${escapeHtml((d.supportingAssumptions || []).join('; '))}</p>
          <p style="font-size:9pt;"><strong>What Would Change Recommendation:</strong> ${escapeHtml((d.reversalTriggers || []).join('; '))}</p>
          <p style="font-size:9pt;"><strong>Execution Sequence:</strong> ${(d.executionSequence || []).map((st) => `${escapeHtml(st.phase)} (${escapeHtml(st.timeframe)}): ${escapeHtml(st.action)}`).join(' → ')}</p>
          <p style="font-size:9pt;"><strong>Success KPIs:</strong> ${(d.expectedOutcomesAndKpis || []).map((k) => `${escapeHtml(k.kpi)}: ${escapeHtml(k.target)} (${escapeHtml(k.timeframe)})`).join(' | ')}</p>
        </div>`;
    }
  } else if (sec.type === 'insight_cards') {
    bodyHtml += `<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr>${(sec.cards || []).map((c) => `<td style="vertical-align:top;padding:12px;background:${c.highlighted ? '#c8a84b' : '#fcfbf9'};color:${c.highlighted ? '#ffffff' : '#0b253a'};border:1px solid #e5e7eb;"><strong>${escapeHtml(c.title)}</strong><p style="font-size:9.5pt;margin-top:4px;">${escapeHtml(c.description)}</p></td>`).join('')}</tr></table>`;
  } else {
    const body = sec.body || sec.content || sec.text || '';
    const bullets = sec.bulletPoints || sec.bullets || [];
    if (body) bodyHtml += `<p style="font-size:10pt;color:#374151;line-height:1.5;">${escapeHtml(body)}</p>`;
    if (bullets.length) bodyHtml += `<ul style="font-size:9.5pt;color:#374151;margin-left:18px;">${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`;
  }

  if (sec.insight) {
    bodyHtml += `<p style="font-size:9.5pt;font-style:italic;color:#4b5563;border-left:2px solid #c8a84b;padding-left:8px;margin-top:8px;">${escapeHtml(sec.insight)}</p>`;
  }

  return `${header}${bodyHtml}`;
}

export async function exportReportAsWord({ report, company, type, geography, reportId, persistenceStatus, printRootEl }) {
  const chartImages = await collectSectionChartImages(printRootEl);
  const sectionsHtml = (report?.sections || [])
    .map((sec, idx) => renderSectionHtmlForWord(sec, idx, chartImages.get(idx)))
    .join('\n');

  const cred = report?.credibility && typeof report.credibility === 'object' ? report.credibility : null;
  const credScore = cred ? cred.score : report?.credibility || 85;
  const credNote = cred ? cred.methodologyNote : '';
  const gate = report?.publicationGate || null;
  const fv = report?.financialValidation || null;

  const verificationSummaryHtml = `
    <div style="margin-top:24px;border-top:2px solid #0b253a;padding-top:12px;">
      <h2 style="font-family:Georgia,serif;font-size:14pt;color:#0b253a;margin-bottom:8px;">Research Verification, Statuses &amp; Publication Gate</h2>
      <table style="width:100%;border-collapse:collapse;font-size:9pt;margin-bottom:10px;">
        <tr>
          <td style="padding:8px;border:1px solid #d1d5db;background:#f9fafb;width:25%;"><strong>Research Status</strong><br/>${escapeHtml(report?.research_status || 'N/A')}</td>
          <td style="padding:8px;border:1px solid #d1d5db;background:#f9fafb;width:25%;"><strong>Audit Execution</strong><br/>${escapeHtml((report?.audit_status || cred?.auditStatus) === 'PASSED' ? 'COMPLETED' : (report?.audit_status || cred?.auditStatus || 'NOT_RUN'))}</td>
          <td style="padding:8px;border:1px solid #d1d5db;background:#f9fafb;width:25%;"><strong>Save Status</strong><br/>${escapeHtml(persistenceStatus || report?.persistence_status || 'PENDING')}</td>
          <td style="padding:8px;border:1px solid #d1d5db;background:#f9fafb;width:25%;"><strong>Publication Gate</strong><br/>${escapeHtml(gate?.decision || 'N/A')}</td>
        </tr>
      </table>
      ${gate?.blockingIssues?.length ? `<p style="font-size:9pt;color:#991b1b;background:#fef2f2;padding:8px;border:1px solid #fecaca;"><strong>Blocking Issues:</strong> ${escapeHtml(gate.blockingIssues.join(' · '))}</p>` : ''}
      ${gate?.warnings?.length ? `<p style="font-size:9pt;color:#92400e;background:#fffbeb;padding:8px;border:1px solid #fde68a;"><strong>Warnings:</strong> ${escapeHtml(gate.warnings.join(' · '))}</p>` : ''}
      ${cred ? `<p style="font-size:9pt;color:#374151;"><strong>Audit Score: ${credScore}%</strong> — ${escapeHtml(credNote)}<br/>
        Extracted: <strong>${cred.extractedClaimsCount ?? (report?.claims || []).length}</strong> |
        Verified: <strong>${cred.verifiedCount ?? 0}</strong> |
        Partial: <strong>${cred.partiallySupportedCount ?? 0}</strong> |
        Estimated: <strong>${cred.estimatedCount ?? 0}</strong> |
        Disputed: <strong>${cred.disputedCount ?? 0}</strong> |
        Unsupported: <strong>${cred.unsupportedCount ?? 0}</strong> |
        Unverified (failed batch): <strong>${cred.unverifiedCount ?? 0}</strong> |
        Batches: <strong>${cred.succeededBatches ?? 0}/${cred.totalBatches ?? 0}</strong>
      </p>` : ''}
    </div>`;

  const financialValidationHtml = fv || (report?.calculationModels || []).length
    ? `<div style="margin-top:20px;">
        <h3 style="font-family:Georgia,serif;font-size:12pt;color:#0b253a;">Financial Validation &amp; Deterministic Calculation Models</h3>
        ${fv ? `<p style="font-size:9pt;color:#374151;">Status: <strong>${escapeHtml(fv.status)}</strong> (${fv.passedCount}/${fv.totalChecks} passed, ${fv.warningCount} warnings, ${fv.failedCount} failed)${fv.blockedCalculations?.length ? `<br/><strong>Comparability Guards:</strong> ${escapeHtml(fv.blockedCalculations.join(' · '))}` : ''}</p>` : ''}
        ${(fv?.checks || []).length ? `<table style="width:100%;border-collapse:collapse;font-size:8.5pt;margin-bottom:10px;">
          <thead><tr style="background:#f3f4f6;"><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Check</th><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Status</th><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Detail</th></tr></thead>
          <tbody>${fv.checks.map((chk) => `<tr><td style="padding:5px;border:1px solid #e5e7eb;font-weight:bold;">${escapeHtml(chk.name)}</td><td style="padding:5px;border:1px solid #e5e7eb;text-transform:uppercase;">${escapeHtml(chk.status)}</td><td style="padding:5px;border:1px solid #e5e7eb;">${escapeHtml(chk.detail)}</td></tr>`).join('')}</tbody>
        </table>` : ''}
        ${(report?.calculationModels || []).length ? `<table style="width:100%;border-collapse:collapse;font-size:8.5pt;">
          <thead><tr style="background:#f3f4f6;"><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Model</th><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Formula</th><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Result</th><th style="padding:5px;text-align:left;border:1px solid #e5e7eb;">Period / Sources</th></tr></thead>
          <tbody>${report.calculationModels.map((m) => `<tr><td style="padding:5px;border:1px solid #e5e7eb;font-weight:bold;">${escapeHtml(m.label || m.metric)}</td><td style="padding:5px;border:1px solid #e5e7eb;font-family:Consolas,monospace;">${escapeHtml(m.formula)}</td><td style="padding:5px;border:1px solid #e5e7eb;font-weight:bold;">${escapeHtml(m.result)}</td><td style="padding:5px;border:1px solid #e5e7eb;">${escapeHtml(m.period || 'N/A')} ${(m.sourceIds || []).map((id) => `[${id}]`).join(' ')}</td></tr>`).join('')}</tbody>
        </table>` : ''}
      </div>`
    : '';

  const contradictionsHtml = (report?.contradictions || []).length
    ? `<div style="margin-top:20px;">
        <h3 style="font-family:Georgia,serif;font-size:12pt;color:#9a3412;">Source Contradictions Detected (${report.contradictions.length})</h3>
        <table style="width:100%;border-collapse:collapse;font-size:8.5pt;">
          <thead><tr style="background:#fff7ed;"><th style="padding:5px;text-align:left;border:1px solid #fed7aa;">Topic</th><th style="padding:5px;text-align:left;border:1px solid #fed7aa;">Source A</th><th style="padding:5px;text-align:left;border:1px solid #fed7aa;">Source B</th><th style="padding:5px;text-align:left;border:1px solid #fed7aa;">Resolution Note</th></tr></thead>
          <tbody>${report.contradictions.map((cf) => `<tr><td style="padding:5px;border:1px solid #fed7aa;font-weight:bold;">${escapeHtml(cf.topic)} (${escapeHtml(cf.severity)})</td><td style="padding:5px;border:1px solid #fed7aa;">[${cf.sourceA?.sourceId}] ${escapeHtml(cf.sourceA?.claimOrValue)}</td><td style="padding:5px;border:1px solid #fed7aa;">[${cf.sourceB?.sourceId}] ${escapeHtml(cf.sourceB?.claimOrValue)}</td><td style="padding:5px;border:1px solid #fed7aa;">${escapeHtml(cf.resolutionNote)}</td></tr>`).join('')}</tbody>
        </table>
      </div>`
    : '';

  const claimsHtml = (report?.claims || []).length
    ? `<div style="margin-top:24px;border-top:2px solid #0b253a;padding-top:12px;">
        <h2 style="font-family:Georgia,serif;font-size:14pt;color:#0b253a;">Claim Verification &amp; Evidence Audit (${report.claims.length})</h2>
        <table style="width:100%;border-collapse:collapse;font-size:8.5pt;">
          <thead>
            <tr style="background:#f3f4f6;">
              <th style="padding:6px;text-align:left;border:1px solid #e5e7eb;">Claim</th>
              <th style="padding:6px;text-align:left;border:1px solid #e5e7eb;">Confidence / Status</th>
              <th style="padding:6px;text-align:left;border:1px solid #e5e7eb;">Source &amp; Dates</th>
              <th style="padding:6px;text-align:left;border:1px solid #e5e7eb;">Exact Evidence &amp; Explanation</th>
            </tr>
          </thead>
          <tbody>
            ${report.claims
              .map(
                (c) =>
                  `<tr>
                    <td style="padding:6px;vertical-align:top;border:1px solid #e5e7eb;">${escapeHtml(c.claimText)}</td>
                    <td style="padding:6px;vertical-align:top;border:1px solid #e5e7eb;font-weight:bold;">${escapeHtml(String(c.confidence || '').replace(/_/g, ' ').toUpperCase())}<br/><span style="font-weight:normal;color:#6b7280;">${escapeHtml(c.verificationStatus || '')}</span></td>
                    <td style="padding:6px;vertical-align:top;border:1px solid #e5e7eb;">${c.sourceId ? `[${c.sourceId}]` : 'None'}${c.dataDate ? `<br/>Data: ${escapeHtml(c.dataDate)}` : ''}</td>
                    <td style="padding:6px;vertical-align:top;border:1px solid #e5e7eb;"><em>${escapeHtml(c.exactEvidence)}</em><br/>${escapeHtml(c.explanation)}</td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : '';

  const sourcesHtml = (report?.sources || []).length
    ? `<div style="margin-top:28px;border-top:2px solid #0b253a;padding-top:12px;">
        <h2 style="font-family:Georgia,serif;font-size:14pt;color:#0b253a;">Retrieved Sources &amp; Citation Registry</h2>
        <p style="font-size:8.5pt;color:#6b7280;margin-top:2px;">Note: Listing a source here confirms it was retrieved — check the Claim Verification section below for whether specific claims are actually supported by each source.</p>
        <p style="font-size:9.5pt;color:#4b5563;">Confidence Score: <strong>${credScore}%</strong> — ${escapeHtml(credNote)}</p>
        <table style="width:100%;border-collapse:collapse;font-size:9pt;">
          <thead><tr style="background:#f3f4f6;"><th style="padding:6px;text-align:left;">ID</th><th style="padding:6px;text-align:left;">Source</th><th style="padding:6px;text-align:left;">Dates</th><th style="padding:6px;text-align:left;">Tier</th><th style="padding:6px;text-align:left;">URL</th></tr></thead>
          <tbody>
            ${(report?.sources || [])
              .map(
                (s) =>
                  `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:6px;font-weight:bold;color:#8c7233;">[${s.id}]</td><td style="padding:6px;">${escapeHtml(s.title)} (${escapeHtml(s.publisher)})</td><td style="padding:6px;">Pub: ${escapeHtml(s.publicationDate || s.date || 'N/A')}<br/>Data: ${escapeHtml(s.dataDate || 'N/A')}</td><td style="padding:6px;">${escapeHtml(s.tier)}</td><td style="padding:6px;word-break:break-all;">${escapeHtml(s.url)}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>${verificationSummaryHtml}${financialValidationHtml}${contradictionsHtml}${claimsHtml}`
    : `${verificationSummaryHtml}${financialValidationHtml}${contradictionsHtml}${claimsHtml}`;

  const exportTitle = buildExportFileName(company, type);

  const docHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(exportTitle)}</title>
  <style>
    @page { size: A4; margin: 1.5cm; }
    body { font-family: Calibri, Arial, sans-serif; color: #0b1a2a; background: #ffffff; }
  </style>
</head>
<body>
  <table style="width:100%;border-collapse:collapse;background:#0b253a;margin-bottom:14px;">
    <tr>
      <td style="padding:10px 16px;font-family:Georgia,'Newsreader',serif;font-size:16pt;font-weight:bold;color:#c8a84b;">
        ConsultIt.
      </td>
      <td style="padding:10px 16px;text-align:right;font-size:8.5pt;color:#e5e7eb;letter-spacing:1px;text-transform:uppercase;">
        ${escapeHtml(company)} · ${escapeHtml(type)}
      </td>
    </tr>
  </table>
  <div style="border-bottom:2px solid #0b253a;border-left:4px solid #c8a84b;background:#fdfaf3;padding:12px 16px;margin-bottom:18px;">
    <div style="font-size:9pt;font-weight:bold;color:#8c7233;letter-spacing:1.5px;text-transform:uppercase;">
      CONSULTIT INSTITUTIONAL DOSSIER · ${escapeHtml(geography || 'Global Markets')} · ID: ${escapeHtml(reportId)}
    </div>
    <h1 style="font-family:Georgia,serif;font-size:22pt;color:#0b253a;margin:6px 0 4px 0;">
      ${escapeHtml(company)} — ${escapeHtml(type)}
    </h1>
    <div style="font-size:9pt;color:#6b7280;">
      Data Mode: ${escapeHtml(report?.meta?.dataMode || 'Grounded Research')} · Generated ${new Date().toLocaleDateString()}
    </div>
  </div>
  ${sectionsHtml}
  ${sourcesHtml}
</body>
</html>`;

  const blob = new Blob(['\ufeff', docHtml], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${exportTitle}.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportReportAsPdf({ company, type, reportId = '' } = {}) {
  const prevTitle = document.title;
  const cleanTitle = buildExportFileName(company, type);
  document.title = reportId ? `${cleanTitle} (${reportId})` : cleanTitle;

  // Strip sensitive URL query params & fragments (e.g. ?error_code=bad_oauth_state, #access_token=...)
  // before printing so OAuth parameters or tokens never leak into PDF headers/footers.
  if (typeof window !== 'undefined' && (window.location?.hash || window.location?.search)) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // ignore if restricted
    }
  }

  const restoreTitle = () => {
    document.title = prevTitle;
    window.removeEventListener('afterprint', restoreTitle);
  };
  window.addEventListener('afterprint', restoreTitle);
  window.print();
  setTimeout(restoreTitle, 3000);
}
