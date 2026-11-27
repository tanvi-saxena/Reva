# Reva

Landing page (`index.html`) plus the patient intake app (`app.html`), which finds problems in a medical bill and drafts the letter to fix them.

## Run it

```sh
npm run dev     # serves the site at http://localhost:8000 (open /app.html)
npm test        # runs the pipeline tests (Node 18+)
```

The app uses ES modules, so open it through the local server, not by double-clicking the file.

## How the pipeline works

| Step | File | Status |
|---|---|---|
| 1. Intake (uploads + questionnaire) | `app.html`, `app.js`, `engine/questionnaire.js` | Done |
| 2. Extract (AI) | `engine/extract.js`, schema in `engine/schema.js` | **Stub, not connected yet** |
| 3. Match bill lines ↔ EOB lines | `engine/match.js` | Done |
| 4. Validate ("we need X") | `engine/validate.js` | Starter checks, replace with spec §3 |
| 5. Run case rules | `engine/rules.js` | Starter rules, replace with spec §4–5 |
| 6. Pick one diagnosis per claim | `engine/actions.js` | Starter ordering, replace with spec §6 |
| 7. Draft the letter | `engine/draft.js` | Plain template fill, replace with spec §7 + AI |

`engine/pipeline.js` runs steps 3–7: `runCase({ documents, answers })`.

`engine/demo-cases.js` holds fictional sample cases shaped like real extractor output. Use them from the "Try a sample case" picker or in tests.

## Before real patient data

Extraction and drafting must run on a server: API keys can't live in the browser, and documents contain health information. The server, storage and LLM vendor all need to be HIPAA-eligible with signed BAAs. The case rules aren't legal advice and should be reviewed against current federal and state rules.
