// Step 6 — Pick actions (code).
// Order the rule matches and produce one diagnosis per claim.
//
// PLACEHOLDER ordering: replace PRIORITY / MIN_CONFIDENCE with section 6 of your spec.
// Current logic:
//   1. Drop matches below MIN_CONFIDENCE.
//   2. Routing problems first (wrong payer, other insurance), because the claim
//      has to be reprocessed by the right plan before anything else matters.
//   3. Then legal protections (NSA), then billing errors, then appeals.
//   4. Ties broken by expected value = dollars_at_stake × confidence.

import { addDays, val, normalizeClaimNumber, normalizeDate } from './fields.js';

export const MIN_CONFIDENCE = 0.4;

export const PRIORITY = [
  'WRONG_PAYER',
  'COB',
  'NSA_EMERGENCY',
  'NSA_ANCILLARY',
  'CO_PATIENT_BILLED',
  'CANCELED_SERVICE',
  'BALANCE_MISMATCH',
  'DENIAL_APPEAL',
];

/** What each action means to the patient, who it's sent to, and which letter template it uses. */
export const ACTIONS = {
  rebill_correct_insurer: {
    title: 'Have the provider bill your correct insurance',
    recipient: 'provider',
    summary: 'Your insurer says you weren\'t covered by them on this date. The provider should send the claim to the plan you had then.',
  },
  cob_update: {
    title: 'Tell your insurer you have no other coverage',
    recipient: 'insurer',
    summary: 'Your insurer held this claim because it thinks another plan should pay first. Once you confirm you have no other coverage, it should reprocess the claim.',
  },
  bill_other_insurance: {
    title: 'Have the provider bill your other insurance first',
    recipient: 'provider',
    summary: 'Your other plan should be billed first. Then this plan pays its share after that.',
  },
  nsa_dispute: {
    title: 'Dispute a surprise bill under the No Surprises Act',
    recipient: 'provider',
    summary: 'Federal law limits what you can be charged here to your in-network cost share. The extra amount shouldn\'t be billed to you.',
  },
  provider_billing_dispute: {
    title: 'Ask the provider to correct the bill',
    recipient: 'provider',
    summary: 'The bill asks for more than your insurer says you owe.',
  },
  canceled_service_dispute: {
    title: 'Dispute charges for services you didn\'t receive',
    recipient: 'provider',
    summary: 'Ask the provider to remove or explain charges you don\'t recognize.',
  },
  internal_appeal: {
    title: 'File an internal appeal with your insurer',
    recipient: 'insurer',
    summary: 'Your insurer denied coverage. You have the right to ask it to reconsider.',
  },
  payment_credit_request: {
    title: 'Ask the provider to credit your payment',
    recipient: 'provider',
    summary: 'A payment you made isn\'t reflected on your bill.',
  },
};

const RULE_TO_ACTION = {
  WRONG_PAYER: 'rebill_correct_insurer',
  COB: 'cob_update', // or result.variant
  NSA_EMERGENCY: 'nsa_dispute',
  NSA_ANCILLARY: 'nsa_dispute',
  CO_PATIENT_BILLED: 'provider_billing_dispute',
  CANCELED_SERVICE: 'canceled_service_dispute',
  BALANCE_MISMATCH: 'provider_billing_dispute',
  DENIAL_APPEAL: 'internal_appeal',
  UNCREDITED_PAYMENT: 'payment_credit_request',
};

export function actionFor(result) {
  return result.variant ?? RULE_TO_ACTION[result.rule_id];
}

const expectedValue = (r) => r.dollars_at_stake * r.confidence;

/** Sort matching results by priority, then expected value. */
export function orderMatches(results) {
  const rank = (id) => {
    const i = PRIORITY.indexOf(id);
    return i === -1 ? PRIORITY.length : i;
  };
  return results
    .filter((r) => r.match)
    .sort((a, b) => rank(a.rule_id) - rank(b.rule_id) || expectedValue(b) - expectedValue(a));
}

/** One diagnosis per claim. */
export function pickDiagnosis(results, claim, ctx) {
  const ordered = orderMatches(results);
  const eligible = ordered.filter((r) => r.confidence >= MIN_CONFIDENCE);
  if (!eligible.length) {
    return {
      action: 'none',
      title: 'No problems found',
      summary: 'We didn\'t find a billing error or a denial we can challenge on this claim.',
      dollars_at_stake: 0,
      confidence: null,
      primary: null,
      alternatives: ordered,
    };
  }
  const [primary, ...alternatives] = eligible;
  const action = actionFor(primary);
  return {
    action,
    ...ACTIONS[action],
    rule_id: primary.rule_id,
    dollars_at_stake: primary.dollars_at_stake,
    confidence: primary.confidence,
    primary,
    alternatives: [...alternatives, ...ordered.filter((r) => r.confidence < MIN_CONFIDENCE)],
    deadline: deadlineFor(action, claim, ctx),
  };
}

/** Find the denial letter for this claim (same claim number, or same date of service). */
export function denialLetterFor(claim, docs) {
  const cn = normalizeClaimNumber(claim.claim_number);
  return docs.denial_letters.find((d) => cn && normalizeClaimNumber(val(d.claim_number)) === cn)
    ?? docs.denial_letters.find((d) => normalizeDate(val(d.date_of_service)) === claim.date_of_service)
    ?? null;
}

/**
 * Appeal deadline. PLACEHOLDER: employer and marketplace plans generally allow
 * 180 days from the denial notice for an internal appeal. Uses the date printed
 * on the denial letter when there is one.
 */
export function deadlineFor(action, claim, { docs, answers }) {
  if (action !== 'internal_appeal' && action !== 'cob_update') return null;
  const letter = denialLetterFor(claim, docs);
  const printed = normalizeDate(val(letter?.appeal_deadline));
  if (printed) return { date: printed, basis: 'Printed on your denial letter' };
  if (!['employer', 'marketplace'].includes(answers.q_plan_type)) return null;
  const from = normalizeDate(val(letter?.denial_date)) ?? normalizeDate(val(claim.eob_doc.date_processed));
  if (!from) return null;
  return { date: addDays(from, 180), basis: '180 days from the denial notice' };
}
