// Section 2 — extraction schema.
//
// PLACEHOLDER: replace these field lists with the schema from your spec.
// This is the single source of truth for what the AI extractor must return,
// and validate.js uses `required` to decide when to ask the patient for a
// clearer copy.
//
// Every field (header or line) is an object: { value, source }
//   value:  parsed value, or null if the extractor isn't sure
//   source: the exact quoted text from the document, or null
//
// Conventions for `value`:
//   dates   -> "YYYY-MM-DD"
//   money   -> number in dollars (e.g. 1250.5)
//   network_status -> "in" | "out" | null
//   adjustments -> array of { group: "CO"|"PR"|"OA"|"PI"|"CR", code: "45", amount: 170 }
//                  (CARC group + reason code from the EOB)

export const DOC_TYPES = {
  denial_letter: 'Denial letter',
  eob: 'Explanation of Benefits (EOB)',
  bill: 'Bill / statement',
  itemized_bill: 'Itemized bill',
};

export const SCHEMA = {
  denial_letter: {
    fields: [
      'payer_name', 'plan_name', 'member_id', 'patient_name', 'claim_number',
      'provider_name', 'date_of_service', 'denial_date', 'denial_reason',
      'denial_codes', 'appeal_deadline', 'appeal_address',
    ],
    lineFields: [],
    required: ['claim_number', 'denial_date'],
    requiredLine: [],
  },
  eob: {
    fields: [
      'payer_name', 'plan_name', 'member_id', 'patient_name', 'claim_number',
      'provider_name', 'network_status', 'date_processed',
    ],
    lineFields: [
      'date_of_service', 'provider_name', 'claim_number', 'service_description', 'cpt_code',
      'billed_amount', 'allowed_amount', 'plan_paid', 'deductible', 'copay', 'coinsurance',
      'patient_responsibility', 'network_status', 'adjustments',
    ],
    required: ['payer_name'],
    requiredLine: ['date_of_service', 'billed_amount', 'patient_responsibility'],
  },
  bill: {
    fields: [
      'provider_name', 'patient_name', 'account_number', 'claim_number', 'statement_date',
      'amount_due', 'payments_received', 'insurance_name',
    ],
    lineFields: [
      'date_of_service', 'provider_name', 'claim_number', 'description', 'cpt_code',
      'billed_amount', 'insurance_paid', 'adjustments_amount', 'patient_balance',
    ],
    required: ['provider_name'],
    requiredLine: ['date_of_service', 'billed_amount'],
  },
};
// An itemized bill has the same shape as a bill, just with more lines.
SCHEMA.itemized_bill = SCHEMA.bill;

/** Convenience for building fields by hand (demo data, tests). */
export function f(value, source = null) {
  return { value, source };
}
