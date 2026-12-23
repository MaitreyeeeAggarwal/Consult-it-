import React from 'react'

const GEOGRAPHIES = [
  { label: "Global Markets", value: "Global Markets" },
  {
    region: "North America",
    countries: ["United States", "Canada", "Mexico", "Greenland"]
  },
  {
    region: "Europe",
    countries: ["United Kingdom", "Germany", "France", "Italy", "Spain", "Netherlands", "Switzerland", "Sweden", "Poland", "Belgium", "Austria", "Norway", "Denmark", "Finland", "Ireland", "Portugal", "Greece", "Russia", "Ukraine", "Czech Republic", "Romania", "Hungary"]
  },
  {
    region: "Asia-Pacific",
    countries: ["China", "Japan", "India", "South Korea", "Australia", "Singapore", "Indonesia", "Taiwan", "Thailand", "Malaysia", "Vietnam", "Philippines", "New Zealand", "Pakistan", "Bangladesh"]
  },
  {
    region: "Middle East",
    countries: ["United Arab Emirates", "Saudi Arabia", "Israel", "Turkey", "Iran", "Qatar", "Kuwait", "Oman", "Bahrain", "Iraq", "Jordan", "Lebanon", "Egypt"]
  },
  {
    region: "Africa",
    countries: ["South Africa", "Nigeria", "Kenya", "Morocco", "Ghana", "Ethiopia", "Tanzania", "Algeria", "Uganda", "Senegal"]
  },
  {
    region: "Latin America",
    countries: ["Brazil", "Argentina", "Chile", "Colombia", "Peru", "Venezuela", "Ecuador", "Uruguay", "Costa Rica", "Panama", "Dominican Republic"]
  }
];

export default function ReportForm({ onBack, onSubmit, initialData = {} }) {
  const [company, setCompany] = React.useState(initialData.company || '')
  const [type, setType] = React.useState(initialData.type || 'Entire Report')
  const [geography, setGeography] = React.useState(initialData.geography || 'Global Markets')
  const [city, setCity] = React.useState(initialData.city || '')
  const [website, setWebsite] = React.useState(initialData.website || '')
  const [description, setDescription] = React.useState(initialData.description || '')
  const [knownCompetitors, setKnownCompetitors] = React.useState(initialData.knownCompetitors || '')
  const [showContext, setShowContext] = React.useState(
    Boolean(initialData.website || initialData.description || initialData.knownCompetitors || initialData.city)
  )
  const [depth, setDepth] = React.useState(initialData.depth || 'detailed')
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!company.trim() || isSubmitting) return
    if (onSubmit) {
      setIsSubmitting(true)
      onSubmit({
        company: company.trim(),
        type,
        geography,
        city: city.trim(),
        website: website.trim(),
        description: description.trim(),
        knownCompetitors: knownCompetitors.trim(),
        depth,
      })
    }
  }

  return (
    <div className="form-page-layout">
      {/* Header */}
      <div className="container">
         <nav className="navbar" style={{ padding: '24px 0' }}>
          <a
            href="/"
            className="nav-logo"
            style={{ fontStyle: 'italic', fontSize: '1.5rem' }}
            onClick={(e) => { e.preventDefault(); onBack?.(); }}
          >
            Consult It.
          </a>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '10px 20px', borderRadius: '4px', fontSize: '0.8rem' }}
            onClick={onBack}
          >
            ← Back
          </button>
        </nav>
      </div>

      {/* Main Content Area */}
      <div className="form-main-content">
        <div className="form-card">
          <p className="form-eyebrow">Institutional Intelligence</p>
          <h1 className="form-title">Start New Report</h1>
          <p className="form-subtitle">
            Define your parameters to generate a grounded Sequoia &amp; McKinsey<br/>
            strategic dossier backed by SEC filings and live research.
          </p>

          <form className="report-form" onSubmit={handleSubmit}>
            
            <div className="form-group">
              <label className="form-label">Organization Identity</label>
              <input 
                type="text" 
                className="form-input-line" 
                placeholder="Enter company or ticker (e.g. NVIDIA, Stripe, Tesla)..." 
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                required
              />
            </div>


            <div className="form-row">
              <div className="form-group flex-1">
                <label className="form-label">Analysis Framework</label>
                <div className="custom-select-wrapper">
                  <select className="form-select" value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="Entire Report">Entire Report (IC + Strategy)</option>
                    <option value="Market Research">Market Research &amp; Sizing</option>
                    <option value="Competitor Analysis">Competitor &amp; 7 Powers Moat</option>
                    <option value="GTM Strategy">GTM Strategy &amp; Personas</option>
                  </select>
                  <span className="material-symbols-outlined select-icon">keyboard_arrow_down</span>
                </div>
              </div>

              <div className="form-group flex-1">
                <label className="form-label">Geographic Scope</label>
                <div className="custom-select-wrapper">
                  <select className="form-select pl-icon" value={geography} onChange={(e) => setGeography(e.target.value)}>
                    {GEOGRAPHIES.map((geo, index) => {
                      if (geo.region) {
                        return (
                          <optgroup key={index} label={geo.region}>
                            <option value={geo.region}>{geo.region} (Entire Region)</option>
                            {geo.countries.map(c => <option key={c} value={c}>{c}</option>)}
                          </optgroup>
                        )
                      }
                      return <option key={index} value={geo.value}>{geo.label}</option>
                    })}
                  </select>
                  <span className="material-symbols-outlined select-icon-left">public</span>
                </div>
              </div>
            </div>

            <div className="form-group" style={{ marginTop: '8px', marginBottom: '20px' }}>
              <button
                type="button"
                onClick={() => setShowContext((v) => !v)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color: '#8c7233',
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  padding: '6px 0',
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
                  {showContext ? 'expand_less' : 'add_circle_outline'}
                </span>
                {showContext ? 'Hide Private / Small-Company Context' : 'Add Website, City & Competitors (Recommended for Small Companies)'}
              </button>

              {showContext && (
                <div style={{ marginTop: '14px', padding: '18px', borderRadius: '8px', backgroundColor: '#fbfaf7', border: '1px solid #ece8dc', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div className="form-row">
                    <div className="flex-1">
                      <label className="form-label" style={{ marginBottom: '6px' }}>Company Website URL</label>
                      <input
                        type="text"
                        className="form-input-line"
                        style={{ fontSize: '0.9rem' }}
                        placeholder="https://famcare.in"
                        value={website}
                        onChange={(e) => setWebsite(e.target.value)}
                      />
                    </div>
                    <div className="flex-1">
                      <label className="form-label" style={{ marginBottom: '6px' }}>City / Local Market</label>
                      <input
                        type="text"
                        className="form-input-line"
                        style={{ fontSize: '0.9rem' }}
                        placeholder="e.g. Bengaluru, Delhi NCR, Austin"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="form-label" style={{ marginBottom: '6px' }}>What Does the Company Do? (Brief Context)</label>
                    <input
                      type="text"
                      className="form-input-line"
                      style={{ fontSize: '0.9rem' }}
                      placeholder="e.g. On-demand verified nanny & childcare services platform"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="form-label" style={{ marginBottom: '6px' }}>Competitors to Deep-Dive (Optional, include URLs if small)</label>
                    <input
                      type="text"
                      className="form-input-line"
                      style={{ fontSize: '0.9rem' }}
                      placeholder="e.g. Snuglet (snuglet.in), Maasi, Careoff, Supernan, Heynanny"
                      value={knownCompetitors}
                      onChange={(e) => setKnownCompetitors(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="form-group" style={{ marginTop: '12px' }}>
              <label className="form-label">Reporting Depth</label>
              <div className="depth-options">
                <button
                  type="button"
                  className={`depth-option ${depth === 'quick' ? 'active' : ''}`}
                  onClick={() => setDepth('quick')}
                >
                  <span className="depth-title">Quick</span>
                  <span className="depth-desc">2 Search Agents · 5–6 Exhibits</span>
                </button>
                <button
                  type="button"
                  className={`depth-option ${depth === 'detailed' ? 'active' : ''}`}
                  onClick={() => setDepth('detailed')}
                >
                  <span className="depth-title">Detailed</span>
                  <span className="depth-desc">5 Specialist Agents + Citation Audit</span>
                </button>
              </div>
            </div>

            <button type="submit" className="btn-submit-report" disabled={isSubmitting}>
              {isSubmitting ? 'Initiating Research...' : 'Generate Report'}
              <span className="material-symbols-outlined">magic_button</span>
            </button>

            <p className="form-footer-text">
              Cross-references U.S. SEC EDGAR 10-K filings and live web citations.
            </p>
          </form>
        </div>
      </div>

      {/* Footer */}
      <footer className="footer form-footer">
        <div className="container footer-inner text-center">
          <div className="footer-logo" style={{ fontStyle: 'italic', fontSize: '1.25rem' }}>Consult It.</div>
          
          <div className="footer-links center-links">
            <a href="#" className="footer-link" onClick={(e) => { e.preventDefault(); onBack?.(); }}>Home</a>
          </div>

          <div className="footer-copy normal-case" style={{marginTop: 0, textTransform: 'none', letterSpacing: '0', fontSize: '0.75rem'}}>&copy; 2026 ConsultIt AI. All rights reserved.</div>
        </div>
      </footer>
    </div>
  )
}
