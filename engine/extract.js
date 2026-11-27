// Step 2 — Extract (AI). NOT CONNECTED YET.
//
// Plug the LLM in here. For each uploaded file it should return one object:
//   { doc_type: "denial_letter" | "eob" | "bill" | "itemized_bill", ...fields, lines: [...] }
// following SCHEMA in schema.js, where every field is { value, source } and
// value is null whenever the model isn't sure.
//
// Do this call from a server, not the browser: the API key must stay secret,
// and documents contain health information (PHI), so the server and the LLM
// vendor both need to be HIPAA-eligible (signed BAA) before real patient
// documents go through it.

export class ExtractionNotConnectedError extends Error {
  constructor() {
    super('Automatic document reading is not connected yet.');
    this.name = 'ExtractionNotConnectedError';
  }
}

/**
 * @param {{ file: File, docType: string }[]} uploads
 * @returns {Promise<object[]>} extracted documents
 */
// eslint-disable-next-line no-unused-vars
export async function extractDocuments(uploads) {
  // Example once a backend exists:
  //   const body = new FormData();
  //   uploads.forEach((u, i) => { body.append(`file${i}`, u.file); body.append(`type${i}`, u.docType); });
  //   const res = await fetch('/api/extract', { method: 'POST', body });
  //   return (await res.json()).documents;
  throw new ExtractionNotConnectedError();
}
