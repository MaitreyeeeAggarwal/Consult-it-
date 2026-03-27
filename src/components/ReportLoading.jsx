import React, { useState, useEffect } from 'react';

export default function ReportLoading({ onComplete }) {
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState([]);
  
  // Simulation logic
  useEffect(() => {
    const simulationSteps = [
      { t: 5, log: "INITIALIZING NEURAL ENGINE..." },
      { t: 10, log: "SOURCE VALIDATED: IEEE XPLORE DIGITAL LIBRARY" },
      { t: 25, log: "PARSING FINANCIAL DISCLOSURES (Q3 2024)..." },
      { t: 40, log: "INSIGHT DETECTED: UNUSUAL R&D SPEND IN SEMICONDUCTOR" },
      { t: 55, log: "CROSS-REFERENCING PATRONS & SUBSIDIARIES..." },
      { t: 70, log: "CLUSTERING COMPETITIVE SIGNALS: VECTOR SPACE EPSILON-4" },
      { t: 85, log: "GENERATING LATENT TREND PROJECTIONS (2025-2027)" },
      { t: 95, log: "MAPPING MARKET ADJACENCIES..." }
    ];

    let currentLogIndex = 0;
    
    const interval = setInterval(() => {
      setProgress(prev => {
        const next = Math.min(prev + 0.35, 100);
        
        if (currentLogIndex < simulationSteps.length && next >= simulationSteps[currentLogIndex].t) {
          const timeStr = new Date().toLocaleTimeString('en-US', {hour12: false});
          const newLog = `[${timeStr}] ${simulationSteps[currentLogIndex].log}`;
          setLogs(prevLogs => [...prevLogs, newLog]);
          currentLogIndex++;
        }
        
        if (next >= 100) {
          clearInterval(interval);
          setTimeout(() => {
            if (onComplete) onComplete();
          }, 1500);
        }
        return next;
      });
    }, 50);

    return () => clearInterval(interval);
  }, [onComplete]);

  const getStepStatus = (stepIndex) => {
    if (stepIndex === 1) {
      if (progress < 33) return 'active';
      return 'done';
    }
    if (stepIndex === 2) {
      if (progress < 33) return 'pending';
      if (progress < 75) return 'active';
      return 'done';
    }
    if (stepIndex === 3) {
      if (progress < 75) return 'pending';
      if (progress < 100) return 'active';
      return 'done';
    }
    return 'pending';
  };

  return (
    <div className="loading-page-layout">
      {/* Header */}
      <div className="container">
         <nav className="navbar" style={{ padding: '24px 0' }}>
          <a href="/" className="nav-logo" style={{ fontStyle: 'italic', fontSize: '1.5rem' }}>Consult It.</a>
          <button style={{ backgroundColor: 'transparent', color: '#ab8624', border: 'none', fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.1em' }}>LOGIN</button>
        </nav>
      </div>

      <div className="container layout-grid">
        {/* Left Column */}
        <div className="main-col">
          <p className="form-eyebrow">WORKFLOW</p>
          <h1 className="form-title loading-hero-title">Generating Your Strategic Report</h1>
          <p className="form-subtitle" style={{ fontSize: '1.1rem', maxWidth: '500px', marginBottom: '60px' }}>
            Our engine is cross-referencing global databases to synthesize a high-fidelity market outlook tailored to your executive parameters.
          </p>

          <div className="progress-section">
            <div className="progress-header">
              <span className="progress-label">Workflow Saturation</span>
              <span className="progress-percent">{Math.floor(progress)}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress}%` }}></div>
            </div>
          </div>

          <div className="steps-list">
            <div className={`step-row ${getStepStatus(1)}`}>
              <div className="step-icon-box">
                {getStepStatus(1) === 'done' ? (
                  <span className="material-symbols-outlined icon-done">check_circle</span>
                ) : (
                  <span className="material-symbols-outlined icon-active">task_alt</span>
                )}
              </div>
              <div className="step-content">
                <h4 className="step-title">Searching sources</h4>
                <p className="step-desc">1,240 verified proprietary sources parsed.</p>
              </div>
            </div>

            <div className={`step-row ${getStepStatus(2)}`}>
              <div className="step-icon-box">
                {getStepStatus(2) === 'done' ? (
                  <span className="material-symbols-outlined icon-done">check_circle</span>
                ) : getStepStatus(2) === 'active' ? (
                  <span className="material-symbols-outlined icon-active" style={{backgroundColor: '#ab8624', color: 'white', border: 'none' }}>query_stats</span>
                ) : (
                  <span className="material-symbols-outlined icon-pending">article</span>
                )}
              </div>
              <div className="step-content">
                <h4 className="step-title">Extracting insights</h4>
                <p className="step-desc">Mapping competitive landscape and identifying latent market signals.</p>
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
                <h4 className="step-title">Generating report</h4>
                <p className="step-desc">Synthesizing findings into executive briefing.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column */}
        <div className="side-col">
          <div className="panel status-panel">
            <div className="panel-gold-dot"></div>
            <h3 className="panel-title">Neural Engine Status</h3>
            <div className="status-row">
              <span className="status-label">Inference Load</span>
              <span className="status-val text-black">82.4 GFLOPS</span>
            </div>
            <div className="status-row">
              <span className="status-label">Context Window</span>
              <span className="status-val text-black">128k TOKENS</span>
            </div>
            <div className="status-row">
              <span className="status-label">Signal Integrity</span>
              <span className="status-val text-black">99.8%</span>
            </div>
            <div className="active-proc-indicator">
              <span className="proc-dot"></span>
              <span className="proc-text">ACTIVE PROCESSING</span>
            </div>
          </div>

          <div className="panel stream-panel">
            <div className="stream-header">
              <span className="stream-title">LIVE ANALYSIS STREAM</span>
              <span className="material-symbols-outlined stream-icon">article</span>
            </div>
            <div className="stream-logs">
              {logs.map((L, i) => (
                <div key={i} className="log-line">{L}</div>
              ))}
              {progress < 100 && (
                <div className="log-line blinking-cursor">_</div>
              )}
            </div>
            <div className="stream-footer">
              SECURE END-TO-END ENCRYPTED PROCESSING
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
