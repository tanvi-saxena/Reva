// The intake questionnaire. `usedFor` records which case rules depend on each answer.
//
// Answer shapes:
//   yes_no_unsure -> "yes" | "no" | "unsure"
//   choice        -> one of the option values
//   money         -> number (dollars), 0 allowed
//   recognize     -> "yes" | "no"; when "no", the flagged bill line ids go in
//                    answers.q_services_flagged (array of line ids)

const YNU = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'unsure', label: "I'm not sure" },
];

export const QUESTIONS = [
  {
    id: 'q_emergency',
    text: 'Was this an emergency room visit or emergency care?',
    type: 'yes_no_unsure', options: YNU, usedFor: ['NSA'],
  },
  {
    id: 'q_facility_in_network',
    text: "Was the hospital or surgery center in your plan's network?",
    type: 'yes_no_unsure', options: YNU, usedFor: ['NSA'],
  },
  {
    id: 'q_chose_provider',
    text: 'Did you pick this specific doctor, or were they assigned (anesthesia, radiology, lab)?',
    type: 'choice',
    options: [
      { value: 'chose', label: 'I picked them' },
      { value: 'assigned', label: 'They were assigned to me' },
      { value: 'unsure', label: "I'm not sure" },
    ],
    usedFor: ['NSA'],
  },
  {
    id: 'q_signed_consent',
    text: 'Did you sign a form agreeing to out-of-network charges at least 3 days before?',
    type: 'yes_no_unsure', options: YNU, usedFor: ['NSA', 'CO denials'],
  },
  {
    id: 'q_signed_waiver',
    text: "Did you sign anything saying you'd pay if insurance didn't?",
    type: 'yes_no_unsure', options: YNU, usedFor: ['CO denials'],
  },
  {
    id: 'q_other_insurance',
    text: "Do you have any other health insurance (spouse's plan, parent's plan, Medicare)?",
    type: 'yes_no_unsure', options: YNU, usedFor: ['COB'],
  },
  {
    id: 'q_insurance_changed',
    text: 'Did your insurance change around the date of service?',
    type: 'yes_no_unsure', options: YNU, usedFor: ['Wrong payer'],
  },
  {
    id: 'q_amount_paid',
    text: 'How much have you already paid toward this bill?',
    type: 'money', usedFor: ['Mismatch', 'Credits'],
  },
  {
    id: 'q_services_received',
    text: "Do you recognize every item on the bill? (flag any you don't)",
    type: 'recognize',
    options: [
      { value: 'yes', label: 'Yes, I recognize everything' },
      { value: 'no', label: "No, some items look wrong" },
    ],
    usedFor: ['Canceled services'],
  },
  {
    id: 'q_plan_type',
    text: 'What kind of plan do you have?',
    type: 'choice',
    options: [
      { value: 'employer', label: 'Employer plan' },
      { value: 'marketplace', label: 'Marketplace plan (HealthCare.gov or state exchange)' },
      { value: 'medicare', label: 'Medicare' },
      { value: 'medicaid', label: 'Medicaid' },
      { value: 'short_term', label: 'Short-term plan' },
      { value: 'other', label: "Other / I'm not sure" },
    ],
    usedFor: ['Scope', 'Deadlines'],
  },
];

/** Ids of questions that are unanswered or invalid. */
export function missingAnswers(answers = {}) {
  return QUESTIONS.filter((q) => {
    const a = answers[q.id];
    if (q.type === 'money') return !(typeof a === 'number' && Number.isFinite(a) && a >= 0);
    return !q.options.some((o) => o.value === a);
  }).map((q) => q.id);
}

export function questionText(id) {
  return QUESTIONS.find((q) => q.id === id)?.text ?? id;
}
