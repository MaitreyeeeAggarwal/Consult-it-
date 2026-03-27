import axios from 'axios';
import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * Service to interact with Perplexity API for gathering facts.
 * Uses sonar-pro or an equivalent robust model to search the web based on a prompt.
 * Falls back to Gemini if the Perplexity API key is missing or fails.
 */
export const gatherCompanyData = async (companyName, reportType) => {
  const apiKey = process.env.PERPLEXITY_API_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;

  // Hardcode user prompt based on report type, telling Perplexity exactly what data to find
  const query = `Find the most recent, factual, and detailed information about ${companyName}.
Focus on data relevant to a ${reportType}. 
Include recent news, financials, market position, and competitors. Provide raw, extensive facts, numbers, and sources. Do not write a summary, just give me the raw structured data.`;

  if (apiKey) {
    const options = {
      method: 'POST',
      url: 'https://api.perplexity.ai/chat/completions',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`
      },
      data: {
        model: 'sonar-pro', // High-tier internet connected model
        messages: [
          { role: 'system', content: 'You are an expert financial and market researcher.' },
          { role: 'user', content: query }
        ]
      }
    };

    try {
      const response = await axios.request(options);
      return response.data.choices[0].message.content;
    } catch (error) {
      console.error('Error in Perplexity Service:', error?.response?.data || error.message);
      if (!geminiApiKey) throw new Error('Failed to retrieve facts from Perplexity');
      console.log('Falling back to Gemini after Perplexity error...');
    }
  }

  if (geminiApiKey) {
    try {
      console.log('Using Gemini (with Google Search) as fallback for gathering company data...');
      const genAI = new GoogleGenerativeAI(geminiApiKey);
      
      // Enable Google Search grounding to simulate Perplexity's web search capabilities
      const model = genAI.getGenerativeModel({ 
        model: 'gemini-1.5-pro',
        tools: [
          {
            googleSearch: {}
          }
        ]
      });
      
      const prompt = `You are an expert financial and market researcher. \n\n${query}`;
      
      const result = await model.generateContent(prompt);
      const response = await result.response;
      return response.text();
    } catch (geminiError) {
      console.error('Error in Gemini Fallback for gathering data:', geminiError);
      throw new Error('Failed to retrieve facts from Perplexity and Gemini fallback');
    }
  }

  throw new Error('No API keys available for gathering company data');
};
