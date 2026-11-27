// Step 5 — Run rules (code).
// Every rule runs against every matched claim and returns:
//   { rule_id, match, dollars_at_stake, confidence (0–1), evidence: [...] }
//
// PLACEHOLDER: these rules are starter versions built around the questionnaire
// (NSA, CO denials, COB, wrong payer, mismatch, canceled services). Replace the
// logic with your section 4 & 5 rules. Keep the return shape the same and the
// rest of the pipeline keeps working.
//
// Not legal advice: the thresholds and protections encoded here should be
// reviewed against current federal/state rules before going live.

import { val, quote, toCents, centsToDollars, formatMoney } from './fields.js';

// CARC codes that are normal cost sharing or contract terms, not denials.
const COST_SHARE_CODES = new Set(['1', '2', '3']); // deductible, coinsurance, copay
const CONTRACTUAL_CODE = '45'; // charge exceeds the contracted fee
const COB_CODES = new Set(['22']); // may be covered by another payer
const WRONG_PAYER_CODES = new Set(['26', '27', '31']); // before/after coverage, not our member
const NSA_PLANS = new Set(['employer', 'marketplace', 'other']); // NSA doesn't cover Medicare/Medicaid/short-term
const TOLERANCE_CENTS = 100; // ignore differences under $1

// ---------- evidence helpers ----------

function eobEvidence(eobLine, field, labelText) {
  const fld = eobLine.line[field] ?? eobLine.doc[field];
  return {
    source: 'eob', doc_id: eobLine.doc._id, line: eobLine.index + 1,
    label: labelText, value: val(fld), quote: quote(fld),
  };
}

function billEvidence(billLine, field, labelText) {
  const fld = billLine.line[field] ?? billLine.doc[field];
  return {
    source: 'bill', doc_id: billLine.doc._id, line: billLine.index + 1,
    label: labelText, value: val(fld), quote: quote(fld),
  };
}

function answerEvidence(answers, id, labelText) {
  return { source: 'questionnaire', label: labelText, value: answers[id], quote: null, question: id };
}

function adjustmentEvidence(adj) {
  const e = adj.eob_line;
  return {
    source: 'eob', doc_id: e.doc._id, line: e.index + 1,
    label: `Adjustment ${adj.group}-${adj.code}`,
    value: centsToDollars(adj.amount_cents),
    quote: quote(e.line.adjustments),
  };
}

function balanceEvidence(claim) {
  return [
    ...claim.pairs.map((p) => eobEvidence(p.eob, 'patient_responsibility', 'Insurer says you owe')),
    { source: 'bill', label: 'Provider says you owe', value: centsToDollars(claim.bill_balance_cents), quote: null },
  ];
}

const result = (rule, fields) => ({
  rule_id: rule.id,
  match: false,
  dollars_at_stake: 0,
  confidence: 0,
  evidence: [],
  notes: [],
  ...fields,
});

const clamp = (n) => Math.max(0, Math.min(1, Math.round(n * 100) / 100));

/** Amount the provider billed above what the insurer says the patient owes. */
function overbilledCents(claim) {
  if (claim.bill_balance_cents == null || claim.patient_resp_cents == null) return null;
  return Math.max(0, claim.bill_balance_cents - claim.patient_resp_cents);
}

// Confidence penalty for "I'm not sure" answers.
const UNSURE_PENALTY = 0.2;

// ---------- rules ----------

export const RULES = [
  {
    id: 'NSA_EMERGENCY',
    label: 'Surprise bill for emergency care (No Surprises Act)',
    run(claim, { answers }) {
      const notApplicable = result(this, {});
      if (!NSA_PLANS.has(answers.q_plan_type)) return notApplicable;
      if (!['yes', 'unsure'].includes(answers.q_emergency)) return notApplicable;
      if (claim.out_of_network !== true) return notApplicable;
      const over = overbilledCents(claim);
      if (!over || over < TOLERANCE_CENTS) return notApplicable;

      let confidence = 0.9;
      if (answers.q_emergency === 'unsure') confidence -= UNSURE_PENALTY;
      if (answers.q_plan_type === 'other') confidence -= 0.1;
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(over),
        confidence: clamp(confidence),
        evidence: [
          answerEvidence(answers, 'q_emergency', 'Emergency care'),
          ...claim.pairs.map((p) => eobEvidence(p.eob, 'network_status', 'Out-of-network')),
          ...balanceEvidence(claim),
        ],
        notes: ['Emergency care can\'t be balance billed, and consent forms don\'t apply to emergency care.'],
      });
    },
  },

  {
    id: 'NSA_ANCILLARY',
    label: 'Surprise bill from an out-of-network doctor at an in-network facility (No Surprises Act)',
    run(claim, { answers }) {
      const notApplicable = result(this, {});
      if (!NSA_PLANS.has(answers.q_plan_type)) return notApplicable;
      if (answers.q_emergency === 'yes') return notApplicable; // handled by NSA_EMERGENCY
      if (!['yes', 'unsure'].includes(answers.q_facility_in_network)) return notApplicable;
      if (claim.out_of_network !== true) return notApplicable;
      const over = overbilledCents(claim);
      if (!over || over < TOLERANCE_CENTS) return notApplicable;

      let confidence;
      if (answers.q_chose_provider === 'assigned') {
        confidence = 0.85; // ancillary providers can't use consent to balance bill
      } else if (answers.q_signed_consent === 'yes') {
        return notApplicable; // valid notice-and-consent waives protection for a chosen provider
      } else {
        confidence = answers.q_chose_provider === 'chose' ? 0.7 : 0.6;
        if (answers.q_signed_consent === 'unsure') confidence -= UNSURE_PENALTY;
      }
      if (answers.q_facility_in_network === 'unsure') confidence -= UNSURE_PENALTY;

      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(over),
        confidence: clamp(confidence),
        evidence: [
          answerEvidence(answers, 'q_facility_in_network', 'Facility in network'),
          answerEvidence(answers, 'q_chose_provider', 'Picked or assigned'),
          answerEvidence(answers, 'q_signed_consent', 'Signed out-of-network consent'),
          ...claim.pairs.map((p) => eobEvidence(p.eob, 'network_status', 'Out-of-network')),
          ...balanceEvidence(claim),
        ],
      });
    },
  },

  {
    id: 'WRONG_PAYER',
    label: 'Claim sent to the wrong insurance',
    run(claim, { answers }) {
      const coded = claim.adjustments.filter((a) => WRONG_PAYER_CODES.has(a.code));
      const deniedByPlan = claim.plan_paid_cents === 0;
      let confidence = 0;
      if (coded.length) confidence = 0.85;
      else if (answers.q_insurance_changed === 'yes' && deniedByPlan) confidence = 0.55;
      if (!confidence) return result(this, {});
      if (answers.q_insurance_changed === 'no' && coded.length) confidence -= 0.15;

      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(claim.patient_resp_cents ?? 0),
        confidence: clamp(confidence),
        evidence: [
          ...coded.map(adjustmentEvidence),
          answerEvidence(answers, 'q_insurance_changed', 'Insurance changed'),
          ...claim.pairs.map((p) => eobEvidence(p.eob, 'plan_paid', 'Plan paid')),
        ],
      });
    },
  },

  {
    id: 'COB',
    label: 'Denied for "other insurance" (coordination of benefits)',
    run(claim, { answers }) {
      const coded = claim.adjustments.filter((a) => COB_CODES.has(a.code));
      if (!coded.length) return result(this, {});
      const deniedCents = coded.reduce((s, a) => s + (a.amount_cents ?? 0), 0);
      let confidence = answers.q_other_insurance === 'unsure' ? 0.65 : 0.85;
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(Math.min(deniedCents, claim.patient_resp_cents ?? deniedCents)),
        confidence: clamp(confidence),
        evidence: [
          ...coded.map(adjustmentEvidence),
          answerEvidence(answers, 'q_other_insurance', 'Other insurance'),
        ],
        // The action depends on the answer: tell the insurer there is no other
        // coverage, or have the provider bill the other plan first.
        variant: answers.q_other_insurance === 'yes' ? 'bill_other_insurance' : 'cob_update',
      });
    },
  },

  {
    id: 'CO_PATIENT_BILLED',
    label: 'Billed for an amount the provider is contractually required to write off',
    run(claim, { answers }) {
      const co = claim.adjustments.filter((a) => a.group === 'CO' && a.amount_cents > 0);
      if (!co.length) return result(this, {});
      const signedWaiver = answers.q_signed_waiver === 'yes' || answers.q_signed_consent === 'yes';
      // A signed waiver can shift a non-contractual CO denial to the patient; it never shifts CO-45.
      const eligible = co.filter((a) => a.code === CONTRACTUAL_CODE || !signedWaiver);
      const coCents = eligible.reduce((s, a) => s + a.amount_cents, 0);
      const over = overbilledCents(claim);
      const atStake = Math.min(coCents, over ?? 0);
      if (atStake < TOLERANCE_CENTS) return result(this, {});

      let confidence = 0.85;
      const onlyContractual = eligible.every((a) => a.code === CONTRACTUAL_CODE);
      if (!onlyContractual && answers.q_signed_waiver === 'unsure') confidence -= UNSURE_PENALTY;
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(atStake),
        confidence: clamp(confidence),
        evidence: [
          ...eligible.map(adjustmentEvidence),
          answerEvidence(answers, 'q_signed_waiver', 'Signed a payment waiver'),
          ...balanceEvidence(claim),
        ],
      });
    },
  },

  {
    id: 'CANCELED_SERVICE',
    label: "Charged for services you don't recognize",
    run(claim, { answers }) {
      if (answers.q_services_received !== 'no') return result(this, {});
      const flagged = new Set(answers.q_services_flagged ?? []);
      const lines = claim.pairs.filter((p) => flagged.has(p.bill.id)).map((p) => p.bill);
      if (!lines.length) return result(this, {});
      // Dispute what the patient is being charged for those lines, or the full charge if unknown.
      const cents = lines.reduce((s, l) => s + (l.patient_balance_cents ?? l.billed_cents ?? 0), 0);
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(cents),
        confidence: 0.6,
        evidence: [
          answerEvidence(answers, 'q_services_received', 'Recognizes every item'),
          ...lines.map((l) => billEvidence(l, 'description', 'Flagged item')),
        ],
        flagged_lines: lines.map((l) => ({ id: l.id, description: l.description, cents: l.patient_balance_cents ?? l.billed_cents })),
      });
    },
  },

  {
    id: 'BALANCE_MISMATCH',
    label: 'Bill is higher than what your insurer says you owe',
    run(claim) {
      const over = overbilledCents(claim);
      if (!over || over < TOLERANCE_CENTS) return result(this, {});
      // Out-of-network balance billing can be legal outside NSA situations.
      const confidence = claim.out_of_network ? 0.4 : 0.75;
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(over),
        confidence,
        evidence: balanceEvidence(claim),
      });
    },
  },

  {
    id: 'DENIAL_APPEAL',
    label: 'Insurer denied coverage',
    run(claim, { answers }) {
      // Denials the patient is being held responsible for, excluding normal
      // cost sharing and the routing problems handled by COB / WRONG_PAYER.
      const signedWaiver = answers.q_signed_waiver === 'yes';
      const denied = claim.adjustments.filter((a) => {
        if (COST_SHARE_CODES.has(a.code) || COB_CODES.has(a.code) || WRONG_PAYER_CODES.has(a.code)) return false;
        if (a.code === CONTRACTUAL_CODE) return false;
        if (a.group === 'PR') return true;
        return a.group === 'CO' && signedWaiver;
      });
      const cents = denied.reduce((s, a) => s + (a.amount_cents ?? 0), 0);
      if (cents < TOLERANCE_CENTS) return result(this, {});
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(cents),
        confidence: 0.5,
        evidence: denied.map(adjustmentEvidence),
        denial_codes: denied.map((a) => `${a.group}-${a.code}`),
      });
    },
  },
];

// Account-level checks: about the bill as a whole, not one claim.
export const ACCOUNT_RULES = [
  {
    id: 'UNCREDITED_PAYMENT',
    label: "A payment you made isn't showing on the bill",
    run({ answers, docs }) {
      const paidCents = toCents(answers.q_amount_paid);
      const bills = [...docs.bills, ...docs.itemized_bills];
      const credited = bills.map((b) => toCents(val(b.payments_received)));
      if (!paidCents || paidCents < TOLERANCE_CENTS) return result(this, {});
      if (credited.every((c) => c == null)) {
        return result(this, {
          needs: [{
            id: 'payments_unknown',
            message: `You said you've paid ${formatMoney(paidCents)}. We need a statement or receipt that shows your payments so we can check they were credited.`,
            blocking: false,
          }],
        });
      }
      const creditedCents = Math.max(...credited.filter((c) => c != null));
      const missing = paidCents - creditedCents;
      if (missing < TOLERANCE_CENTS) return result(this, {});
      return result(this, {
        match: true,
        dollars_at_stake: centsToDollars(missing),
        confidence: 0.7,
        evidence: [
          answerEvidence(answers, 'q_amount_paid', 'You told us you paid'),
          ...bills.map((b) => ({
            source: 'bill', doc_id: b._id, label: 'Payments on the bill',
            value: val(b.payments_received), quote: quote(b.payments_received),
          })),
        ],
      });
    },
  },
];

export function runRules(claim, ctx) {
  return RULES.map((rule) => rule.run(claim, ctx));
}

export function runAccountRules(ctx) {
  return ACCOUNT_RULES.map((rule) => rule.run(ctx));
}

export function ruleLabel(id) {
  return [...RULES, ...ACCOUNT_RULES].find((r) => r.id === id)?.label ?? id;
}
