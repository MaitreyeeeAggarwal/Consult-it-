import OpenAI from 'openai';
import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * Extract JSON from a string that may have markdown code fences.
 */
function extractJSON(text) {
  const cleaned = text.replace(/```(json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end !== -1) {
    return JSON.parse(cleaned.slice(start, end + 1));
  }
  return JSON.parse(cleaned);
}

/**
 * Try calling a specific Gemini model, without JSON mode, using prompt enforcement.
 */
async function tryGemini(geminiKey, modelName, prompt) {
  const genAI = new GoogleGenerativeAI(geminiKey);
  const model = genAI.getGenerativeModel({ model: modelName });
  const fullPrompt = `You are a top-tier management consultant.
IMPORTANT: Your response must be ONLY valid JSON. No prose, no markdown, no code fences, no explanations. Just the raw JSON object.

${prompt}`;
  const result = await model.generateContent(fullPrompt);
  const text = result.response.text();
  return extractJSON(text);
}

/**
 * Universal AI calling function to return structured JSON.
 * Tries OpenAI first, then falls back through Gemini model chain.
 */
export const callAI = async (prompt) => {
  const openAiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  // 1. Try OpenAI
  if (openAiKey) {
    try {
      console.log('Dispatching via OpenAI gpt-4o-mini...');
      const openai = new OpenAI({ apiKey: openAiKey });
      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [
          { role: 'system', content: 'You are a top-tier management consultant. Output ONLY the requested JSON structure.' },
          { role: 'user', content: prompt }
        ]
      });
      return JSON.parse(response.choices[0].message.content);
    } catch (error) {
      console.error('OpenAI Error:', error.message);
      if (!geminiKey) throw error;
      console.log('Falling back to Gemini...');
    }
  }

  // 2. Try Gemini with model fallback chain
  if (geminiKey) {
    const models = ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-2.0-flash'];
    for (const modelName of models) {
      try {
        console.log(`Trying Gemini model: ${modelName}...`);
        const result = await tryGemini(geminiKey, modelName, prompt);
        console.log(`✓ Success with ${modelName}`);
        return result;
      } catch (error) {
        const isQuota =
          error.message?.includes('quota') ||
          error.message?.includes('429') ||
          error.message?.includes('RESOURCE_EXHAUSTED');
        console.error(`${modelName} failed: ${error.message?.slice(0, 120)}`);
        if (!isQuota) throw error; // non-quota errors are fatal
        console.log(`Quota exhausted for ${modelName}, trying next model...`);
      }
    }
    throw new Error('All Gemini models have exhausted their free-tier quota. Please try again tomorrow or add an OpenAI API key.');
  }

  throw new Error('No AI API keys configured. Set GEMINI_API_KEY or OPENAI_API_KEY in backend/.env');
};
