import React, { useState } from 'react';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip as RechartTooltip,
  ResponsiveContainer, PieChart, Pie, Cell
} from 'recharts';

const GOLD = '#ab8624';
const ACCENT_COLORS = ['#ab8624', '#0b253a', '#c79a29', '#4a7c9e', '#d14646'];

/* ─── Section Renderers ─── */

function SectionOverview({ section }) {
  return (
    <div className="rv-overview-box">
      <p className="intro-paragraph">"{section.content}"</p>
    </div>
  );
}

function SectionMarket({ section }) {
  const growthData = section.chartData?.marketGrowth || [];
  return (
    <div>
      <p className="sub-paragraph" style={{ marginBottom: '32px' }}>{section.content}</p>
      {growthData.length > 0 && (
        <div className="chart-card">
          <p className="chart-label">MARKET TRAJECTORY</p>
          <div className="chart-wrapper">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={growthData} margin={{ top: 16, right: 0, left: -20, bottom: 0 }}>
                <XAxis dataKey="year" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#8c8b89' }} />
                <YAxis hide />
                <RechartTooltip cursor={{ fill: '#f4f3f0' }} />
                <Bar dataKey="value" radius={[3, 3, 0, 0]}>
                  {growthData.map((entry, i) => (
                    <Cell key={i} fill={i === growthData.length - 1 ? GOLD : '#e0e0e0'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionCompetitors({ section }) {
  const competitors = section.competitors || [];
  return (
    <div className="competitor-table-container">
      <table className="competitor-table">
        <thead>
          <tr>
            <th>COMPETITOR</th>
            <th>STRENGTH</th>
            <th>WEAKNESS</th>
          </tr>
        </thead>
        <tbody>
          {competitors.map((c, i) => (
            <tr key={i}>
              <td className="comp-name">{c.name}</td>
              <td>{c.strength}</td>
              <td>{c.weakness}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionInsights({ section }) {
  const points = section.points || [];
  return (
    <div className="insights-row" style={{ flexWrap: 'wrap' }}>
      {points.map((point, i) => (
        <div key={i} className={`insight-card ${i % 2 === 0 ? 'bg-blue' : 'bg-gold'}`} style={{ minWidth: '280px' }}>
          <div className={`insight-icon-circle ${i % 2 === 0 ? 'blue' : 'gold'}`}>
            <span className="material-symbols-outlined">lightbulb</span>
          </div>
          <p className="insight-desc">{point}</p>
        </div>
      ))}
    </div>
  );
}

function SectionRisks({ section }) {
  const opportunities = section.opportunities || [];
  const risks = section.risks || [];
  return (
    <div className="opp-risk-grid">
      <div className="opp-col">
        <h4 className="col-header pos-header">STRATEGIC OPPORTUNITIES</h4>
        {opportunities.map((opp, i) => (
          <div className="or-item" key={i}>
            <div className="or-icon-box bg-light-gold">
              <span className="material-symbols-outlined text-gold">arrow_upward</span>
            </div>
            <div className="or-text">
              <p className="or-desc">{opp}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="opp-col">
        <h4 className="col-header neg-header">CRITICAL RISKS</h4>
        {risks.map((risk, i) => (
          <div className="or-item" key={i}>
            <div className="or-icon-box bg-light-red">
              <span className="material-symbols-outlined text-red">warning</span>
            </div>
            <div className="or-text">
              <p className="or-desc">{risk}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SectionGeneric({ section }) {
  return (
    <div>
      {section.content && <p className="sub-paragraph">{section.content}</p>}
      {section.points && (
        <ul style={{ paddingLeft: '24px', lineHeight: '2' }}>
          {section.points.map((p, i) => <li key={i} style={{ color: 'var(--color-text-muted)' }}>{p}</li>)}
        </ul>
      )}
    </div>
  );
}

function renderSection(section) {
  const t = (section.title || '').toLowerCase();
  if (t.includes('overview')) return <SectionOverview section={section} />;
  if (t.includes('market')) return <SectionMarket section={section} />;
  if (t.includes('competitor')) return <SectionCompetitors section={section} />;
  if (t.includes('insight')) return <SectionInsights section={section} />;
  if (t.includes('risk') || t.includes('opportunit')) return <SectionRisks section={section} />;
  return <SectionGeneric section={section} />;
}

const MENU_ICONS = {
  'overview': 'view_agenda',
  'market': 'insert_chart',
  'competitor': 'account_tree',
  'insight': 'psychology',
  'risk': 'emergency',
  'opportunit': 'rocket_launch',
};
function iconFor(title) {
  const t = (title || '').toLowerCase();
  for (const [key, icon] of Object.entries(MENU_ICONS)) {
    if (t.includes(key)) return icon;
  }
  return 'description';
}

/* ─── Main ReportView ─── */

export default function ReportView({ report, company, type, geography, onHome, onNewReport }) {
  const sections = report?.sections || [];
  const [activeIdx, setActiveIdx] = useState(0);

  if (!sections.length) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', fontFamily: 'var(--font-sans)' }}>
        <p style={{ color: 'var(--color-text-muted)' }}>No report data available.</p>
      </div>
    );
  }

  const activeSection = sections[activeIdx];

  return (
    <div className="report-view-layout">
      {/* Top Navbar */}
      <div className="report-top-nav">
        <div className="nav-logo" style={{ fontStyle: 'italic', fontSize: '1.5rem', cursor: 'pointer' }} onClick={onHome}>
          Consult It.
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
            <strong style={{ color: '#0b253a' }}>{company}</strong> · {type} · {geography}
          </span>
          <div className="nav-actions">
            <span className="material-symbols-outlined action-icon" title="New Report" onClick={onNewReport}>add</span>
            <span className="material-symbols-outlined action-icon" title="Copy">content_copy</span>
            <span className="material-symbols-outlined action-icon" title="Share">share</span>
          </div>
        </div>
      </div>

      <div className="report-container">
        {/* Left Sidebar */}
        <aside className="report-left-menu">
          <ul className="menu-list">
            {sections.map((section, i) => (
              <li
                key={i}
                className={`menu-item ${i === activeIdx ? 'active' : ''}`}
                onClick={() => setActiveIdx(i)}
              >
                <span className="material-symbols-outlined menu-icon">{iconFor(section.title)}</span>
                {(section.title || '').toUpperCase()}
              </li>
            ))}
          </ul>
        </aside>

        {/* Main Content */}
        <main className="report-main-content">
          <h1 className="report-main-title">{activeSection.title}</h1>
          <div>{renderSection(activeSection)}</div>

          {/* Navigation arrows */}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '64px', paddingTop: '32px', borderTop: '1px solid #f0efeb' }}>
            <button
              className="btn-secondary"
              style={{ opacity: activeIdx === 0 ? 0.3 : 1 }}
              disabled={activeIdx === 0}
              onClick={() => setActiveIdx(i => i - 1)}
            >
              ← Previous
            </button>
            <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', alignSelf: 'center' }}>{activeIdx + 1} / {sections.length}</span>
            <button
              className="btn-primary"
              style={{ opacity: activeIdx === sections.length - 1 ? 0.3 : 1 }}
              disabled={activeIdx === sections.length - 1}
              onClick={() => setActiveIdx(i => i + 1)}
            >
              Next →
            </button>
          </div>

          <div className="report-bottom-footer">
            <span className="footer-meta">GENERATED BY CONSULT IT. ENGINE · STRICTLY CONFIDENTIAL</span>
            <span className="footer-meta">{new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()}</span>
          </div>
        </main>

        {/* Right Sidebar */}
        <aside className="report-right-sidebar">
          {/* Sections quick jump */}
          <div className="sidebar-section">
            <div className="sidebar-header">
              REPORT SECTIONS
              <span className="material-symbols-outlined info-icon">list</span>
            </div>
            {sections.map((s, i) => (
              <div key={i} className="source-item" style={{ cursor: 'pointer' }} onClick={() => setActiveIdx(i)}>
                <h5 className="source-title" style={{ color: i === activeIdx ? GOLD : '#0b253a' }}>{s.title}</h5>
                <div className="source-tags">
                  {i === activeIdx && <span className="tag">CURRENT</span>}
                </div>
              </div>
            ))}
          </div>

          {/* Confidence box */}
          <div className="confidence-box">
            <div className="conf-header">
              <span>DATA CONFIDENCE</span>
              <span className="conf-val">AI-POWERED</span>
            </div>
            <div className="conf-track">
              <div className="conf-fill" style={{ width: '88%' }}></div>
            </div>
            <p className="conf-desc">Generated by Gemini/GPT-4o with modular prompt strategy. Always verify key figures with primary sources.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
