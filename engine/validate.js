// Step 4 — Validate (code).
// If a check fails, the patient sees a "we need X" message instead of a diagnosis.
//
// PLACEHOLDER: these are sensible starter checks. Replace or extend them with
// the section 3 checks from your spec. Each check returns needs of the shape:
//   { id, message, blocking }
// blocking = true stops the whole case; false only holds back one claim.

import { SCHEMA, DOC_TYPES } from './schema.js';
import { val, formatDate } from './fields.js';
import { missingAnswers, questionText } from './questionnaire.js';

const FIELD_LABELS = {
  date_of_service: 'date of service',
  billed_amount: 'billed amount',
  patient_responsibility: '"you owe" / patient responsibility amount',
  payer_name: 'insurance company name',
  provider_name: 'provider name',
  claim_number: 'claim number',
  denial_date: 'date of the denial',
};
const label = (field) => FIELD_LABELS[field] ?? field.replace(/_/g, ' ');

const UNSUPPORTED_PLANS = {
  medicare: 'Medicare',
  medicaid: 'Medicaid',
};

/** Case-level checks, run before matching. */
export function validateCase(docs, answers) {
  const needs = [];

  const plan = answers.q_plan_type;
  if (UNSUPPORTED_PLANS[plan]) {
    return {
      status: 'out_of_scope',
      needs: [{
        id: 'plan_out_of_scope',
        message: `We don't handle ${UNSUPPORTED_PLANS[plan]} bills yet, but we're expanding soon. We'll let you know when we can help.`,
        blocking: true,
      }],
    };
  }

  for (const id of missingAnswers(answers)) {
    needs.push({ id: `answer:${id}`, message: `We need your answer to: "${questionText(id)}"`, blocking: true });
  }

  if (!docs.bills.length && !docs.itemized_bills.length) {
    needs.push({
      id: 'doc:bill',
      message: 'We need the bill from your provider (the statement that shows what they say you owe).',
      blocking: true,
    });
  }
  if (!docs.eobs.length) {
    needs.push({
      id: 'doc:eob',
      message: 'We need the Explanation of Benefits (EOB) from your insurer for this visit. You can usually download it from your insurance website or app.',
      blocking: true,
    });
  }

  for (const doc of docs.all) {
    const schema = SCHEMA[doc.doc_type];
    if (!schema) continue;
    const name = DOC_TYPES[doc.doc_type];
    for (const field of schema.required) {
      if (val(doc[field]) == null) {
        needs.push({
          id: `field:${doc._id}:${field}`,
          message: `We couldn't read the ${label(field)} on your ${name}. Please upload a clearer copy.`,
          blocking: doc.doc_type !== 'denial_letter',
        });
      }
    }
    if (schema.lineFields.length && !(doc.lines ?? []).length) {
      needs.push({
        id: `lines:${doc._id}`,
        message: `We couldn't find any charges listed on your ${name}. Please upload all pages.`,
        blocking: true,
      });
    }
    (doc.lines ?? []).forEach((line, i) => {
      for (const field of schema.requiredLine) {
        if (val(line[field]) == null) {
          needs.push({
            id: `field:${doc._id}:${i}:${field}`,
            message: `We couldn't read the ${label(field)} for line ${i + 1} on your ${name}. Please upload a clearer copy.`,
            blocking: true,
          });
        }
      }
    });
  }

  const blocking = needs.some((n) => n.blocking);
  return { status: blocking ? 'needs_info' : 'ok', needs };
}

/** Checks after matching. */
export function validateMatches({ claims, unmatchedBillLines }) {
  const needs = unmatchedBillLines.map((b) => ({
    id: `unmatched:${b.id}`,
    message: `We couldn't find the insurance record for "${b.description}" on ${formatDate(b.date_of_service)}. Please upload the EOB that covers this visit.`,
    blocking: false,
  }));
  if (!claims.length) {
    needs.push({
      id: 'no_matches',
      message: "We couldn't match your bill to your EOB. Please check that both are for the same visit (same date and provider).",
      blocking: true,
    });
  }
  return needs;
}

/** Per-claim checks. A failing claim gets "we need X" instead of a diagnosis. */
export function validateClaim(claim) {
  const needs = [];
  if (claim.patient_resp_cents == null) {
    needs.push({
      id: `${claim.id}:patient_resp`,
      message: `We couldn't read how much your insurer says you owe for the ${formatDate(claim.date_of_service)} visit. Please upload a clearer EOB.`,
      blocking: false,
    });
  }
  if (claim.bill_balance_cents == null) {
    needs.push({
      id: `${claim.id}:bill_balance`,
      message: `We couldn't tell how much ${claim.provider_name ?? 'the provider'} says you owe for the ${formatDate(claim.date_of_service)} visit. Please upload the most recent statement.`,
      blocking: false,
    });
  }
  return needs;
}
