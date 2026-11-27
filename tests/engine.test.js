import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runCase, organizeDocuments } from '../engine/pipeline.js';
import { DEMO_CASES } from '../engine/demo-cases.js';
import { flattenBillLines, flattenEobLines, matchLines } from '../engine/match.js';
import { normalizeDate, providersMatch, toCents } from '../engine/fields.js';
import { f } from '../engine/schema.js';

const TODAY = '2026-11-26';
const demo = (id) => DEMO_CASES.find((c) => c.id === id);
const run = (c, overrides = {}) => runCase({ documents: c.documents, answers: { ...c.answers, ...overrides }, today: TODAY });

test('fields: dates, money, provider names', () => {
  assert.equal(normalizeDate('8/14/26'), '2026-08-14');
  assert.equal(normalizeDate('2026-02-30'), null);
  assert.equal(toCents('$1,234.56'), 123456);
  assert.ok(providersMatch('Lakeside Emergency Physicians LLC', 'LAKESIDE EMERGENCY PHYSICIANS'));
  assert.ok(providersMatch("St. Mary's Hospital, Inc.", 'St Marys Hospital'));
  assert.ok(!providersMatch('Lakeside Imaging', 'Riverbend Family Medicine'));
});

test('ER surprise bill -> NSA dispute for the balance-billed amount', () => {
  const out = run(demo('er-surprise'));
  assert.equal(out.status, 'ok');
  const [c] = out.claims;
  assert.equal(c.diagnosis.rule_id, 'NSA_EMERGENCY');
  assert.equal(c.diagnosis.action, 'nsa_dispute');
  assert.equal(c.diagnosis.dollars_at_stake, 1500);
  assert.ok(c.diagnosis.alternatives.some((r) => r.rule_id === 'BALANCE_MISMATCH'));
  assert.deepEqual(c.draft.missing, []);
  assert.match(c.draft.text, /\$1,500\.00/);
});

test('anesthesia at in-network hospital -> NSA ancillary, consent does not matter when assigned', () => {
  const out = run(demo('anesthesia-surprise'), { q_signed_consent: 'yes' });
  assert.equal(out.claims[0].diagnosis.rule_id, 'NSA_ANCILLARY');
  assert.equal(out.claims[0].diagnosis.dollars_at_stake, 2000);
});

test('chosen out-of-network doctor with signed consent is not an NSA case', () => {
  const out = run(demo('anesthesia-surprise'), { q_chose_provider: 'chose', q_signed_consent: 'yes' });
  const ids = out.claims[0].results.filter((r) => r.match).map((r) => r.rule_id);
  assert.ok(!ids.includes('NSA_ANCILLARY'));
});

test('NSA does not apply to short-term plans', () => {
  const out = run(demo('er-surprise'), { q_plan_type: 'short_term' });
  assert.notEqual(out.claims[0].diagnosis.rule_id, 'NSA_EMERGENCY');
});

test('COB denial -> update insurer when no other coverage, bill other plan when there is', () => {
  const none = run(demo('cob-denial'));
  assert.equal(none.claims.length, 1, 'two bill lines group into one claim');
  assert.equal(none.claims[0].claim.pairs.length, 2);
  assert.equal(none.claims[0].diagnosis.action, 'cob_update');
  assert.equal(none.claims[0].diagnosis.dollars_at_stake, 275);
  assert.deepEqual(none.claims[0].diagnosis.deadline, { date: '2027-03-24', basis: '180 days from the denial notice' });

  const other = run(demo('cob-denial'), { q_other_insurance: 'yes' });
  assert.equal(other.claims[0].diagnosis.action, 'bill_other_insurance');
});

test('in-network overbill -> CO write-off dispute, plus flagged item and uncredited payment', () => {
  const out = run(demo('in-network-overbill'));
  const [c] = out.claims;
  assert.equal(c.diagnosis.rule_id, 'CO_PATIENT_BILLED');
  assert.equal(c.diagnosis.dollars_at_stake, 220);
  const alt = c.diagnosis.alternatives.map((r) => r.rule_id);
  assert.ok(alt.includes('CANCELED_SERVICE'));
  assert.ok(alt.includes('BALANCE_MISMATCH'));
  assert.equal(out.accountFindings.length, 1);
  assert.equal(out.accountFindings[0].result.rule_id, 'UNCREDITED_PAYMENT');
  assert.equal(out.accountFindings[0].result.dollars_at_stake, 50);
});

test('missing EOB -> needs_info with a "we need" message, no diagnosis', () => {
  const out = run(demo('missing-eob'));
  assert.equal(out.status, 'needs_info');
  assert.equal(out.claims.length, 0);
  assert.ok(out.needs.some((n) => n.id === 'doc:eob'));
});

test('unanswered questions block the case', () => {
  const out = runCase({ documents: demo('er-surprise').documents, answers: {}, today: TODAY });
  assert.equal(out.status, 'needs_info');
  assert.ok(out.needs.some((n) => n.id === 'answer:q_emergency'));
});

test('Medicare is out of scope', () => {
  const out = run(demo('er-surprise'), { q_plan_type: 'medicare' });
  assert.equal(out.status, 'out_of_scope');
});

test('null extracted field -> ask for a clearer copy', () => {
  const c = structuredClone(demo('er-surprise'));
  c.documents[0].lines[0].patient_responsibility = f(null, null);
  const out = run(c);
  assert.equal(out.status, 'needs_info');
  assert.ok(out.needs.some((n) => /clearer copy/.test(n.message)));
});

test('matching: claim number beats amount, and amount match needs same date and provider', () => {
  const docs = organizeDocuments([
    {
      doc_type: 'eob', provider_name: f('Acme Clinic'),
      lines: [
        { date_of_service: f('2026-01-05'), claim_number: f('A1'), billed_amount: f(100) },
        { date_of_service: f('2026-01-05'), claim_number: f('B2'), billed_amount: f(100) },
        { date_of_service: f('2026-01-06'), claim_number: f('C3'), billed_amount: f(75) },
      ],
    },
    {
      doc_type: 'bill', provider_name: f('Acme Clinic LLC'),
      lines: [
        { date_of_service: f('01/05/2026'), billed_amount: f(100) }, // amount only
        { date_of_service: f('01/05/2026'), claim_number: f('a-1'), billed_amount: f(100) }, // claim number
        { date_of_service: f('01/07/2026'), billed_amount: f(75) }, // wrong date
      ],
    },
  ]);
  const { pairs, unmatchedBillLines } = matchLines(flattenBillLines(docs), flattenEobLines(docs));
  const byBill = Object.fromEntries(pairs.map((p) => [p.bill.index, p]));
  assert.equal(byBill[1].eob.claim_number, 'A1');
  assert.equal(byBill[1].basis, 'claim_number');
  assert.equal(byBill[0].eob.claim_number, 'B2');
  assert.equal(byBill[0].basis, 'billed_amount');
  assert.deepEqual(unmatchedBillLines.map((b) => b.index), [2]);
});

test('wrong payer code -> rebill correct insurer', () => {
  const c = structuredClone(demo('cob-denial'));
  for (const line of c.documents[1].lines) {
    line.adjustments = f([{ group: 'PR', code: '27', amount: line.billed_amount.value }]);
  }
  const out = run(c, { q_insurance_changed: 'yes' });
  assert.equal(out.claims[0].diagnosis.action, 'rebill_correct_insurer');
});

test('every sample case produces its expected outcome', () => {
  for (const c of DEMO_CASES) {
    const out = run(c);
    const got = out.status === 'ok' ? out.claims[0].diagnosis.rule_id : out.status;
    assert.equal(got, c.expect, c.id);
  }
});
