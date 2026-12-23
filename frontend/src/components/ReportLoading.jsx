import React, { useEffect, useRef } from 'react';

export default function ReportLoading({ company, depth = 'detailed', streamStatus = {} }) {
  const {
    stage = 'init',
    progress = 5,
    logs = [],
    sourcesCount = 0,
    secMatched = false,
  } = streamStatus;

  const logsEndRef = useRef(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const getStepStatus = (stepIndex) => {
    if (stepIndex === 1) {
      if (stage === 'init' || stage === 'retrieval') return progress >= 48 ? 'done' : 'active';
      return 'done';
    }
    if (stepIndex === 2) {
      if (stage === 'init' || stage === 'retrieval') return 'pending';
      if (stage === 'structuring') return 'active';
      return 'done';
    }
    if (stepIndex === 3) {
      if (stage === 'synthesis' || stage === 'audit') return 'active';
      if (stage === 'complete') return 'done';
      return 'pending';
    }
    return 'pending';
  };

  return (
    <div className="loading-page-layout">
      {/* Header */}
      <div className="container">
         <nav className="navbar" style={{ padding: '24px 0' }}>
          <span className="nav-logo" style={{ fontStyle: 'italic', fontSize: '1.5rem' }}>Consult It.</span>
          <span style={{ color: '#ab8624', fontWeight: 700, fontSize: '0.7rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
            {depth === 'detailed' ? 'DEEP INSTITUTIONAL MODE' : 'RAPID BRIEF MODE'}
          </span>
        </nav>
      </div>

      <div className="container layout-grid">
        {/* Left Column */}
        <div className="main-col">
          <p className="form-eyebrow">LIVE PIPELINE · {company || 'TARGET'}</p>
          <h1 className="form-title loading-hero-title">Generating Your Strategic Report</h1>
          <p className="form-subtitle" style={{ fontSize: '1.05rem', maxWidth: '520px', marginBottom: '48px' }}>
            Our multi-agent pipeline is querying primary SEC filings and live web sources, anchoring quantitative exhibits, and auditing every citation.
          </p>

          <div className="progress-section">
            <div className="progress-header">
              <span className="progress-label">Pipeline Completion</span>
              <span className="progress-percent">{Math.floor(progress)}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.min(100, Math.max(4, progress))}%` }}></div>
            </div>
          </div>

          <div className="steps-list">
            <div className={`step-row ${getStepStatus(1)}`}>
              <div className="step-icon-box">
                {getStepStatus(1) === 'done' ? (
                  <span className="material-symbols-outlined icon-done">check_circle</span>
                ) : (
                  <span className="material-symbols-outlined icon-active">travel_explore</span>
                )}
              </div>
              <div className="step-content">
                <h4 className="step-title">Retrieving primary &amp; live web sources</h4>
                <p className="step-desc">
                  Querying SEC EDGAR 10-K XBRL records and {depth === 'detailed' ? '5 parallel specialist search tracks' : '2 rapid search tracks'}.
                </p>
              </div>
            </div>

            <div className={`step-row ${getStepStatus(2)}`}>
              <div className="step-icon-box">
                {getStepStatus(2) === 'done' ? (
                  <span className="material-symbols-outlined icon-done">check_circle</span>
                ) : getStepStatus(2) === 'active' ? (
                  <span className="material-symbols-outlined icon-active">query_stats</span>
                ) : (
                  <span className="material-symbols-outlined icon-pending">analytics</span>
                )}
              </div>
              <div className="step-content">
                <h4 className="step-title">Running calculation engine &amp; financial validation</h4>
                <p className="step-desc">Structuring Revenue/GMV/EBITDA, validating TAM/SAM/SOM, ratios &amp; deterministic chart datasets.</p>
              </div>
            </div>

            <div className={`step-row ${getStepStatus(3)}`}>
              <div className="step-icon-box">
                {getStepStatus(3) === 'done' ? (
                  <span className="material-symbols-outlined icon-done">check_circle</span>
                ) : getStepStatus(3) === 'active' ? (
                  <span className="material-symbols-outlined icon-active">magic_button</span>
                ) : (
                  <span className="material-symbols-outlined icon-pending">description</span>
                )}
              </div>
              <div className="step-content">
                <h4 className="step-title">Synthesizing SCQA dossier &amp; auditing citations</h4>
                <p className="step-desc">Writing Pyramid Principle exhibits and running fact-checker verification.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column */}
        <div className="side-col">
          <div className="panel status-panel">
            <div className="panel-gold-dot"></div>
            <h3 className="panel-title" style={{ marginBottom: '20px', fontSize: '1.15rem' }}>Live Telemetry</h3>
            <div className="status-row">
              <span className="status-label">Research Mode</span>
              <span className="status-val">{depth === 'detailed' ? '5 Agents + Critic' : '2 Agents Rapid'}</span>
            </div>
            <div className="status-row">
              <span className="status-label">SEC EDGAR Match</span>
              <span className="status-val">{secMatched ? '10-K Linked' : 'Scanning / Private'}</span>
            </div>
            <div className="status-row">
              <span className="status-label">Verified Citations</span>
              <span className="status-val">{sourcesCount > 0 ? `${sourcesCount} Sources` : 'Collecting...'}</span>
            </div>
            <div className="active-proc-indicator">
              <span className="proc-dot"></span>
              <span className="proc-text">STAGE: {String(stage).toUpperCase()}</span>
            </div>
          </div>

          <div className="panel stream-panel">
            <div className="stream-header">
              <span className="stream-title">LIVE RESEARCH STREAM</span>
              <span className="material-symbols-outlined stream-icon">terminal</span>
            </div>
            <div className="stream-logs">
              {logs.map((line, i) => (
                <div key={i} className="log-line">{line}</div>
              ))}
              {progress < 100 && (
                <div className="log-line blinking-cursor">_</div>
              )}
              <div ref={logsEndRef} />
            </div>
            <div className="stream-footer">
              GROUNDED MULTI-AGENT ORCHESTRATION
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
