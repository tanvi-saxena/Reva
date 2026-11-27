// Sample cases with fictional data, shaped exactly like the AI extractor's
// output will be. Used by the "Try a sample case" picker and by the tests.

import { f } from './schema.js';

const baseAnswers = {
  q_emergency: 'no',
  q_facility_in_network: 'yes',
  q_chose_provider: 'chose',
  q_signed_consent: 'no',
  q_signed_waiver: 'no',
  q_other_insurance: 'no',
  q_insurance_changed: 'no',
  q_amount_paid: 0,
  q_services_received: 'yes',
  q_services_flagged: [],
  q_plan_type: 'employer',
};

const member = {
  payer_name: f('Bluestone Health Plan', 'Bluestone Health Plan'),
  plan_name: f('Bluestone PPO 2000', 'Plan: Bluestone PPO 2000'),
  member_id: f('BHP123456789', 'Member ID: BHP123456789'),
  patient_name: f('Jordan Rivera', 'Patient: JORDAN RIVERA'),
};

const adj = (group, code, amount) => ({ group, code, amount });

export const DEMO_CASES = [
  {
    id: 'er-surprise',
    title: 'ER visit, out-of-network doctor balance bills',
    expect: 'NSA_EMERGENCY',
    answers: { ...baseAnswers, q_emergency: 'yes', q_chose_provider: 'assigned' },
    documents: [
      {
        doc_type: 'eob',
        ...member,
        claim_number: f('EOB-2026-0001', 'Claim #: EOB-2026-0001'),
        provider_name: f('Lakeside Emergency Physicians LLC', 'Provider: LAKESIDE EMERGENCY PHYSICIANS LLC'),
        network_status: f('out', 'Out-of-Network'),
        date_processed: f('2026-09-01', 'Processed: 09/01/2026'),
        lines: [{
          date_of_service: f('2026-08-14', '08/14/2026'),
          service_description: f('Emergency dept visit, high severity', 'EMERGENCY DEPT VISIT'),
          cpt_code: f('99285', '99285'),
          billed_amount: f(2400, '$2,400.00'),
          allowed_amount: f(900, '$900.00'),
          plan_paid: f(650, '$650.00'),
          copay: f(250, '$250.00'),
          patient_responsibility: f(250, 'You owe: $250.00'),
          adjustments: f([adj('PR', '3', 250)], 'PR-3 $250.00'),
        }],
      },
      {
        doc_type: 'bill',
        provider_name: f('Lakeside Emergency Physicians', 'LAKESIDE EMERGENCY PHYSICIANS'),
        patient_name: f('Jordan Rivera', 'JORDAN RIVERA'),
        account_number: f('88812', 'Account #88812'),
        statement_date: f('2026-09-20', 'Statement date 09/20/2026'),
        amount_due: f(1750, 'Amount due: $1,750.00'),
        payments_received: f(0, 'Patient payments: $0.00'),
        lines: [{
          date_of_service: f('2026-08-14', '08/14/26'),
          description: f('ER visit level 5', 'ER VISIT LEVEL 5'),
          cpt_code: f('99285', '99285'),
          billed_amount: f(2400, '2,400.00'),
          insurance_paid: f(650, '-650.00'),
          patient_balance: f(1750, '1,750.00'),
        }],
      },
    ],
  },

  {
    id: 'anesthesia-surprise',
    title: 'Surgery at in-network hospital, out-of-network anesthesiologist',
    expect: 'NSA_ANCILLARY',
    answers: { ...baseAnswers, q_chose_provider: 'assigned' },
    documents: [
      {
        doc_type: 'eob',
        ...member,
        claim_number: f('EOB-2026-0420', 'Claim #: EOB-2026-0420'),
        provider_name: f('Summit Anesthesia Associates PC', 'SUMMIT ANESTHESIA ASSOCIATES PC'),
        network_status: f('out', 'Out-of-Network'),
        date_processed: f('2026-10-02', 'Processed: 10/02/2026'),
        lines: [{
          date_of_service: f('2026-09-10', '09/10/2026'),
          service_description: f('Anesthesia for knee arthroscopy', 'ANESTHESIA KNEE ARTHROSCOPY'),
          cpt_code: f('01400', '01400'),
          billed_amount: f(3200, '$3,200.00'),
          allowed_amount: f(1200, '$1,200.00'),
          plan_paid: f(960, '$960.00'),
          coinsurance: f(240, '$240.00'),
          patient_responsibility: f(240, 'Your share: $240.00'),
          adjustments: f([adj('PR', '2', 240)], 'PR-2 240.00'),
        }],
      },
      {
        doc_type: 'bill',
        provider_name: f('Summit Anesthesia Associates', 'Summit Anesthesia Associates'),
        patient_name: f('Jordan Rivera', 'Jordan Rivera'),
        account_number: f('SA-30917', 'Acct SA-30917'),
        amount_due: f(2240, 'Please pay: $2,240.00'),
        payments_received: f(0, 'Payments: $0.00'),
        lines: [{
          date_of_service: f('2026-09-10', '9/10/2026'),
          description: f('Anesthesia services', 'ANESTHESIA SERVICES'),
          billed_amount: f(3200, '$3,200.00'),
          insurance_paid: f(960, '($960.00)'),
          patient_balance: f(2240, '$2,240.00'),
        }],
      },
    ],
  },

  {
    id: 'cob-denial',
    title: 'Lab work denied for "other insurance"',
    expect: 'COB',
    answers: { ...baseAnswers },
    documents: [
      {
        doc_type: 'denial_letter',
        ...member,
        claim_number: f('NG-554120', 'Claim Number: NG-554120'),
        date_of_service: f('2026-09-02', 'Date of Service: 09/02/2026'),
        denial_date: f('2026-09-25', 'September 25, 2026'),
        denial_reason: f('Other coverage may be primary', 'We need information about other coverage you may have.'),
      },
      {
        doc_type: 'eob',
        ...member,
        claim_number: f('NG-554120', 'Claim #: NG-554120'),
        provider_name: f('Northgate Diagnostics', 'NORTHGATE DIAGNOSTICS'),
        network_status: f('in', 'In-Network'),
        date_processed: f('2026-09-25', 'Processed: 09/25/2026'),
        lines: [
          {
            date_of_service: f('2026-09-02', '09/02/2026'),
            service_description: f('Comprehensive metabolic panel', 'COMPREHENSIVE METABOLIC PANEL'),
            cpt_code: f('80053', '80053'),
            billed_amount: f(180, '$180.00'),
            plan_paid: f(0, '$0.00'),
            patient_responsibility: f(180, '$180.00'),
            adjustments: f([adj('OA', '22', 180)], 'OA-22 180.00'),
          },
          {
            date_of_service: f('2026-09-02', '09/02/2026'),
            service_description: f('Complete blood count', 'CBC W/ AUTO DIFF'),
            cpt_code: f('85025', '85025'),
            billed_amount: f(95, '$95.00'),
            plan_paid: f(0, '$0.00'),
            patient_responsibility: f(95, '$95.00'),
            adjustments: f([adj('OA', '22', 95)], 'OA-22 95.00'),
          },
        ],
      },
      {
        doc_type: 'bill',
        provider_name: f('Northgate Diagnostics', 'Northgate Diagnostics'),
        patient_name: f('Jordan Rivera', 'Jordan Rivera'),
        account_number: f('ND-1182', 'Account: ND-1182'),
        claim_number: f('NG-554120', 'Ref: NG-554120'),
        amount_due: f(275, 'Balance due $275.00'),
        payments_received: f(0, 'Payments $0.00'),
        lines: [
          {
            date_of_service: f('2026-09-02', '09/02/2026'),
            description: f('Metabolic panel', 'METABOLIC PANEL'),
            billed_amount: f(180, '180.00'),
            patient_balance: f(180, '180.00'),
          },
          {
            date_of_service: f('2026-09-02', '09/02/2026'),
            description: f('CBC', 'CBC'),
            billed_amount: f(95, '95.00'),
            patient_balance: f(95, '95.00'),
          },
        ],
      },
    ],
  },

  {
    id: 'in-network-overbill',
    title: 'In-network clinic bills the contractual write-off',
    expect: 'CO_PATIENT_BILLED',
    answers: {
      ...baseAnswers,
      q_amount_paid: 50,
      q_services_received: 'no',
      q_services_flagged: ['itemized_bill-1:2'],
    },
    documents: [
      {
        doc_type: 'eob',
        ...member,
        claim_number: f('RB-77310', 'Claim #: RB-77310'),
        provider_name: f('Riverbend Family Medicine', 'RIVERBEND FAMILY MEDICINE'),
        network_status: f('in', 'In-Network'),
        date_processed: f('2026-08-05', 'Processed: 08/05/2026'),
        lines: [
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            service_description: f('Office visit, established patient', 'OFFICE VISIT EST PT'),
            cpt_code: f('99214', '99214'),
            billed_amount: f(350, '$350.00'),
            allowed_amount: f(180, '$180.00'),
            plan_paid: f(130, '$130.00'),
            copay: f(50, '$50.00'),
            patient_responsibility: f(50, '$50.00'),
            adjustments: f([adj('CO', '45', 170), adj('PR', '3', 50)], 'CO-45 170.00  PR-3 50.00'),
          },
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            service_description: f('Blood draw', 'VENIPUNCTURE'),
            cpt_code: f('36415', '36415'),
            billed_amount: f(40, '$40.00'),
            allowed_amount: f(12, '$12.00'),
            plan_paid: f(12, '$12.00'),
            patient_responsibility: f(0, '$0.00'),
            adjustments: f([adj('CO', '45', 28)], 'CO-45 28.00'),
          },
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            service_description: f('Urinalysis', 'URINALYSIS NONAUTO'),
            cpt_code: f('81002', '81002'),
            billed_amount: f(30, '$30.00'),
            allowed_amount: f(8, '$8.00'),
            plan_paid: f(0, '$0.00'),
            deductible: f(8, '$8.00'),
            patient_responsibility: f(8, '$8.00'),
            adjustments: f([adj('CO', '45', 22), adj('PR', '1', 8)], 'CO-45 22.00  PR-1 8.00'),
          },
        ],
      },
      {
        doc_type: 'itemized_bill',
        provider_name: f('Riverbend Family Medicine', 'Riverbend Family Medicine'),
        patient_name: f('Jordan Rivera', 'Jordan Rivera'),
        account_number: f('RFM-20931', 'Account RFM-20931'),
        amount_due: f(278, 'Total due $278.00'),
        payments_received: f(0, 'Payments received $0.00'),
        lines: [
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            description: f('Office visit', 'OFFICE VISIT'),
            cpt_code: f('99214', '99214'),
            billed_amount: f(350, '350.00'),
            insurance_paid: f(130, '130.00'),
            patient_balance: f(220, '220.00'),
          },
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            description: f('Venipuncture', 'VENIPUNCTURE'),
            cpt_code: f('36415', '36415'),
            billed_amount: f(40, '40.00'),
            insurance_paid: f(12, '12.00'),
            patient_balance: f(28, '28.00'),
          },
          {
            date_of_service: f('2026-07-21', '07/21/2026'),
            description: f('Urinalysis', 'URINALYSIS'),
            cpt_code: f('81002', '81002'),
            billed_amount: f(30, '30.00'),
            insurance_paid: f(0, '0.00'),
            patient_balance: f(30, '30.00'),
          },
        ],
      },
    ],
  },

  {
    id: 'missing-eob',
    title: 'Only a bill uploaded (shows "we need X")',
    expect: 'needs_info',
    answers: { ...baseAnswers },
    documents: [
      {
        doc_type: 'bill',
        provider_name: f('Lakeside Imaging Center', 'Lakeside Imaging Center'),
        patient_name: f('Jordan Rivera', 'Jordan Rivera'),
        amount_due: f(1320, 'Amount due $1,320.00'),
        lines: [{
          date_of_service: f('2026-10-03', '10/03/2026'),
          description: f('MRI lumbar spine', 'MRI LUMBAR SPINE W/O CONTRAST'),
          billed_amount: f(1320, '1,320.00'),
        }],
      },
    ],
  },
];
