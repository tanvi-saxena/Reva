// Step 3 — Match (code).
// Pair each bill line with the EOB line for the same claim: same date of
// service, same provider, and the same claim number or billed amount.
// Matched pairs are then grouped into claims (one EOB claim = one claim).

import {
  val, toCents, sumCents, normalizeDate, normalizeProvider, normalizeClaimNumber, providersMatch,
} from './fields.js';

/**
 * Flatten bill lines. If an itemized bill was uploaded, its lines are used
 * (they're more detailed); otherwise the summary bill's lines are.
 */
export function flattenBillLines(docs) {
  const source = docs.itemized_bills.length ? docs.itemized_bills : docs.bills;
  const out = [];
  for (const doc of source) {
    (doc.lines ?? []).forEach((line, i) => {
      out.push({
        id: `${doc._id}:${i}`,
        doc,
        line,
        index: i,
        date_of_service: normalizeDate(val(line.date_of_service)),
        provider_name: val(line.provider_name) ?? val(doc.provider_name),
        claim_number: normalizeClaimNumber(val(line.claim_number) ?? val(doc.claim_number)),
        description: val(line.description) ?? val(line.cpt_code) ?? `Line ${i + 1}`,
        cpt_code: val(line.cpt_code),
        billed_cents: toCents(val(line.billed_amount)),
        insurance_paid_cents: toCents(val(line.insurance_paid)),
        patient_balance_cents: toCents(val(line.patient_balance)),
      });
    });
  }
  return out;
}

export function flattenEobLines(docs) {
  const out = [];
  for (const doc of docs.eobs) {
    (doc.lines ?? []).forEach((line, i) => {
      out.push({
        id: `${doc._id}:${i}`,
        doc,
        line,
        index: i,
        date_of_service: normalizeDate(val(line.date_of_service)),
        provider_name: val(line.provider_name) ?? val(doc.provider_name),
        claim_number: normalizeClaimNumber(val(line.claim_number) ?? val(doc.claim_number)),
        raw_claim_number: val(line.claim_number) ?? val(doc.claim_number),
        description: val(line.service_description) ?? val(line.cpt_code) ?? `Line ${i + 1}`,
        cpt_code: val(line.cpt_code),
        network_status: val(line.network_status) ?? val(doc.network_status),
        billed_cents: toCents(val(line.billed_amount)),
        allowed_cents: toCents(val(line.allowed_amount)),
        plan_paid_cents: toCents(val(line.plan_paid)),
        patient_resp_cents: toCents(val(line.patient_responsibility)),
        adjustments: (val(line.adjustments) ?? []).map((a) => ({
          group: String(a.group ?? '').toUpperCase(),
          code: String(a.code ?? '').replace(/^0+/, ''),
          amount_cents: toCents(a.amount),
        })),
      });
    });
  }
  return out;
}

/**
 * Pair bill lines with EOB lines one-to-one.
 * Pass 1 pairs on claim number, pass 2 on billed amount, so a weaker amount
 * match can't steal an EOB line that another bill line matches by claim number.
 */
export function matchLines(billLines, eobLines) {
  const usedEob = new Set();
  const pairs = new Map(); // bill line id -> { bill, eob, basis }

  const candidates = (b) => eobLines.filter((e) =>
    !usedEob.has(e.id)
    && b.date_of_service
    && e.date_of_service === b.date_of_service
    && providersMatch(b.provider_name, e.provider_name));

  for (const b of billLines) {
    if (!b.claim_number) continue;
    const e = candidates(b).find((c) => c.claim_number === b.claim_number);
    if (e) { usedEob.add(e.id); pairs.set(b.id, { bill: b, eob: e, basis: 'claim_number' }); }
  }
  for (const b of billLines) {
    if (pairs.has(b.id) || b.billed_cents == null) continue;
    const e = candidates(b).find((c) => c.billed_cents === b.billed_cents);
    if (e) { usedEob.add(e.id); pairs.set(b.id, { bill: b, eob: e, basis: 'billed_amount' }); }
  }

  return {
    pairs: [...pairs.values()],
    unmatchedBillLines: billLines.filter((b) => !pairs.has(b.id)),
    unmatchedEobLines: eobLines.filter((e) => !usedEob.has(e.id)),
  };
}

/** Group matched pairs into claims and compute claim-level totals. */
export function groupClaims(pairs, docs, allBillLines) {
  const groups = new Map();
  for (const p of pairs) {
    const key = p.eob.claim_number
      ?? `${p.eob.date_of_service}|${normalizeProvider(p.eob.provider_name)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }

  let n = 0;
  return [...groups.values()].map((group) => {
    const first = group[0].eob;
    const eobs = group.map((p) => p.eob);
    const networks = eobs.map((e) => e.network_status);
    return {
      id: `claim-${++n}`,
      claim_number: first.raw_claim_number,
      date_of_service: first.date_of_service,
      provider_name: first.provider_name,
      eob_doc: first.doc,
      pairs: group,
      billed_cents: sumCents(eobs.map((e) => e.billed_cents)),
      allowed_cents: sumCents(eobs.map((e) => e.allowed_cents)),
      plan_paid_cents: sumCents(eobs.map((e) => e.plan_paid_cents)),
      patient_resp_cents: sumCents(eobs.map((e) => e.patient_resp_cents)),
      bill_balance_cents: billBalance(group, docs, allBillLines),
      out_of_network: networks.includes('out') ? true : networks.every((s) => s === 'in') ? false : null,
      adjustments: eobs.flatMap((e) => e.adjustments.map((a) => ({ ...a, eob_line: e }))),
    };
  });
}

/**
 * What the provider says the patient owes for this claim.
 * Uses per-line patient balances when every line has one; otherwise, when the
 * claim covers a whole bill, that bill's amount due.
 */
function billBalance(group, docs, allBillLines) {
  const byDoc = new Map();
  for (const p of group) {
    if (!byDoc.has(p.bill.doc)) byDoc.set(p.bill.doc, []);
    byDoc.get(p.bill.doc).push(p.bill);
  }
  const perDoc = [...byDoc.entries()].map(([doc, lines]) => {
    const lineSum = sumCents(lines.map((l) => l.patient_balance_cents));
    if (lineSum != null) return lineSum;
    const docLineCount = allBillLines.filter((l) => l.doc === doc).length;
    if (lines.length !== docLineCount) return null;
    const due = toCents(val(doc.amount_due));
    if (due != null) return due;
    // Itemized bill without a total: fall back to a single summary bill's total.
    return docs.bills.length === 1 ? toCents(val(docs.bills[0].amount_due)) : null;
  });
  return sumCents(perDoc);
}
