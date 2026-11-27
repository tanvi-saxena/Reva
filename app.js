// Intake page: uploads + questionnaire -> pipeline -> results.

import { QUESTIONS, missingAnswers } from './engine/questionnaire.js';
import { DOC_TYPES } from './engine/schema.js';
import { DEMO_CASES } from './engine/demo-cases.js';
import { runCase, organizeDocuments } from './engine/pipeline.js';
import { flattenBillLines } from './engine/match.js';
import { extractDocuments, ExtractionNotConnectedError } from './engine/extract.js';
import { ruleLabel } from './engine/rules.js';
import { formatMoney, formatDate, toCents } from './engine/fields.js';

const state = {
  uploads: {},       // docType -> File
  documents: null,   // extracted documents (from a sample, pasted JSON, or the extractor)
  sourceLabel: '',
  answers: { q_services_flagged: [] },
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Step 1: documents ----------

function renderUploads() {
  $('#uploads').innerHTML = Object.entries(DOC_TYPES).map(([type, name]) => {
    const file = state.uploads[type];
    return `
      <label class="upload ${file ? 'has-file' : ''}">
        <span class="upload-name">${esc(name)}</span>
        <span class="upload-file">${file ? esc(file.name) : 'No file chosen'}</span>
        <input type="file" data-doc-type="${type}" accept="application/pdf,image/*">
      </label>`;
  }).join('');
}

$('#uploads').addEventListener('change', (e) => {
  const input = e.target.closest('input[type="file"]');
  if (!input) return;
  const file = input.files[0];
  if (file) state.uploads[input.dataset.docType] = file;
  else delete state.uploads[input.dataset.docType];
  // Real uploads replace any sample/JSON documents.
  setDocuments(null, '');
  renderUploads();
});

const sampleSelect = $('#sample-select');
sampleSelect.insertAdjacentHTML('beforeend',
  DEMO_CASES.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join(''));
sampleSelect.addEventListener('change', () => {
  const sample = DEMO_CASES.find((c) => c.id === sampleSelect.value);
  if (!sample) return;
  state.uploads = {};
  renderUploads();
  state.answers = structuredClone(sample.answers);
  setDocuments(structuredClone(sample.documents), `Sample case: ${sample.title}`);
});

$('#json-load').addEventListener('click', () => {
  const errorEl = $('#json-error');
  errorEl.textContent = '';
  try {
    const parsed = JSON.parse($('#json-input').value);
    const docs = Array.isArray(parsed) ? parsed : parsed.documents;
    if (!Array.isArray(docs)) throw new Error('Expected an array of documents.');
    setDocuments(docs, `Pasted JSON (${docs.length} document${docs.length === 1 ? '' : 's'})`);
  } catch (err) {
    errorEl.textContent = `Couldn't read that JSON: ${err.message}`;
  }
});

function setDocuments(documents, label) {
  state.documents = documents;
  state.sourceLabel = label;
  const el = $('#loaded');
  if (documents) {
    const types = documents.map((d) => DOC_TYPES[d.doc_type] ?? d.doc_type).join(', ');
    el.innerHTML = `<strong>${esc(label)}</strong><br>${esc(types)} <button type="button" class="link-btn" id="clear-docs">Clear</button>`;
    el.hidden = false;
    $('#clear-docs').addEventListener('click', () => {
      sampleSelect.value = '';
      setDocuments(null, '');
    });
  } else {
    el.hidden = true;
    el.innerHTML = '';
  }
  renderQuestions();
}

// ---------- Step 2: questions ----------

function billLinesForFlagging() {
  if (!state.documents) return [];
  return flattenBillLines(organizeDocuments(state.documents));
}

function renderQuestions(missing = []) {
  $('#questions').innerHTML = QUESTIONS.map((q) => {
    const cls = `question ${missing.includes(q.id) ? 'missing' : ''}`;
    if (q.type === 'money') {
      const v = state.answers[q.id];
      return `
        <div class="${cls}">
          <label for="${q.id}">${esc(q.text)}</label>
          <div class="money">$ <input type="number" id="${q.id}" name="${q.id}" min="0" step="0.01" inputmode="decimal" value="${v ?? ''}" placeholder="0.00"></div>
        </div>`;
    }
    const options = q.options.map((o) => `
      <label class="option">
        <input type="radio" name="${q.id}" value="${o.value}" ${state.answers[q.id] === o.value ? 'checked' : ''}>
        <span>${esc(o.label)}</span>
      </label>`).join('');
    return `
      <fieldset class="${cls}">
        <legend>${esc(q.text)}</legend>
        <div class="options">${options}</div>
        ${q.type === 'recognize' && state.answers[q.id] === 'no' ? renderFlagList() : ''}
      </fieldset>`;
  }).join('');
}

function renderFlagList() {
  const lines = billLinesForFlagging();
  if (!lines.length) {
    return `<div class="flag-list"><p>Once we've read your bill, we'll show each charge here so you can flag the ones you don't recognize.</p></div>`;
  }
  const flagged = new Set(state.answers.q_services_flagged ?? []);
  return `
    <div class="flag-list">
      <p>Check every item you don't recognize:</p>
      ${lines.map((l) => `
        <label>
          <input type="checkbox" data-flag-line="${esc(l.id)}" ${flagged.has(l.id) ? 'checked' : ''}>
          <span>${esc(l.description)} · ${esc(formatDate(l.date_of_service))} · ${esc(formatMoney(l.patient_balance_cents ?? l.billed_cents))}</span>
        </label>`).join('')}
    </div>`;
}

$('#questions').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.flagLine) {
    const set = new Set(state.answers.q_services_flagged ?? []);
    t.checked ? set.add(t.dataset.flagLine) : set.delete(t.dataset.flagLine);
    state.answers.q_services_flagged = [...set];
    return;
  }
  if (t.type === 'radio') {
    state.answers[t.name] = t.value;
    if (t.name === 'q_services_received') renderQuestions();
  }
});

$('#questions').addEventListener('input', (e) => {
  if (e.target.type !== 'number') return;
  const n = e.target.value === '' ? undefined : Number(e.target.value);
  state.answers[e.target.name] = Number.isFinite(n) ? n : undefined;
});

// ---------- Submit ----------

$('#case-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('#form-error');
  errorEl.textContent = '';

  const missing = missingAnswers(state.answers);
  if (missing.length) {
    renderQuestions(missing);
    errorEl.textContent = `Please answer ${missing.length === 1 ? 'the highlighted question' : `the ${missing.length} highlighted questions`}.`;
    document.querySelector('.question.missing')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  let documents = state.documents;
  if (!documents) {
    const uploads = Object.entries(state.uploads).map(([docType, file]) => ({ docType, file }));
    if (!uploads.length) {
      errorEl.textContent = 'Please upload your documents, or try a sample case.';
      return;
    }
    try {
      documents = await extractDocuments(uploads);
    } catch (err) {
      renderMessage(err instanceof ExtractionNotConnectedError
        ? 'Automatic document reading isn\'t connected yet. Try a sample case for now, or paste extracted JSON in the developer section.'
        : `Something went wrong reading your documents: ${err.message}`);
      return;
    }
  }

  const answers = { ...state.answers };
  if (answers.q_services_received !== 'no') answers.q_services_flagged = [];
  renderResults(runCase({ documents, answers }));
});

// ---------- Step 3: results ----------

function showResults(html) {
  const el = $('#results');
  el.innerHTML = html;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderMessage(text) {
  showResults(`<div class="card needs-card"><h3>One moment</h3><p>${esc(text)}</p></div>`);
}

function renderResults(out) {
  if (out.status !== 'ok') {
    const heading = out.status === 'out_of_scope' ? "We can't take this case yet" : 'We need a few things first';
    showResults(`
      <h2>${heading}</h2>
      <div class="card needs-card"><ul class="needs">${out.needs.map((n) => `<li>${esc(n.message)}</li>`).join('')}</ul></div>`);
    return;
  }

  const totalCents = [
    ...out.claims.map((c) => c.diagnosis?.dollars_at_stake ?? 0),
    ...out.accountFindings.map((a) => a.result.dollars_at_stake),
  ].reduce((s, d) => s + toCents(d), 0);

  const needs = [...out.needs, ...out.claims.flatMap((c) => c.needs)];

  showResults(`
    <h2>What we found</h2>
    <div class="total">
      <span>Money we may be able to save you</span>
      <span class="total-amount">${formatMoney(totalCents)}</span>
    </div>
    ${needs.length ? `
      <div class="card needs-card">
        <h3>We still need</h3>
        <ul class="needs">${needs.map((n) => `<li>${esc(n.message)}</li>`).join('')}</ul>
      </div>` : ''}
    ${out.claims.filter((c) => c.diagnosis).map(renderClaim).join('')}
    ${out.accountFindings.map(renderAccountFinding).join('')}
  `);
}

function confidenceLabel(c) {
  if (c == null) return '—';
  if (c >= 0.8) return '<span class="conf-high">High</span>';
  if (c >= 0.6) return '<span class="conf-medium">Medium</span>';
  return '<span class="conf-low">Low</span>';
}

const SOURCE_NAMES = { eob: 'EOB', bill: 'Bill', questionnaire: 'Your answer' };

function renderEvidence(evidence) {
  return `<ul class="evidence">${evidence.map((ev) => {
    let value = ev.value;
    if (ev.question) {
      const q = QUESTIONS.find((x) => x.id === ev.question);
      value = q?.options?.find((o) => o.value === value)?.label ?? (q?.type === 'money' ? formatMoney(toCents(value)) : value);
    } else if (Array.isArray(value)) {
      value = value.map((a) => (a && typeof a === 'object' ? `${a.group}-${a.code} $${a.amount}` : a)).join(', ');
    } else if (typeof value === 'number') {
      value = formatMoney(toCents(value));
    }
    const where = [SOURCE_NAMES[ev.source] ?? ev.source, ev.line ? `line ${ev.line}` : ''].filter(Boolean).join(', ');
    return `
      <li>
        <span class="src">${esc(where)}</span>
        <span>${esc(ev.label)}: <strong>${esc(value ?? 'unknown')}</strong>${ev.quote ? ` <q>${esc(ev.quote)}</q>` : ''}</span>
      </li>`;
  }).join('')}</ul>`;
}

function renderLetter(draft, id) {
  if (!draft) return '';
  return `
    <details class="letter" open>
      <summary>Your letter</summary>
      ${draft.missing.length ? `<p class="warn">We couldn't find: ${esc(draft.missing.join(', ').replace(/_/g, ' '))}. Fill in the [MISSING] parts before sending.</p>` : ''}
      <textarea id="letter-${id}" aria-label="Draft letter">${esc(draft.text)}</textarea>
      <div class="letter-actions">
        <button type="button" class="btn btn-small" data-copy="letter-${id}">Copy letter</button>
        <span class="hint" role="status"></span>
      </div>
    </details>`;
}

function renderClaim({ claim, diagnosis, draft }) {
  const d = diagnosis;
  const meta = [claim.provider_name, formatDate(claim.date_of_service), claim.claim_number && `Claim ${claim.claim_number}`]
    .filter(Boolean).map(esc).join(' · ');
  return `
    <article class="card claim">
      <p class="claim-meta">${meta}</p>
      <h3>${esc(d.title)}</h3>
      <p class="claim-summary">${esc(d.summary)}</p>
      <dl class="figures">
        <div class="figure"><dt>At stake</dt><dd>${formatMoney(toCents(d.dollars_at_stake))}</dd></div>
        <div class="figure"><dt>Confidence</dt><dd>${confidenceLabel(d.confidence)}</dd></div>
        <div class="figure"><dt>You owe per EOB</dt><dd>${formatMoney(claim.patient_resp_cents)}</dd></div>
        <div class="figure"><dt>Provider is billing</dt><dd>${formatMoney(claim.bill_balance_cents)}</dd></div>
        ${d.deadline ? `<div class="figure"><dt>Deadline</dt><dd>${esc(formatDate(d.deadline.date))}</dd></div>` : ''}
      </dl>
      ${d.primary ? `
        <details>
          <summary>Why we think this</summary>
          <p class="hint">${esc(ruleLabel(d.primary.rule_id))}</p>
          ${(d.primary.notes ?? []).map((n) => `<p class="hint">${esc(n)}</p>`).join('')}
          ${renderEvidence(d.primary.evidence)}
        </details>` : ''}
      ${d.alternatives.length ? `
        <details>
          <summary>Other issues we checked (${d.alternatives.length})</summary>
          <ul class="alts">${d.alternatives.map((r) => `
            <li>${esc(ruleLabel(r.rule_id))}: ${formatMoney(toCents(r.dollars_at_stake))}, confidence ${confidenceLabel(r.confidence)}</li>`).join('')}
          </ul>
        </details>` : ''}
      ${renderLetter(draft, claim.id)}
    </article>`;
}

function renderAccountFinding({ result, draft }, i) {
  return `
    <article class="card claim">
      <p class="claim-meta">Your account</p>
      <h3>${esc(ruleLabel(result.rule_id))}</h3>
      <dl class="figures">
        <div class="figure"><dt>At stake</dt><dd>${formatMoney(toCents(result.dollars_at_stake))}</dd></div>
        <div class="figure"><dt>Confidence</dt><dd>${confidenceLabel(result.confidence)}</dd></div>
      </dl>
      <details>
        <summary>Why we think this</summary>
        ${renderEvidence(result.evidence)}
      </details>
      ${renderLetter(draft, `account-${i}`)}
    </article>`;
}

$('#results').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  const status = btn.nextElementSibling;
  try {
    await navigator.clipboard.writeText(document.getElementById(btn.dataset.copy).value);
    status.textContent = 'Copied.';
  } catch {
    status.textContent = 'Couldn\'t copy. Select the text and copy it manually.';
  }
});

renderUploads();
renderQuestions();
