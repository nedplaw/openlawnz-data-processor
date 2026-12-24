import assert from "node:assert/strict";
import { test } from "node:test";
import {
    getCaseText,
    getCitations,
    getCourt,
    getFilingNumber,
    getFootnotes,
    getJudges,
    getLocation,
    getRepresentation,
    getStructure,
    NzcaseparseResult
} from "./nzcaseparseFields.js";

const result = (metadata: NzcaseparseResult["metadata"], rest: Partial<NzcaseparseResult> = {}): NzcaseparseResult => ({
    metadata,
    preamble: [],
    paragraphs: [],
    headings: [],
    footnote_markers: [],
    footnotes: [],
    appendices: [],
    verification: { status: "checks_passed", tier: "supported", nzcaseparse_version: "0.1.0", schema_version: "1" },
    ...rest
});

const markdown = [
    "# Smith v Jones [2020] NZSC 1", "",
    "| |", "|---|", "| IN THE SUPREME COURT OF NEW ZEALAND |", "",
    "| | Party | Role |", "|---|---|---|", "| **BETWEEN** | JOHN SMITH | Appellant |", "| **AND** | MARY JONES | Respondent |", "",
    "---", "",
    "## REASONS", "", "| | Para No. |", "|---|---|", "| Elias CJ | [1] |", "",
    "[1]\tThe *Crimes Act 1961* applies,[^1] as in *R v Brown* [2019] NZCA 36[^2] at 5 \\* 3.", "",
    "> “quoted”", "",
    "[^1]: Section 4.", "",
    "[^2]: See [2018] NZHC 9.", ""
].join("\n");

const cited = {
    footnote_markers: [{ id: "m1", number: 1, paragraph: "1" }, { id: "m2", number: 2, paragraph: "1" }],
    footnotes: [
        { number: 1, text: "Section 4.", page: 2, referenced_by: ["m1"] },
        { number: 2, text: "See [2018] NZHC 9.", page: 2, referenced_by: ["m2"] }
    ]
};

test("the case text is the Markdown without its markup", () => {
    assert.equal(getCaseText(markdown).caseText, [
        "Smith v Jones [2020] NZSC 1", "",
        "IN THE SUPREME COURT OF NEW ZEALAND", "",
        "BETWEEN JOHN SMITH Appellant", "AND MARY JONES Respondent", "",
        "REASONS", "", "Para No.", "Elias CJ [1]", "",
        "[1]\tThe Crimes Act 1961 applies, [fn 1] as in R v Brown [2019] NZCA 36 [fn 2] at 5 * 3.", "",
        "\"quoted\"", "",
        "[fn 1] Section 4.", "",
        "[fn 2] See [2018] NZHC 9.", ""
    ].join("\n"));
});

test("footnotes line up with the places that cite them", () => {
    const { definitions } = getCaseText(markdown);
    assert.deepEqual(getFootnotes(result({}, cited), definitions), {
        isValid: true,
        footnoteContexts: ["[fn 1]", "[fn 2]"],
        footnotes: ["[fn 1] Section 4.", "[fn 2] See [2018] NZHC 9."]
    });
});

test("a footnote nothing cites makes the footnotes invalid", () => {
    const { definitions } = getCaseText(markdown);
    const uncited = { ...cited, footnote_markers: cited.footnote_markers.slice(1) };
    assert.deepEqual(getFootnotes(result({}, uncited), definitions), { isValid: false, footnoteContexts: [], footnotes: [] });
});

test("court, location and filing number keep the OpenLaw form", () => {
    const parsed = result({
        court: "IN THE HIGH COURT OF NEW ZEALAND", registry: "PALMERSTON NORTH REGISTRY", file_number: ["CIV 2007-441-000796"]
    });
    assert.equal(getCourt(parsed)?.id, "high-court");
    assert.equal(getLocation(parsed), "Palmerston North");
    assert.equal(getFilingNumber(parsed), "2007-441-000796");
    assert.equal(getFilingNumber(result({ file_number: ["SC 28/2012"] })), "28/2012");
    assert.equal(getLocation(result({})), undefined);
});

test("a printed neutral citation is added once, after the citations already held", () => {
    const parsed = result({ neutral_citation: "[2012] NZSC 81" });
    assert.deepEqual(getCitations(parsed, ["SC 28/2012"]), ["SC 28/2012", "[2012] NZSC 81"]);
    assert.deepEqual(getCitations(parsed, ["[2012]  NZSC 81"]), ["[2012]  NZSC 81"]);
    assert.deepEqual(getCitations(result({}), ["SC 28/2012"]), ["SC 28/2012"]);
});

test("a bench gives each judge the title printed for them", () => {
    assert.deepEqual(getJudges(result({ coram: ["Elias CJ", "William Young  P", "Arnold", "O’Regan JJ"], given_by: "the Court" })), [
        { name: "Elias", title_id: "chief-justice" },
        { name: "William Young", title_id: "president" },
        { name: "Arnold", title_id: "justice" },
        { name: "O'Regan", title_id: "justice" }
    ]);
});

test("a judge sitting alone comes from the judgment heading", () => {
    const only = (given_by: string) => getJudges(result({ given_by }));
    assert.deepEqual(only("COOPER J"), [{ name: "COOPER", title_id: "justice" }]);
    assert.deepEqual(only("HON JUSTICE JOHN HANSEN"), [{ name: "JOHN HANSEN", title_id: "justice" }]);
    assert.deepEqual(only("ASSOCIATE JUDGE D.I. GENDALL"), [{ name: "D.I. GENDALL", title_id: "associate-judge" }]);
    assert.deepEqual(only("the Court"), []);
});

test("parties and counsel go to the side they are on", () => {
    assert.deepEqual(getRepresentation(result({
        parties: [
            { name: "OAK TREE LIMITED", role: "First Appellant" },
            { name: "RICHARD BOS", role: "Second Appellant" },
            { name: "THE KING", role: "Respondent" },
            { name: "LAW SOCIETY", role: "Intervener" }
        ],
        counsel: ["J G Krebs and A B Lee for Appellants", "K S Grau for Crown", "C D Moe for Intervener"]
    })), {
        initiation: { party_type: "appellant", names: ["OAK TREE LIMITED", "RICHARD BOS"], appearance: ["J G Krebs", "A B Lee"] },
        response: { party_type: "respondent", names: ["THE KING"], appearance: ["K S Grau"] }
    });
});

test("a party appearing in person is recorded on their side only", () => {
    const { initiation, response } = getRepresentation(result({
        parties: [{ name: "A", role: "Applicant" }, { name: "B", role: "Respondent" }],
        counsel: ["Applicant in person"]
    }));
    assert.deepEqual(initiation.appearance, ["in person"]);
    assert.deepEqual(response.appearance, []);
});

test("the structure links paragraphs and footnotes both ways", () => {
    const structure = getStructure(result({}, {
        ...cited,
        paragraphs: [{ number: "1", text: "Text", pages: [2], marker_ids: ["m1", "m2"], quotes: [{ text: "quoted" }] }]
    }), markdown);
    assert.deepEqual(structure.paragraphs, [
        { position: 0, number: "1", text: "Text", pages: [2], quotes: ["quoted"], footnote_numbers: [1, 2] }
    ]);
    assert.deepEqual(structure.footnotes.map(footnote => footnote.cited_in_paragraph), ["1", "1"]);
});

test("the Crown is the respondent to an appeal, and brings a prosecution", () => {
    const criminal = (first: string, firstRole: string, second: string, secondRole: string, counsel: string[]) =>
        getRepresentation(result({ parties: [{ name: first, role: firstRole }, { name: second, role: secondRole }], counsel }));

    const appeal = {
        initiation: { party_type: "applicant", names: ["ALAN GREER"], appearance: ["K D O'Brien"] },
        response: { party_type: "respondent", names: ["THE QUEEN"], appearance: ["S P France"] }
    };
    const counsel = ["K D O’Brien for Applicant", "S P France for Crown"];
    assert.deepEqual(criminal("ALAN GREER", "Applicant", "THE QUEEN", "Crown", counsel), appeal);
    assert.deepEqual(criminal("THE QUEEN", "Applicant", "ALAN GREER", "Crown", counsel), appeal);

    assert.deepEqual(criminal("THE KING", "Crown", "TERRANCE RUDOLPH", "Defendant", ["H Steele for the Crown", "W Andrews for the Defendant"]), {
        initiation: { party_type: null, names: ["THE KING"], appearance: ["H Steele"] },
        response: { party_type: "defendant", names: ["TERRANCE RUDOLPH"], appearance: ["W Andrews"] }
    });
});

test("counsel can be listed with an ampersand, or for a party by name", () => {
    const { initiation, response } = getRepresentation(result({
        parties: [{ name: "A", role: "Appellant" }, { name: "THE AUCKLAND CITY COUNCIL", role: "Respondent" }, { name: "B", role: "Second Respondent" }],
        counsel: ["S A Grant & T A Chubb for Appellant", "S J Bonnar for the Auckland City Council", "No appearance for Second Respondent"]
    }));
    assert.deepEqual(initiation.appearance, ["S A Grant", "T A Chubb"]);
    assert.deepEqual(response.appearance, ["S J Bonnar"]);
});

test("a counterclaim does not hide which side a party is on", () => {
    const { initiation, response } = getRepresentation(result({
        parties: [
            { name: "A", role: "Plaintiff and First Counterclaim Defendant" },
            { name: "B", role: "Defendant/Counterclaim Plaintiff" },
            { name: "C", role: "Second Counterclaim Defendant" }
        ]
    }));
    assert.deepEqual([initiation.party_type, initiation.names], ["plaintiff", ["A"]]);
    assert.deepEqual([response.party_type, response.names], ["defendant", ["B"]]);
});

test("counsel can be listed after a dash, for the Crown, or in person by name", () => {
    const { initiation, response } = getRepresentation(result({
        parties: [{ name: "EDWARD COLLINGWOOD & ORS", role: "Applicant" }, { name: "MINISTRY OF JUSTICE", role: "First Respondent" }, { name: "B", role: "Second Respondent" }],
        counsel: ["E Collingwood in person", "T. Bennion for Crown", "J. Ferguson - Counsel for First Respondent", "P. Appleton & B Charmley - Second Respondent"]
    }));
    assert.deepEqual(initiation.appearance, ["in person"]);
    assert.deepEqual(response.appearance, ["T. Bennion", "J. Ferguson", "P. Appleton", "B Charmley"]);
});
