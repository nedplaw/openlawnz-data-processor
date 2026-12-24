import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import type { Pool } from "pg";
import { CaseStructure } from "./nzcaseparseFields.js";

const migration = fileURLToPath(new URL("../data/migrations/001_nzcaseparse.sql", import.meta.url));

// Runs before anything is truncated, so a database that refuses the migration is left as it was
export async function ensureStructureTables(pool: Pool) {
    const { rows } = await pool.query(`
        SELECT COUNT(to_regclass(name)) AS count
        FROM unnest(ARRAY['main.case_structures', 'main.case_paragraphs', 'main.case_headings', 'main.case_footnotes']) AS name`);

    if (rows[0].count < 4) {
        await pool.query(readFileSync(migration, "utf8"));
    }
}

export async function insertStructure(pool: Pool, caseId: string, structure: CaseStructure) {
    await pool.query(`
        INSERT INTO main.case_structures (
            case_id, nzcaseparse_version, schema_version, status, tier, metadata, verification, preamble, appendices, markdown)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING`, [
        caseId,
        structure.nzcaseparseVersion,
        structure.schemaVersion,
        structure.status,
        structure.tier,
        JSON.stringify(structure.metadata),
        JSON.stringify(structure.verification),
        JSON.stringify(structure.preamble),
        JSON.stringify(structure.appendices),
        structure.markdown
    ]);

    await pool.query(`
        INSERT INTO main.case_paragraphs (case_id, "position", number, text, pages, quotes, footnote_numbers)
        SELECT $1, "position", number, text, pages, quotes, footnote_numbers
        FROM jsonb_to_recordset($2::jsonb) AS paragraph(
            "position" integer, number text, text text, pages integer[], quotes text[], footnote_numbers integer[])
        ON CONFLICT DO NOTHING`, [caseId, JSON.stringify(structure.paragraphs)]);

    await pool.query(`
        INSERT INTO main.case_headings (case_id, "position", text, page, before_paragraph)
        SELECT $1, "position", text, page, before_paragraph
        FROM jsonb_to_recordset($2::jsonb) AS heading("position" integer, text text, page integer, before_paragraph text)
        ON CONFLICT DO NOTHING`, [caseId, JSON.stringify(structure.headings)]);

    await pool.query(`
        INSERT INTO main.case_footnotes (case_id, "position", number, text, page, cited_in_paragraph)
        SELECT $1, "position", number, text, page, cited_in_paragraph
        FROM jsonb_to_recordset($2::jsonb) AS footnote(
            "position" integer, number integer, text text, page integer, cited_in_paragraph text)
        ON CONFLICT DO NOTHING`, [caseId, JSON.stringify(structure.footnotes)]);
}
