import { supabase } from '../config/db.js';
import { callAI } from '../services/aiService.js';

export const generateReport = async (req, res) => {
  try {
    const { company, type, geography = 'Global' } = req.body;
    
    if (!company) {
      return res.status(400).json({ error: 'Company name is required' });
    }
    
    console.log(`Generating report for ${company} (${type} in ${geography})...`);

    const promptOverview = `
Company: ${company}
Research Type: ${type}
Geography: ${geography}

Give a concise company overview of ${company} focusing on:
- Business model
- Key products/services
- Revenue streams

Return JSON:
{
  "title": "Company Overview",
  "content": "..."
}`;

    const promptMarket = `
Company: ${company}
Research Type: ${type}
Geography: ${geography}

Analyze the ${geography} market for ${company}.
Include Market size and Growth trends. Ensure realistic data for chart generation.
Return JSON:
{
  "title": "Market Analysis",
  "content": "...",
  "chartData": {
    "marketGrowth": [
      {"year": "2021", "value": 100},
      {"year": "2022", "value": 120},
      {"year": "2023", "value": 150},
      {"year": "2024", "value": 180},
      {"year": "2025", "value": 220}
    ]
  }
}`;

    const promptCompetitors = `
Company: ${company}
Research Type: ${type}
Geography: ${geography}

Identify top competitors of ${company} in ${geography}.
Return JSON:
{
  "title": "Competitor Analysis",
  "competitors": [
    {
      "name": "...",
      "strength": "...",
      "weakness": "..."
    }
  ]
}`;

    const promptInsights = `
Company: ${company}
Research Type: ${type}
Geography: ${geography}

Give key strategic insights for ${company}.
Return JSON:
{
  "title": "Key Insights",
  "points": ["...", "...", "..."]
}`;

    const promptRisks = `
Company: ${company}
Research Type: ${type}
Geography: ${geography}

Analyze opportunities and risks for ${company} in ${geography}.
Return JSON:
{
  "title": "Opportunities & Risks",
  "opportunities": ["...", "..."],
  "risks": ["...", "..."]
}`;

    console.log('Dispatching 5 parallel sub-prompts...');
    const [overview, market, competitors, insights, risks] = await Promise.all([
      callAI(promptOverview),
      callAI(promptMarket),
      callAI(promptCompetitors),
      callAI(promptInsights),
      callAI(promptRisks)
    ]);

    const finalReportJSON = {
      sections: [overview, market, competitors, insights, risks]
    };
    
    console.log(`[Success] Modular Report generated successfully!`);
    
    res.json({ 
      message: 'Report generated successfully', 
      company, 
      type,
      geography,
      report: finalReportJSON 
    });
  } catch (error) {
    console.error('Error generating report:', error);
    res.status(500).json({ error: 'Failed to generate report', details: error.message });
  }
};

export const saveReport = async (req, res) => {
  try {
    const { user_id, company, report, report_type } = req.body;
    
    // Save to Supabase
    const { data, error } = await supabase
      .from('reports')
      .insert([{ user_id, company, content: report, report_type }]);

    if (error) throw error;
    
    res.status(201).json({ message: 'Report saved successfully', data });
  } catch (error) {
    console.error('Error saving report:', error);
    res.status(500).json({ error: 'Failed to save report' });
  }
};

export const getReports = async (req, res) => {
  try {
    const { user_id } = req.query; // Later we will extract from auth token
    
    let query = supabase.from('reports').select('*').order('created_at', { ascending: false });
    
    if (user_id) {
        query = query.eq('user_id', user_id);
    }
    
    const { data, error } = await query;

    if (error) throw error;
    
    res.status(200).json(data);
  } catch (error) {
    console.error('Error fetching reports:', error);
    res.status(500).json({ error: 'Failed to fetch reports' });
  }
};
