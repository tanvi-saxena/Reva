// Step 7 — Draft.
// In production the AI fills the letter template for the chosen action using
// ONLY the facts below. Until the AI is connected, fillTemplate() does a plain
// placeholder fill so the whole pipeline works end to end.
//
// `buildFacts` is the contract: every fact comes from the extracted JSON or is
// computed from it. Nothing else should go into a letter. Missing facts show up
// as [MISSING: ...] so they can't silently be invented.
//
// PLACEHOLDER: replace TEMPLATES with the section 7 templates from your spec.

import { val, formatMoney, formatDate, toCents } from './fields.js';
import { denialLetterFor } from './actions.js';

export function buildFacts(claim, diagnosis, ctx) {
  const { docs, today } = ctx;
  const eob = claim.eob_doc;
  const bill = claim.pairs[0]?.bill.doc;
  const letter = denialLetterFor(claim, docs);
  const primary = diagnosis.primary ?? {};
  const flagged = primary.flagged_lines ?? [];

  return {
    today: formatDate(today),
    patient_name: val(eob.patient_name) ?? val(bill?.patient_name),
    member_id: val(eob.member_id) ?? val(letter?.member_id),
    payer_name: val(eob.payer_name) ?? val(letter?.payer_name),
    plan_name: val(eob.plan_name) ?? val(letter?.plan_name),
    provider_name: claim.provider_name,
    account_number: val(bill?.account_number),
    claim_number: claim.claim_number,
    date_of_service: formatDate(claim.date_of_service),
    services: claim.pairs.map((p) => p.eob.description).join(', '),
    billed_total: formatMoney(claim.billed_cents),
    patient_resp_per_eob: formatMoney(claim.patient_resp_cents),
    bill_balance: formatMoney(claim.bill_balance_cents),
    amount_disputed: formatMoney(toCents(diagnosis.dollars_at_stake)),
    denial_date: val(letter?.denial_date) ? formatDate(val(letter.denial_date)) : null,
    denial_reason: val(letter?.denial_reason),
    denial_codes: (primary.denial_codes ?? []).join(', ') || null,
    appeal_deadline: diagnosis.deadline ? formatDate(diagnosis.deadline.date) : null,
    flagged_services: flagged.map((l) => `- ${l.description} (${formatMoney(l.cents)})`).join('\n') || null,
    corrected_balance: claim.bill_balance_cents != null
      ? formatMoney(Math.max(0, claim.bill_balance_cents - toCents(diagnosis.dollars_at_stake)))
      : null,
  };
}

const HEADER = `{{today}}

RE: Patient {{patient_name}}
Member ID: {{member_id}}
Claim number: {{claim_number}}
Date of service: {{date_of_service}}
Provider: {{provider_name}}`;

const PROVIDER_HEADER = `${HEADER}
Account number: {{account_number}}

To the billing department at {{provider_name}}:`;

const INSURER_HEADER = `${HEADER}
Plan: {{plan_name}}

To {{payer_name}}:`;

const SIGNOFF = `

Thank you,
{{patient_name}}`;

export const TEMPLATES = {
  nsa_dispute: `${PROVIDER_HEADER}

I am writing about a bill for {{bill_balance}} for services on {{date_of_service}}. {{payer_name}} processed this claim and says my responsibility is {{patient_resp_per_eob}}.

These services are protected under the federal No Surprises Act. I can only be billed my in-network cost share, which is the amount on my Explanation of Benefits. The remaining {{amount_disputed}} should not be billed to me.

Please correct my balance to {{corrected_balance}} and send me an updated statement. Please put this account on hold and do not send it to collections while this is reviewed.${SIGNOFF}`,

  provider_billing_dispute: `${PROVIDER_HEADER}

My bill shows a balance of {{bill_balance}} for services on {{date_of_service}}. My Explanation of Benefits from {{payer_name}} shows that my responsibility for this claim is {{patient_resp_per_eob}}.

The difference of {{amount_disputed}} should not be billed to me. If you believe I owe more than my Explanation of Benefits shows, please send me an itemized explanation.

Please correct my balance to {{corrected_balance}} and send me an updated statement. Please put this account on hold and do not send it to collections while this is reviewed.${SIGNOFF}`,

  canceled_service_dispute: `${PROVIDER_HEADER}

I am disputing the following charges on my bill for {{date_of_service}}. I do not recognize them and do not believe I received these services:

{{flagged_services}}

Please remove these charges, or send me the medical record documentation showing they were provided. Please put this account on hold and do not send it to collections while this is reviewed.${SIGNOFF}`,

  rebill_correct_insurer: `${PROVIDER_HEADER}

{{payer_name}} denied this claim because I was not covered by that plan on {{date_of_service}}. I had different insurance at that time.

Please submit this claim to my correct insurance plan and remove the {{amount_disputed}} balance from my account until it has been processed. Please put this account on hold and do not send it to collections while this is resolved.${SIGNOFF}`,

  cob_update: `${INSURER_HEADER}

This claim was not paid because your records suggest I may have other health insurance. I do not have any other health coverage. Please update my coordination of benefits information and reprocess this claim.

The amount currently being held as my responsibility is {{amount_disputed}}.${SIGNOFF}`,

  bill_other_insurance: `${PROVIDER_HEADER}

{{payer_name}} says another health plan I have should be billed first for this claim. Please submit the claim to my other insurance as primary, then to {{payer_name}} as secondary, and remove the {{amount_disputed}} balance until both have processed it. Please put this account on hold while this is resolved.${SIGNOFF}`,

  internal_appeal: `${INSURER_HEADER}

I am requesting an internal appeal of your decision dated {{denial_date}} to deny coverage for services on {{date_of_service}} ({{services}}). The denial reason given was: {{denial_reason}} (codes: {{denial_codes}}).

I am asking you to reverse this decision and cover these services. The amount in dispute is {{amount_disputed}}. Please also send me a copy of my claim file and the plan rules used to make this decision.

I am filing before the appeal deadline of {{appeal_deadline}}.${SIGNOFF}`,

  payment_credit_request: `{{today}}

RE: Patient {{patient_name}}
Account number: {{account_number}}

To the billing department at {{provider_name}}:

I have paid {{amount_paid}} toward this account, but my statement only shows {{payments_credited}} in payments. Please apply the missing {{amount_disputed}} to my account and send me an updated statement.${SIGNOFF}`,
};

/** Replace {{fact}} placeholders. Unknown facts become [MISSING: fact]. */
export function fillTemplate(template, facts) {
  const missing = new Set();
  const text = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const v = facts[key];
    if (v == null || v === '' || v === '—') {
      missing.add(key);
      return `[MISSING: ${key.replace(/_/g, ' ')}]`;
    }
    return String(v);
  });
  return { text, missing: [...missing] };
}

export function draftLetter(claim, diagnosis, ctx) {
  const template = TEMPLATES[diagnosis.action];
  if (!template) return null;
  const facts = buildFacts(claim, diagnosis, ctx);
  return { action: diagnosis.action, facts, ...fillTemplate(template, facts) };
}

export function draftAccountLetter(finding, ctx) {
  const bill = ctx.docs.bills[0] ?? ctx.docs.itemized_bills[0];
  const credited = [...ctx.docs.bills, ...ctx.docs.itemized_bills]
    .map((b) => toCents(val(b.payments_received))).filter((c) => c != null);
  const facts = {
    today: formatDate(ctx.today),
    patient_name: val(bill?.patient_name) ?? val(ctx.docs.eobs[0]?.patient_name),
    account_number: val(bill?.account_number),
    provider_name: val(bill?.provider_name),
    amount_paid: formatMoney(toCents(ctx.answers.q_amount_paid)),
    payments_credited: credited.length ? formatMoney(Math.max(...credited)) : null,
    amount_disputed: formatMoney(toCents(finding.dollars_at_stake)),
  };
  return { action: 'payment_credit_request', facts, ...fillTemplate(TEMPLATES.payment_credit_request, facts) };
}
