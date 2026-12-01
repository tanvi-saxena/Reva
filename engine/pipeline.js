// Runs steps 3–7 on already-extracted documents.
//
//   runCase({ documents, answers, today }) -> {
//     status: 'ok' | 'needs_info' | 'out_of_scope',
//     needs: [...],             // "we need X" messages (blocking ones stop the case)
//     claims: [{ claim, needs, results, diagnosis, draft }],
//     accountFindings: [{ result, draft }],
//     unmatchedBillLines, unmatchedEobLines,
//   }

import { flattenBillLines, flattenEobLines, matchLines, groupClaims } from './match.js';
import { validateCase, validateMatches, validateClaim } from './validate.js';
import { runRules, runAccountRules } from './rules.js';
import { pickDiagnosis, MIN_CONFIDENCE } from './actions.js';
import { draftLetter, draftAccountLetter } from './draft.js';

const KEYS = {
  denial_letter: 'denial_letters',
  eob: 'eobs',
  bill: 'bills',
  itemized_bill: 'itemized_bills',
};

/** Sort documents by type and give each a stable id (e.g. "eob-1"). */
export function organizeDocuments(documents = []) {
  const docs = { denial_letters: [], eobs: [], bills: [], itemized_bills: [], all: [] };
  for (const raw of documents) {
    const key = KEYS[raw?.doc_type];
    if (!key) continue;
    const doc = { ...raw, _id: `${raw.doc_type}-${docs[key].length + 1}` };
    docs[key].push(doc);
    docs.all.push(doc);
  }
  return docs;
}

export function runCase({ documents, answers = {}, today = new Date().toISOString().slice(0, 10) }) {
  const docs = organizeDocuments(documents);
  const ctx = { docs, answers, today };
  const empty = { claims: [], accountFindings: [], unmatchedBillLines: [], unmatchedEobLines: [] };

  // 4a. Case-level validation (documents present, answers complete, fields readable)
  const caseCheck = validateCase(docs, answers);
  if (caseCheck.status !== 'ok') return { ...empty, status: caseCheck.status, needs: caseCheck.needs };
  const needs = [...caseCheck.needs];

  // 3. Match bill lines to EOB lines, then group into claims
  const billLines = flattenBillLines(docs);
  const eobLines = flattenEobLines(docs);
  const { pairs, unmatchedBillLines, unmatchedEobLines } = matchLines(billLines, eobLines);
  const claims = groupClaims(pairs, docs, billLines);

  // 4b. Match-level validation
  needs.push(...validateMatches({ claims, unmatchedBillLines }));
  if (needs.some((n) => n.blocking)) {
    return { ...empty, status: 'needs_info', needs, unmatchedBillLines, unmatchedEobLines };
  }

  // 4c–7. Per claim: validate, run rules, pick one diagnosis, draft the letter
  const claimResults = claims.map((claim) => {
    const claimNeeds = validateClaim(claim);
    if (claimNeeds.length) return { claim, needs: claimNeeds, results: [], diagnosis: null, draft: null };
    const results = runRules(claim, ctx);
    const diagnosis = pickDiagnosis(results, claim, ctx);
    const draft = diagnosis.action === 'none' ? null : draftLetter(claim, diagnosis, ctx);
    return { claim, needs: [], results, diagnosis, draft };
  });

  // Account-level checks (e.g. payments not credited)
  const accountFindings = [];
  for (const result of runAccountRules(ctx)) {
    if (result.needs) needs.push(...result.needs);
    if (result.match && result.confidence >= MIN_CONFIDENCE) {
      accountFindings.push({ result, draft: draftAccountLetter(result, ctx) });
    }
  }

  return {
    status: 'ok',
    needs,
    claims: claimResults,
    accountFindings,
    unmatchedBillLines,
    unmatchedEobLines,
  };
}
