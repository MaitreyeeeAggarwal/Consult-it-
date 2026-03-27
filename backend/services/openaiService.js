import OpenAI from 'openai';
import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * Service to format the final report seamlessly into JSON using OpenAI's fast parsing.
 * Falls back to Gemini if the OpenAI API key is missing or fails.
 */
export const formatFinalReport = async (companyName, reportType, rawData, analysisData) => {
  const apiKey = process.env.OPENAI_API_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;

  const systemPrompt = `
You are the lead presentation designer and copywriter for a premium consulting firm.
You are given Raw Facts (from Perplexity) and Deep Analysis (from Gemini).
Your job is to synthesize these into a beautiful, cohesive, executive-ready report in strict JSON format.

The JSON object MUST map directly to this TypeScript interface (DO NOT deviative, DO NOT output markdown code blocks wrapping the json, just the raw json):
{
  "market_analysis": {
    "market_review_and_analysis": {
       "current_market_size_and_cagr": "Current market size and CAGR...",
       "key_trends_and_growth_drivers": "Identify key trends and growth drivers..."
    },
    "target_audience": "Define the target audience...",
    "key_market_pain_points": {
      "trust_and_credibility": "Pain points related to trust and credibility...",
      "confusion": "Pain points related to confusion...",
      "price_sensitivity": "Pain points related to price sensitivity..."
    },
    "detailed_user_personas": [
      {
        "name": "Persona 1",
        "motivations": "...",
        "buying_triggers": "...",
        "content_preferences": "...",
        "brand_expectations": "..."
      }
    ]
  },
  "competitor_analysis": {
    "competitor_identification": ["Competitor 1", "Competitor 2", "... top 10 competitors based on revenue"],
    "product_analysis": "...",
    "pricing": "...",
    "market_position": "...",
    "marketing": "...",
    "sales_strategy": "...",
    "customer_feedback": "...",
    "customer_journey": "...",
    "white_spaces": "...",
    "swot": {
       "strengths": ["..."],
       "weaknesses": ["..."],
       "opportunities": ["..."],
       "threats": ["..."]
    }
  },
  "go_to_market_strategy": {
    "brand_story_and_tone_of_voice": "who are we speaking to, emotional angle of the brand, how we want to sound (friendly, expert, bold etc.) based on competitive gaps",
    "content_pillars": ["Pillar 1", "Pillar 2", "Pillar 3"],
    "key_platforms_for_content": ["Insta", "Facebook", "Youtube"],
    "three_month_content_calendar": {
       "themes": ["..."],
       "post_formats": ["..."],
       "platform_specific_recommendations": {
         "instagram_facebook": "...",
         "youtube": "..."
       }
    },
    "post_purchase_content": "After purchase communication & Retention ideas",
    "influencer_and_collaboration": {
      "overall_influencers_to_target": ["... identify 15 overall"],
      "ncr_influencers_apt_for_brand": ["... identify 10 NCR influencers apt for the brand"]
    },
    "offline_marketing": {
      "locations": ["pet cafes", "vet clinics", "adoption events"],
      "execution_idea": "..."
    },
    "subscription_or_repeat_purchase_hooks": {
      "reorder_frequency_analysis": "...",
      "proposed_model": "...",
      "basic_incentive": "...",
      "messaging_hook": "..."
    }
  }
}

Ensure the tone is highly professional. Synthesize data to strictly fit this structure.
`;

  const userPrompt = `
COMPANY: ${companyName}
REPORT TYPE: ${reportType}

RAW FACTS (from Researcher):
${rawData}

DEEP ANALYSIS (from Analyst):
${analysisData}

FORMAT THIS INTO THE REQUIRED JSON.
`;

  if (apiKey) {
    const openai = new OpenAI({ apiKey });
    try {
      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini', // Exceptionally fast and cheap for JSON formatting
        response_format: { type: 'json_object' }, 
        temperature: 0.2, // Keep it deterministic
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      });

      return JSON.parse(response.choices[0].message.content);
    } catch (error) {
      console.error('Error in OpenAI Service:', error);
      if (!geminiApiKey) throw new Error('Failed to format report via OpenAI');
      console.log('Falling back to Gemini after OpenAI error...');
    }
  }

  if (geminiApiKey) {
    try {
      console.log('Using Gemini as fallback for formatting report...');
      const genAI = new GoogleGenerativeAI(geminiApiKey);
      const model = genAI.getGenerativeModel({ 
        model: 'gemini-1.5-flash',
        generationConfig: { responseMimeType: "application/json" }
      });
      
      const prompt = `${systemPrompt}\n\n${userPrompt}`;
      const result = await model.generateContent(prompt);
      const response = await result.response;
      
      const text = response.text();
      // Occasionally Gemini might still return blockticks even with responseMimeType
      const cleanedText = text.replace(/```(json)?|```/g, '').trim();
      return JSON.parse(cleanedText);
    } catch (geminiError) {
      console.error('Error in Gemini Fallback for formatting:', geminiError);
      throw new Error('Failed to format report via OpenAI and Gemini fallback');
    }
  }

  throw new Error('No API keys available for formatting final report');
};
