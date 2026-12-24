// Turns nzcaseparse output into the values the processor stores, in the form the OpenLaw parsers give them.
import { courts, parseCourtFilingNumber, parseLocation } from "@openlawnz/openlawnz-parsers";
import { Court } from "@openlawnz/openlawnz-parsers/dist/types/Court.js";
import { Judge } from "@openlawnz/openlawnz-parsers/dist/types/Judge.js";
import { Representation } from "@openlawnz/openlawnz-parsers/dist/types/Representation.js";

type Party = { name: string, role: string };

export type NzcaseparseResult = {
    metadata: {
        court?: string,
        registry?: string,
        file_number?: string[],
        neutral_citation?: string,
        parties?: Party[],
        coram?: string[],
        given_by?: string,
        counsel?: string[],
        [key: string]: unknown
    },
    preamble: object[],
    paragraphs: { number: string, text: string, pages: number[], marker_ids: string[], quotes: { text: string }[] }[],
    headings: { text: string, page: number, before_paragraph: string | null }[],
    footnote_markers: { id: string, number: number, paragraph: string | null }[],
    footnotes: { number: number, text: string, page: number, referenced_by: string[] }[],
    appendices: object[],
    verification: { status: string, tier: string, nzcaseparse_version: string, schema_version: string }
}

export type CaseStructure = {
    nzcaseparseVersion: string,
    schemaVersion: string,
    status: string,
    tier: string,
    metadata: object,
    verification: object,
    preamble: object[],
    appendices: object[],
    markdown: string,
    paragraphs: { position: number, number: string, text: string, pages: number[], quotes: string[], footnote_numbers: number[] }[],
    headings: { position: number, text: string, page: number, before_paragraph: string | null }[],
    footnotes: { position: number, number: number, text: string, page: number, cited_in_paragraph: string | null }[]
}

// The quote marks the OpenLaw parsers write, and which their regexes expect
const straightenQuotes = (text: string) => text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\uFEFF/g, "");

const FOOTNOTE_DEFINITION = /^\[\^(\d+)\]: /;

export function getCaseText(markdown: string) {
    const definitions = new Map<number, string[]>();
    const lines: string[] = [];

    for (const markdownLine of straightenQuotes(markdown).split("\n")) {
        // Rules, and the rows that only set up a table
        if (markdownLine === "---" || /^\|[\s|-]*\|$/.test(markdownLine) || /^\| \| Party \|( Role \|)?$/.test(markdownLine)) {
            continue;
        }

        const definition = markdownLine.match(FOOTNOTE_DEFINITION);

        const line = markdownLine
            .replace(FOOTNOTE_DEFINITION, "[fn $1] ")
            // Set off by a space, so that a citation or section number keeps its own digits
            .replace(/ ?\[\^(\d+)\]/g, " [fn $1]")
            .replace(/^#{1,6} /, "")
            .replace(/^> /, "")
            .replace(/^\|(.*)\|$/, (_, cells) => cells.split(/ \| |^ \| /).join(" ").trim())
            // nzcaseparse escapes a printed *, so any other * is emphasis
            .replace(/\\([*<\]])|\*/g, (_, escaped) => escaped || "");

        if (definition) {
            const number = parseInt(definition[1]);
            definitions.set(number, [...(definitions.get(number) || []), line]);
        }

        lines.push(line);
    }

    const caseText = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";

    return { caseText, definitions };
}

// The footnotes and the places they are cited, index for index, as parseLegislation takes them.
// As with the PDF.js conversion, isValid means that every footnote was matched to one place in the text.
export function getFootnotes(result: NzcaseparseResult, definitions: Map<number, string[]>) {
    const cited = new Set(result.footnote_markers.map(marker => marker.number));
    const isValid = result.footnotes.length === definitions.size
        && cited.size === definitions.size
        && [...definitions].every(([number, lines]) => lines.length === 1 && cited.has(number));

    const numbers = isValid ? [...definitions.keys()].sort((a, b) => a - b) : [];

    return {
        isValid,
        footnoteContexts: numbers.map(number => `[fn ${number}]`),
        footnotes: numbers.map(number => definitions.get(number)![0])
    };
}

export function getCourt({ metadata }: NzcaseparseResult): Court | undefined {
    const printed = (metadata.court || "").toLowerCase();
    return (courts as Court[]).find(court => printed.includes(court.name.toLowerCase()));
}

// Only the High Court prints a registry. The appellate courts have no location.
export function getLocation({ metadata }: NzcaseparseResult): string {
    return parseLocation(metadata.registry ? `NEW ZEALAND ${metadata.registry}` : "");
}

export function getFilingNumber({ metadata }: NzcaseparseResult): string | undefined {
    return metadata.file_number?.length ? parseCourtFilingNumber(metadata.file_number[0]) : undefined;
}

// The citations OpenLaw already holds for the case, then the neutral citation printed on it if that is not one of them
export function getCitations({ metadata }: NzcaseparseResult, known: string[]): string[] {
    const printed = metadata.neutral_citation;
    const squash = (citation: string) => citation.replace(/\s/g, "").toLowerCase();
    return !printed || known.some(citation => squash(citation).includes(squash(printed))) ? known : [...known, printed];
}

const TITLES_AFTER_NAME: [RegExp, string][] = [
    [/\s+CJ$/, "chief-justice"],
    [/\s+P$/, "president"],
    [/\s+JJ?$/, "justice"]
];

const TITLES_BEFORE_NAME: [RegExp, string][] = [
    [/^(HIS|HER) HONOUR\s+/i, ""],
    [/^(THE )?HON(OURABLE)?\.?\s+/i, ""],
    [/^CHIEF JUSTICE\s+/i, "chief-justice"],
    [/^JUSTICE\s+/i, "justice"],
    [/^ASSOCIATE JUDGE\s+/i, "associate-judge"],
    [/^PRINCIPAL (\S+ COURT )?JUDGE\s+/i, "principal-judge"],
    [/^CHIEF JUDGE\s+/i, "chief-judge"],
    [/^(\S+ COURT )?JUDGE\s+/i, "judge"],
    [/^MASTER\s+/i, "master"]
];

export function getJudges({ metadata }: NzcaseparseResult): Judge[] {
    const printed = metadata.coram?.length
        ? metadata.coram
        : metadata.given_by && !/^the court$/i.test(metadata.given_by) ? [metadata.given_by] : [];

    const judges = printed.map(judge => {
        let name = straightenQuotes(judge).replace(/\s+/g, " ").trim();
        let title_id = "";
        for (const [title, id] of [...TITLES_AFTER_NAME, ...TITLES_BEFORE_NAME]) {
            if (title.test(name)) {
                name = name.replace(title, "");
                title_id = title_id || id;
            }
        }
        return { name, title_id };
    });

    // "Elias CJ, Arnold and O'Regan JJ": a judge with no title of their own shares the JJ at the end
    const sharesJJ = /\sJJ$/.test(printed[printed.length - 1] || "");

    return judges.map(({ name, title_id }) => ({
        name,
        title_id: title_id || (sharesJJ ? "justice" : null) as string
    }));
}

const INITIATING = ["applicant", "plaintiff", "appellant"];
const RESPONDING = ["respondent", "defendant"];

// main.party_type has five values. Any other role (an intervener, a third party) stays in the metadata only.
function getPartyType(role: string): string | undefined {
    if (/third party|third parties/i.test(role)) {
        return undefined;
    }
    // "First Plaintiff and First Counterclaim Defendant" is a plaintiff
    return role.replace(/counterclaim (plaintiff|defendant)s?/gi, "").toLowerCase().match(/applicant|plaintiff|appellant|respondent|defendant/)?.[0];
}

const CROWN = /^(R|REGINA|REX|(HER|HIS) MAJESTY THE (QUEEN|KING)|THE (QUEEN|KING|CROWN))$/i;

// "THE QUEEN v SMITH", where Smith appeals: the roles come from the order printed, so put the Crown's own back
function getParties({ metadata }: NzcaseparseResult): Party[] {
    const parties = metadata.parties || [];
    const crown = parties.find(party => CROWN.test(party.name) && party.role !== "Crown");
    const accused = parties.filter(party => party.role === "Crown" && !CROWN.test(party.name));

    return crown && accused.length
        ? parties.map(party => party === crown ? { ...party, role: "Crown" }
            : accused.includes(party) ? { ...party, role: crown.role } : party)
        : parties;
}

// Public bodies that counsel "for the Crown" act for when the Crown is not itself a party
const CROWN_BODY = /\b(attorney-general|solicitor-general|commissioner|chief executive|minister|ministry|department|police)\b/i;

const normaliseName = (name: string) => straightenQuotes(name).replace(/^the /i, "").replace(/\s+/g, " ").trim().toLowerCase();

export function getRepresentation(result: NzcaseparseResult): Representation {
    const parties = getParties(result);
    const counsel = (result.metadata.counsel || []).map(straightenQuotes);
    const isNamedCrown = (party: Party) => party.role === "Crown" || CROWN.test(party.name);
    const isCrown = parties.some(isNamedCrown) ? isNamedCrown : (party: Party) => CROWN_BODY.test(party.name);
    // The Crown responds to an appeal or application, and brings any other case. No party_type fits a prosecutor.
    const crownResponds = parties.some(party => INITIATING.includes(getPartyType(party.role) || ""));

    const side = (partyTypes: string[]) => {
        const isResponse = partyTypes === RESPONDING;
        const members = parties.filter(party => party.role === "Crown"
            ? crownResponds === isResponse
            : partyTypes.includes(getPartyType(party.role) || ""));
        const names = members.map(party => normaliseName(party.name));

        const appearance = counsel.flatMap(entry => {
            // "A Smith for the Respondent", "A Smith - Counsel for Respondent", "A Smith - Respondent"
            const appearsFor = entry.match(/^(.*?),?(?: -)?(?: counsel)? (?:for|on behalf of) (?:the )?(.*)$/i)
                || entry.match(/^(.*?) - (.*)$/);
            if (appearsFor) {
                const [, people, client] = appearsFor;
                const isClient = partyTypes.includes(getPartyType(client) || "")
                    || (members.some(isCrown) && /^crown\b/i.test(client))
                    || names.includes(normaliseName(client));
                return isClient && !/^no appearance/i.test(people)
                    ? people.split(/,\s*(?:and\s+)?|\s+(?:and|&)\s+/).map(name => name.trim()).filter(Boolean)
                    : [];
            }
            // "Appellant in person", "Mr Smith in person"
            const [person, inPerson] = entry.split(/,? (in person|representing (?:him|her|them)sel)/i);
            const surname = normaliseName(person).split(" ").pop()!;
            return inPerson && (partyTypes.includes(getPartyType(person) || "") || names.some(name => name.split(" ").includes(surname)))
                ? ["in person"]
                : [];
        });

        return {
            party_type: (members.length ? getPartyType(members[0].role) || (isResponse ? "respondent" : null) : null) as string,
            names: [...new Set(members.map(party => straightenQuotes(party.name).replace(/\b(ATTORNEY|SOLICITOR)- GENERAL\b/gi, "$1-GENERAL")))],
            appearance: [...new Set(appearance)]
        };
    };

    return { initiation: side(INITIATING), response: side(RESPONDING) };
}

export function getStructure(result: NzcaseparseResult, markdown: string): CaseStructure {
    const markers = new Map(result.footnote_markers.map(marker => [marker.id, marker]));

    return {
        nzcaseparseVersion: result.verification.nzcaseparse_version,
        schemaVersion: result.verification.schema_version,
        status: result.verification.status,
        tier: result.verification.tier,
        metadata: result.metadata,
        verification: result.verification,
        preamble: result.preamble,
        appendices: result.appendices,
        markdown,
        paragraphs: result.paragraphs.map((paragraph, position) => ({
            position,
            number: paragraph.number,
            text: paragraph.text,
            pages: paragraph.pages,
            quotes: paragraph.quotes.map(quote => quote.text),
            footnote_numbers: paragraph.marker_ids.flatMap(id => markers.get(id)?.number ?? [])
        })),
        headings: result.headings.map((heading, position) => ({ position, ...heading })).map(
            ({ position, text, page, before_paragraph }) => ({ position, text, page, before_paragraph })
        ),
        footnotes: result.footnotes.map((footnote, position) => ({
            position,
            number: footnote.number,
            text: footnote.text,
            page: footnote.page,
            cited_in_paragraph: footnote.referenced_by.map(id => markers.get(id)?.paragraph).find(Boolean) ?? null
        }))
    };
}
