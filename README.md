# openlawnz-data-processor

Run in VS Code with a devcontainer.

Ask OpenLaw NZ Slack for `init.sh`

    sh init.sh

## Judgment parser

`npm run import:jdo` reads each PDF with [nzcaseparse](https://github.com/nedplaw/nzcaseparse), a Python package that runs as a separate process. Set it up once with:

    npm install
    npm run setup:nzcaseparse

This needs [uv](https://docs.astral.sh/uv/), and puts Python 3.12 and nzcaseparse in `.venv`. The devcontainer does it when it is created, so rebuild an existing one. The devcontainer now pins Postgres 17, so a local `postgres-data` volume from another version has to be recreated. To use a Python of your own (3.10 or later, with `python/requirements.txt` installed), set `NZCASEPARSE_PYTHON` to its path.

- A PDF that nzcaseparse does not read (a scan, a law report, a damaged file) goes through PDF.js and the OpenLaw parsers as before. The run log says why. Cases with Azure OCR are not affected.
- `main.cases.conversion_engine` says which one read each case: `nzcaseparse`, `pdfjs` or `azure`.
- `CASE_PARSER=pdfjs` in `.env` turns nzcaseparse off.

### What it fills in

The existing tables keep their columns and formats. nzcaseparse supplies the case text, court, location, filing number, judges, parties and counsel, and adds the neutral citation printed on the judgment when OpenLaw does not hold it already. The OpenLaw parsers still find the legislation, law reports, categories and case-to-case citations, from the new text.

Four new tables hold the structure, and the API shows them once it restarts:

| Table | Holds |
|---|---|
| `main.case_structures` | one row per case: metadata, checks (`status`, `tier`, `verification`), preamble, appendices and a Markdown copy |
| `main.case_paragraphs` | each numbered paragraph, with its pages, block quotes and footnote numbers |
| `main.case_headings` | each heading, with its page and the paragraph it comes before |
| `main.case_footnotes` | each footnote, with its page and the paragraph that cites it |

The processor creates the tables when they are missing, and gives read access to every role that can read `main.cases`. If `CONNECTION_STRING` may not create tables, run `data/migrations/001_nzcaseparse.sql` as the owner first.

Check `status` and `tier` before relying on a structure: they are explained in the [nzcaseparse README](https://github.com/nedplaw/nzcaseparse#trusting-a-result).

## Tests

    npm test
