-- Tables for the structured output of nzcaseparse. Every statement is safe to run again.
-- The processor runs this file itself when the tables are missing. Nothing in an existing table changes.

BEGIN;

CREATE TABLE IF NOT EXISTS main.case_structures (
    case_id text PRIMARY KEY REFERENCES main.cases(id) ON DELETE CASCADE,
    nzcaseparse_version text NOT NULL,
    schema_version text NOT NULL,
    status text NOT NULL,
    tier text NOT NULL,
    metadata jsonb NOT NULL,
    verification jsonb NOT NULL,
    preamble jsonb NOT NULL,
    appendices jsonb NOT NULL,
    markdown text NOT NULL,
    last_modified date DEFAULT CURRENT_DATE
);

CREATE TABLE IF NOT EXISTS main.case_paragraphs (
    case_id text NOT NULL REFERENCES main.cases(id) ON DELETE CASCADE,
    "position" integer NOT NULL,
    number text NOT NULL,
    text text NOT NULL,
    pages integer[] NOT NULL,
    quotes text[] NOT NULL,
    footnote_numbers integer[] NOT NULL,
    PRIMARY KEY (case_id, "position")
);

CREATE TABLE IF NOT EXISTS main.case_headings (
    case_id text NOT NULL REFERENCES main.cases(id) ON DELETE CASCADE,
    "position" integer NOT NULL,
    text text NOT NULL,
    page integer NOT NULL,
    before_paragraph text,
    PRIMARY KEY (case_id, "position")
);

CREATE TABLE IF NOT EXISTS main.case_footnotes (
    case_id text NOT NULL REFERENCES main.cases(id) ON DELETE CASCADE,
    "position" integer NOT NULL,
    number integer NOT NULL,
    text text NOT NULL,
    page integer NOT NULL,
    cited_in_paragraph text,
    PRIMARY KEY (case_id, "position")
);

COMMENT ON TABLE main.case_structures IS '@omit create,update,delete';
COMMENT ON TABLE main.case_paragraphs IS '@omit create,update,delete';
COMMENT ON TABLE main.case_headings IS '@omit create,update,delete';
COMMENT ON TABLE main.case_footnotes IS '@omit create,update,delete';

-- PostGraphile only shows a table its role may read, so give the new tables the readers main.cases already has.
DO $$
DECLARE
    reader record;
BEGIN
    FOR reader IN
        SELECT DISTINCT CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(acl.grantee)) END AS name
        FROM pg_class, aclexplode(pg_class.relacl) AS acl
        WHERE pg_class.oid = 'main.cases'::regclass AND acl.privilege_type = 'SELECT'
    LOOP
        EXECUTE format(
            'GRANT SELECT ON main.case_structures, main.case_paragraphs, main.case_headings, main.case_footnotes TO %s',
            reader.name
        );
    END LOOP;
END
$$;

COMMIT;
