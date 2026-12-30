import React, { useEffect, useState } from 'react';
import { apiUrl } from '../config/api';
import { authFetch } from '../config/supabase';

const CACHE_KEY = 'consultit_reports_cache';

function extractPreview(content) {
  if (!content) return 'Strategic dossier with market sizing, competitive moats, and risk analysis.';
  const exec = content.sections?.find((s) => s.type === 'executive_summary') || content.sections?.[0];
  const raw =
    exec?.answer ||
    exec?.pullQuote ||
    exec?.body ||
    content.companyOverview ||
    'Strategic dossier with market sizing, competitive moats, and risk analysis.';
  return raw.length > 130 ? `${raw.slice(0, 127)}...` : raw;
}

export default function ReportHistory({ userId, onSelectReport, onBack, onNewReport }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warning, setWarning] = useState(null);

  useEffect(() => {
    async function fetchHistory() {
      let localReports = [];
      try {
        localReports = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
      } catch {
        localReports = [];
      }

      try {
        const res = await authFetch(apiUrl('/api/reports'));
        if (!res.ok) throw new Error('Remote database unavailable; showing locally cached dossiers.');
        const remote = await res.json();
        const combined = [...(Array.isArray(remote) ? remote : [])];
        const seenIds = new Set(combined.map((r) => r.content?.reportId || r.id));
        for (const lr of localReports) {
          const lid = lr.content?.reportId || lr.id;
          if (!seenIds.has(lid)) {
            combined.push(lr);
            seenIds.add(lid);
          }
        }
        setReports(combined);
      } catch (err) {
        setReports(localReports);
        if (localReports.length === 0) {
          setWarning(err.message);
        }
      } finally {
        setLoading(false);
      }
    }
    fetchHistory();
  }, [userId]);

  return (
    <div className="form-page-layout">
      <div className="container" style={{ paddingTop: '40px', paddingBottom: '40px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '48px', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 className="form-title">My Research</h1>
            <p className="form-subtitle" style={{ marginBottom: 0 }}>Access your generated strategic dossiers and grounded briefings.</p>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            {onNewReport && <button className="btn-primary" onClick={onNewReport}>New Report</button>}
            <button className="btn-secondary" onClick={onBack}>← Back to Home</button>
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '100px 0' }}>
            <span className="material-symbols-outlined spinning" style={{ fontSize: '48px', color: 'var(--color-gold)' }}>sync</span>
            <p style={{ marginTop: '16px', color: 'var(--color-text-muted)' }}>Retrieving dossiers...</p>
          </div>
        ) : reports.length === 0 ? (
          <div className="panel" style={{ textAlign: 'center', padding: '100px 40px' }}>
            <span className="material-symbols-outlined" style={{ fontSize: '48px', color: '#a4a29f', marginBottom: '24px' }}>folder_open</span>
            <h3 className="section-title-small">No Reports Found</h3>
            <p className="sub-paragraph" style={{ margin: '0 auto', maxWidth: '420px' }}>
              {warning || 'Your generated research dossiers will appear here once you create your first report.'}
            </p>
            <button className="btn-primary" style={{ marginTop: '32px' }} onClick={onNewReport || onBack}>
              Start New Research
            </button>
          </div>
        ) : (
          <div className="cards-grid">
            {reports.map((r) => {
              const meta = r.content?.meta || {};
              const credScore =
                typeof r.content?.credibility === 'object'
                  ? r.content.credibility.score
                  : r.content?.credibility;
              const srcCount = r.content?.sources?.length || 0;
              return (
                <div
                  key={r.id || r.content?.reportId}
                  className="feature-card light"
                  style={{ cursor: 'pointer', border: '1px solid #eceae4' }}
                  onClick={() => onSelectReport(r)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span className="uc-label" style={{ marginBottom: 0 }}>
                      {r.report_type || meta.type || 'RESEARCH'} · {meta.geography || 'Global'}
                    </span>
                    <span style={{ fontSize: '0.7rem', color: '#8c8b89' }}>
                      {r.created_at ? new Date(r.created_at).toLocaleDateString() : 'Saved'}
                    </span>
                  </div>
                  <h3 className="card-title" style={{ fontSize: '1.5rem', color: '#0b253a' }}>{r.company}</h3>
                  <p className="card-desc" style={{ fontSize: '0.88rem' }}>
                    {extractPreview(r.content)}
                  </p>
                  <div style={{ marginTop: 'auto', paddingTop: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.72rem', color: '#6b7280' }}>
                      {srcCount} sources{credScore ? ` · ${credScore}% confidence` : ''}
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--color-gold-dark)', fontWeight: 700, fontSize: '0.75rem' }}>
                      VIEW DOSSIER <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>arrow_forward</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
