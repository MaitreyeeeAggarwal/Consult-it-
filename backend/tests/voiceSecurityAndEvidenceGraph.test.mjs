import assert from 'node:assert/strict';
import {
  buildWsToken,
  verifyWsToken,
  maskPhoneNumber,
} from '../services/voice/twilioService.js';
import { StartCallRequestSchema } from '../services/voice/voiceSchemas.js';
import { evaluateHypothesisStatusFromEvidence } from '../repositories/evidenceGraphRepository.js';

process.env.VOICE_WS_SECRET = 'unit-test-secret-key';

// 1. Bare boolean explicitParticipantConsent is NOT sufficient proof of contact consent
{
  const rejected = StartCallRequestSchema.safeParse({
    campaignId: 'camp_1',
    toPhoneNumber: '+14155550123',
    explicitParticipantConsent: true,
  });
  assert.equal(rejected.success, false, 'Bare boolean must not be accepted as proof of contact consent');

  const accepted = StartCallRequestSchema.safeParse({
    campaignId: 'camp_1',
    toPhoneNumber: '+14155550123',
    contactConsent: {
      granted: true,
      consentSource: 'written_opt_in',
      purpose: 'Pilot product discovery interview',
      wordingShown: 'I agree to be called by ConsultIt AI interviewer for a 15-minute research call.',
    },
  });
  assert.equal(accepted.success, true, 'Structured contactConsent proof should be accepted');
}

// 2. Single-session WS token: valid once, blocks replay, cross-interview reuse, callSid mismatch & expiry
{
  const nowSec = Math.floor(Date.now() / 1000);
  const tok = buildWsToken('int_A', { callSid: 'CA_1', ttlSeconds: 120 });
  assert.ok(tok && tok.includes('.'));

  // Cross-interview reuse blocked
  assert.equal(verifyWsToken('int_B', tok, { consumeJti: false, nowSeconds: nowSec }), false);
  // CallSid mismatch blocked
  assert.equal(verifyWsToken('int_A', tok, { expectedCallSid: 'CA_OTHER', consumeJti: false, nowSeconds: nowSec }), false);
  // Expired token blocked
  assert.equal(verifyWsToken('int_A', tok, { consumeJti: false, nowSeconds: nowSec + 999 }), false);
  // Valid first use succeeds & consumes jti
  assert.equal(verifyWsToken('int_A', tok, { expectedCallSid: 'CA_1', consumeJti: true, nowSeconds: nowSec }), true);
  // Replay blocked!
  assert.equal(verifyWsToken('int_A', tok, { expectedCallSid: 'CA_1', consumeJti: true, nowSeconds: nowSec }), false);
}

// 3. Phone redaction helper
{
  const masked = maskPhoneNumber('+14155550123');
  assert.equal(masked.includes('55501'), false);
  assert.ok(masked.startsWith('+14') && masked.endsWith('23'));
}

// 4. Evidence graph hypothesis guardrails
{
  const nodes = new Map([
    ['ev_syn', { sourceType: 'synthetic', verificationStatus: 'verified', participantId: 'syn_1' }],
    ['ev_p1', { sourceType: 'real_primary', verificationStatus: 'verified', participantId: 'part_1' }],
    ['ev_p2', { sourceType: 'real_primary', verificationStatus: 'verified', participantId: 'part_2' }],
    ['ev_p3', { sourceType: 'real_primary', verificationStatus: 'verified', participantId: 'part_3' }],
  ]);

  // Synthetic evidence alone NEVER promotes a hypothesis
  const synRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_syn' }],
    nodesById: nodes,
  });
  assert.equal(synRes.status, 'untested');

  // Single participant agreeing stays inconclusive (individual level)
  const oneRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_p1' }],
    nodesById: nodes,
  });
  assert.equal(oneRes.status, 'inconclusive');
  assert.equal(oneRes.evidenceLevel, 'individual');

  // Two independent verified participants promote to RECURRING only (NEVER auto-promote to population!)
  const twoRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_p1' }, { evidenceId: 'ev_p2' }],
    nodesById: nodes,
  });
  assert.equal(twoRes.status, 'supported');
  assert.equal(twoRes.evidenceLevel, 'recurring');
  assert.notEqual(twoRes.evidenceLevel, 'population');
  assert.equal(twoRes.supportingParticipantCount, 2);

  // Explicit segment coverage yields segment level (still not population)
  const segRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_p1' }, { evidenceId: 'ev_p2' }],
    nodesById: nodes,
    samplingContext: { sampleSize: 8, segmentCoverage: 'SME mortgage brokers (AU)' },
  });
  assert.equal(segRes.evidenceLevel, 'segment');
  assert.equal(segRes.sampleSize, 8);

  // Representative sampling with adequate sample size enables population level
  const popRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_p1' }, { evidenceId: 'ev_p2' }],
    nodesById: nodes,
    samplingContext: {
      sampleSize: 40,
      segmentCoverage: 'SME mortgage brokers (AU)',
      representativeSamplingVerified: true,
    },
  });
  assert.equal(popRes.evidenceLevel, 'population');

  // Mixed evidence stays inconclusive
  const mixedRes = evaluateHypothesisStatusFromEvidence({
    supportingEdges: [{ evidenceId: 'ev_p1' }, { evidenceId: 'ev_p2' }],
    contradictingEdges: [{ evidenceId: 'ev_p3' }],
    nodesById: nodes,
  });
  assert.equal(mixedRes.status, 'inconclusive');
  assert.equal(mixedRes.contradictingParticipantCount, 1);
}

console.log('ALL_VOICE_SECURITY_AND_EVIDENCE_GRAPH_TESTS_PASSED');
