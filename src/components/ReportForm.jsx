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
  const [type, setType] = React.useState(initialData.type || 'Market Research')
  const [geography, setGeography] = React.useState(initialData.geography || 'Global Markets')
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!company.trim()) return
    if (onSubmit) {
      setIsSubmitting(true)
      onSubmit({ company: company.trim(), type, geography })
    }
  }

  return (
    <div className="form-page-layout">
      {/* Header */}
      <div className="container">
         <nav className="navbar" style={{ padding: '24px 0' }}>
          <a href="/" className="nav-logo" style={{ fontStyle: 'italic', fontSize: '1.5rem' }}>Consult It.</a>
          <button className="btn-primary" style={{ padding: '10px 24px', borderRadius: '4px' }}>Login</button>
        </nav>
      </div>

      {/* Main Content Area */}
      <div className="form-main-content">
        <div className="form-card">
          <p className="form-eyebrow">Everything About the Market</p>
          <h1 className="form-title">Start New Report</h1>
          <p className="form-subtitle">
            Define your parameters to generate a bespoke executive<br/>
            summary powered by our proprietary analysis engine.
          </p>

          <form className="report-form" onSubmit={handleSubmit}>
            
            <div className="form-group">
              <label className="form-label">Organization Identity</label>
              <input 
                type="text" 
                className="form-input-line" 
                placeholder="Enter company name..." 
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
                    <option value="Market Research">Market Research</option>
                    <option value="Competitor Analysis">Competitor Analysis</option>
                    <option value="GTM Strategy">GTM Strategy</option>
                    <option value="Entire Report">Entire Report</option>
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

            <div className="form-group" style={{ marginTop: '24px' }}>
              <label className="form-label">Reporting Depth</label>
              <div className="depth-options">
                <button type="button" className="depth-option active">
                  <span className="depth-title">Quick</span>
                  <span className="depth-desc">2-3 min generation</span>
                </button>
                <button type="button" className="depth-option">
                  <span className="depth-title">Detailed</span>
                  <span className="depth-desc">Comprehensive Dossier</span>
                </button>
              </div>
            </div>

            <button type="submit" className="btn-submit-report">
              Generate Report
              <span className="material-symbols-outlined">magic_button</span>
            </button>

            <p className="form-footer-text">
              Using 12.4M verified data points from premium market sources.
            </p>
          </form>
        </div>
      </div>

      {/* Footer */}
      <footer className="footer form-footer">
        <div className="container footer-inner text-center">
          <div className="footer-logo" style={{ fontStyle: 'italic', fontSize: '1.25rem' }}>Consult It.</div>
          
          <div className="footer-links center-links">
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms of Service</a>
            <a href="#" className="footer-link">Contact</a>
          </div>

          <div className="footer-copy normal-case" style={{marginTop: 0, textTransform: 'none', letterSpacing: '0', fontSize: '0.75rem'}}>&copy; 2026 ConsultIt AI. All rights reserved.</div>
        </div>
      </footer>
    </div>
  )
}
