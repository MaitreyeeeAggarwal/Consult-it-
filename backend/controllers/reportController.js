import { supabase, isSupabaseConfigured, classifyPersistenceError, checkSupabaseHealth } from '../config/db.js';
import { orchestrateAgents, answerFollowUpQuestion } from '../services/agentEngine.js';
import { getLLMHealthSnapshot } from '../services/llmRouter.js';

function classifyError(error) {
  if (error?.code === 'INSUFFICIENT_SOURCES') {
    return {
      status: 422,
      code: 'INSUFFICIENT_SOURCES',
      userMessage: error.message,
    };
  }

  const msg = (error?.message || '').toLowerCase();
  const isRateLimit =
    msg.includes('rate-limited') ||
    msg.includes('quota') ||
    msg.includes('429') ||
    msg.includes('overloaded') ||
    msg.includes('capacity') ||
    msg.includes('resource exhausted') ||
    msg.includes('too many requests');

  const isServiceDown =
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('econnrefused') ||
    msg.includes('busy');

  const status = isRateLimit ? 429 : isServiceDown ? 503 : 500;
  const userMessage = isRateLimit
    ? 'The AI Engine is currently rate-limited. Please wait a minute and try again.'
    : isServiceDown
    ? 'The AI research service is temporarily unreachable. Please try again shortly.'
    : `Research pipeline error: ${error.message}`;

  return { status, code: error?.code || 'PIPELINE_ERROR', userMessage };
}

function resolveEffectiveGeo(geography, city) {
  const cleanCity = String(city || '').trim();
  const cleanGeo = String(geography || 'Global Markets').trim();
  if (!cleanCity) return cleanGeo;
  if (cleanGeo.toLowerCase() === 'global markets') return cleanCity;
  return `${cleanCity}, ${cleanGeo}`;
}

export const generateReport = async (req, res) => {
  try {
    const {
      company,
      type = 'Entire Report',
      geography = 'Global Markets',
      city = '',
      depth = 'detailed',
      website = '',
      description = '',
      knownCompetitors = '',
      competitors = '',
    } = req.body;

    if (!company || !company.trim()) {
      return res.status(400).json({ error: 'Company name is required' });
    }

    const effectiveGeo = resolveEffectiveGeo(geography, city);
    const reportJSON = await orchestrateAgents(company.trim(), type, effectiveGeo, depth, null, {
      website,
      description,
      knownCompetitors: knownCompetitors || competitors,
    });
    const finalReportJSON = reportJSON.sections ? reportJSON : { sections: reportJSON };

    res.json({
      message: 'Report generated successfully via Grounded Multi-Agent pipeline',
      company: company.trim(),
      type,
      geography: effectiveGeo,
      depth,
      report: finalReportJSON,
    });
  } catch (error) {
    console.error('Error in Agent Orchestration:', error);
    const { status, code, userMessage } = classifyError(error);
    res.status(status).json({
      code,
      error: userMessage,
      details: error.message,
      stack: process.env.NODE_ENV !== 'production' ? error.stack : undefined,
    });
  }
};

export const generateReportStream = async (req, res) => {
  const {
    company,
    type = 'Entire Report',
    geography = 'Global Markets',
    city = '',
    depth = 'detailed',
    website = '',
    description = '',
    knownCompetitors = '',
    competitors = '',
  } = req.body || {};

  if (!company || !company.trim()) {
    return res.status(400).json({ error: 'Company name is required' });
  }

  const effectiveGeo = resolveEffectiveGeo(geography, city);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
    }
  });

  const sendEvent = (eventName, payload) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  // Send immediate SSE comment + periodic heartbeat to keep proxies/browsers alive
  if (!closed) res.write(': connected\n\n');
  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': heartbeat\n\n');
    }
  }, 12000);

  try {
    const reportJSON = await orchestrateAgents(
      company.trim(),
      type,
      effectiveGeo,
      depth,
      (progressEvent) => sendEvent('progress', progressEvent),
      {
        website,
        description,
        knownCompetitors: knownCompetitors || competitors,
      }
    );

    const finalReportJSON = reportJSON.sections ? reportJSON : { sections: reportJSON };

    sendEvent('complete', {
      message: 'Report generated successfully',
      company: company.trim(),
      type,
      geography: effectiveGeo,
      depth,
      report: finalReportJSON,
    });
    res.end();
  } catch (error) {
    console.error('Error in Streaming Orchestration:', error);
    const { code, userMessage } = classifyError(error);
    sendEvent('error', { code, error: userMessage, details: error.message });
    res.end();
  } finally {
    clearInterval(heartbeat);
  }
};

export const askFollowUp = async (req, res) => {
  try {
    const { report, company, type, geography, question, history } = req.body || {};
    if (!question || !question.trim() || !report) {
      return res.status(400).json({ error: 'Report context and question are required' });
    }
    const result = await answerFollowUpQuestion({
      report,
      company: company || report?.meta?.company || 'Target Company',
      type: type || report?.meta?.type || 'Strategic Analysis',
      geography: geography || report?.meta?.geography || 'Global Markets',
      question: question.trim(),
      history,
    });
    res.json(result);
  } catch (error) {
    console.error('Error in Follow-Up Q&A:', error);
    const { status, userMessage } = classifyError(error);
    res.status(status).json({ error: userMessage, details: error.message });
  }
};

async function withTransientRetry(fn, { retries = 2, baseDelayMs = 400 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const info = classifyPersistenceError(err);
      if (!info.retryable || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

export const getHealth = async (_req, res) => {
  const dbHealth = await checkSupabaseHealth();
  res.status(dbHealth.ok ? 200 : 503).json({
    ok: dbHealth.ok,
    supabase: dbHealth,
    llmRouter: getLLMHealthSnapshot(),
    timestamp: new Date().toISOString(),
  });
};

export const saveReport = async (req, res) => {
  try {
    if (!isSupabaseConfigured) {
      return res.status(503).json({
        persistence_status: 'FAILED',
        code: 'SUPABASE_NOT_CONFIGURED',
        retryable: false,
        error: 'Supabase is not configured in backend/.env. Report remains saved locally in your browser.',
      });
    }

    // Derive owner identity strictly from verified Supabase Auth token — never from req.body!
    const verifiedUserId = req.user?.id;
    if (!verifiedUserId) {
      return res.status(401).json({
        persistence_status: 'FAILED',
        code: 'AUTH_REQUIRED',
        retryable: false,
        error: 'Authentication required to save a report.',
      });
    }

    const { company, report, report_type, geography, depth } = req.body;

    // Store geography, depth & persisted status inside content JSONB for schema compatibility
    const enrichedContent =
      report && typeof report === 'object'
        ? {
            ...report,
            persistence_status: 'SAVED',
            meta: {
              ...(report.meta || {}),
              company: report.meta?.company || company,
              type: report.meta?.type || report_type,
              geography: report.meta?.geography || geography || 'Global Markets',
              depth: report.meta?.depth || depth || 'detailed',
              persistence_status: 'SAVED',
            },
          }
        : report;

    const { data, error } = await withTransientRetry(async () => {
      const result = await supabase
        .from('reports')
        .insert([{ user_id: verifiedUserId, company, content: enrichedContent, report_type }])
        .select();
      if (result.error) throw result.error;
      return result;
    });

    if (error) throw error;

    res.status(201).json({
      message: 'Report saved successfully',
      persistence_status: 'SAVED',
      data,
    });
  } catch (error) {
    console.error('Error saving report:', error);
    const info = classifyPersistenceError(error);
    res.status(info.retryable ? 503 : 500).json({
      persistence_status: 'FAILED',
      code: info.code,
      retryable: info.retryable,
      error: info.userMessage,
      details: error.message,
    });
  }
};

export const getReports = async (req, res) => {
  try {
    if (!isSupabaseConfigured) {
      return res.status(503).json({
        persistence_status: 'FAILED',
        code: 'SUPABASE_NOT_CONFIGURED',
        retryable: false,
        error: 'Supabase is not configured.',
        data: [],
      });
    }

    // Derive owner identity strictly from verified Supabase Auth token — never from req.query!
    const verifiedUserId = req.user?.id;
    if (!verifiedUserId) {
      return res.status(401).json({
        persistence_status: 'FAILED',
        code: 'AUTH_REQUIRED',
        retryable: false,
        error: 'Authentication required to fetch reports.',
        data: [],
      });
    }

    const { data } = await withTransientRetry(async () => {
      const result = await supabase
        .from('reports')
        .select('*')
        .eq('user_id', verifiedUserId)
        .order('created_at', { ascending: false });
      if (result.error) throw result.error;
      return result;
    });

    res.status(200).json(data || []);
  } catch (error) {
    console.error('Error fetching reports:', error);
    const info = classifyPersistenceError(error);
    res.status(info.retryable ? 503 : 500).json({
      persistence_status: 'FAILED',
      code: info.code,
      retryable: info.retryable,
      error: info.userMessage,
      details: error.message,
    });
  }
};
