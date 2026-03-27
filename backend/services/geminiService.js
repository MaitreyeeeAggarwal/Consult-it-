import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * Service to analyze data deeply using Gemini 1.5 Pro.
 */
export const analyzeData = async (companyName, reportType, rawData) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Gemini API key is missing');

  const genAI = new GoogleGenerativeAI(apiKey);
  // Gemini 1.5 Pro is currently best for deep reasoning over large text
  const model = genAI.getGenerativeModel({ model: 'gemini-1.5-pro' });

  const prompt = `
You are a top-tier management consultant analyzing ${companyName} for a ${reportType}.
I am providing you with the latest raw, factual data gathered by a research unit.

Your job is strictly to ANALYZE the data and provide deep insights to populate a 3-part framework: 
1. Market Analysis: Current market size/CAGR, key trends/growth drivers, target audience definitions, market pain points (trust, confusion, price), and 2-3 detailed user personas (motivations, triggers, expectations).
2. Competitor Analysis: Identify top 10 competitors, analyze their product, pricing, market position, marketing/sales strategies, customer feedback/journey, white spaces, and a full SWOT analysis.
3. Go-To-Market (GTM) Strategy: Brand story/tone of voice based on competitive gaps, 3-5 content pillars, key platforms, a 3-month content calendar (themes, formats, platform specific tactics), post-purchase retention ideas, influencer collaboration targets (15 overall and 10 local/regional), offline marketing ideas, and subscription/repeat-purchase hooks.

Do not write the final formatted JSON report, just provide pure, brilliant, incredibly insightful analysis broken down by these sections that goes beyond obvious facts. Be sharp, critical, and highly specific.

RAW FACTS PROVIDED:
========================
${rawData}
========================

YOUR ANALYSIS:
`;

  try {
    const result = await model.generateContent(prompt);
    const response = await result.response;
    return response.text();
  } catch (error) {
    console.error('Error in Gemini Service:', error);
    throw new Error('Failed to analyze data via Gemini');
  }
};
