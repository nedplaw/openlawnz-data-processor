import { parentPort, workerData } from "worker_threads";
import CaseRecord, { ProcessedCaseRecord } from "./CaseRecord.js"

if (!parentPort) {
    throw new Error("Must be run in a thread context");
}

import {
    parseFromPDFJSConversion,
    convertPDFURLWithPDFJS,
    parseLocation,
    parseNeutralCitation,
    parseCourt,
    parseLawReport,
    parseCategory,
    parseCourtFilingNumber,
    parseRepresentation,
    parseLegislation,
    parseJudges,
    courts,
    lawReports,
    judgeTitles,
    getVersion,
    parseFromAzureOCRConversion
} from '@openlawnz/openlawnz-parsers';
import path from "path";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { getS3Client, MultiThreadProcessMessageCMD } from "./utils.js";
import { Nzcaseparse } from "./nzcaseparse.js";
import {
    CaseStructure,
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
import { S3 } from "@aws-sdk/client-s3";

const parsersVersion = getVersion();

let S3Client: S3;

try {
    S3Client = getS3Client();
} catch {

}

// Suppress pdfjs warnings. TODO: Wire up to using port
console.log = function () { };
console.error = function () { };

const {
    localCasePath,
    allLegislation,
    OCRBucket,
    reprocessOCR,
    savePermanentJSONPath,
    permamentOCR,
    caseParser } = workerData;

const nzcaseparse = new Nzcaseparse();

parentPort.on("message", (async (records: CaseRecord[]) => {
    const results: string[] = [];
    try {
        // Settled one by one, so that a file nothing can read does not drop the others in its batch
        const outcomes = await Promise.allSettled(records.map(async (caseRecord): Promise<string> => {

            let caseText;
            let footnoteContexts;
            let footnotes;
            let isValid;
            let conversionEngine: string;
            let parsed: NzcaseparseResult | undefined;
            let structure: CaseStructure | undefined;

            const fileKey = caseRecord.fileKey;
            const filePath = path.join(localCasePath, caseRecord.fileKey);

            if (!existsSync(filePath)) {
                throw (`processCase: ${filePath} does not exist`);
            }

            if (caseRecord.fromOCR && !reprocessOCR) {
                conversionEngine = 'azure';
                try {
                    const ocrLocalPath = path.join(permamentOCR, fileKey);
                    let pages;

                    if (existsSync(ocrLocalPath)) {
                        pages = JSON.parse(readFileSync(ocrLocalPath).toString());
                    } else {
                        const data = await S3Client.getObject({
                            Bucket: OCRBucket,
                            Key: fileKey
                        });
                        const jsonData = await data.Body?.transformToString() || "";
                        writeFileSync(ocrLocalPath, jsonData)
                        pages = JSON.parse(jsonData);
                    }
                    
                    ({ caseText, footnoteContexts, footnotes, isValid } = parseFromAzureOCRConversion(pages));
                } catch (ex) {
                    throw (`processCase: ${filePath} OCR error`);
                }

            } else {
                const response = caseParser === 'nzcaseparse' ? await nzcaseparse.parse(filePath) : undefined;

                if (response && "result" in response) {
                    conversionEngine = 'nzcaseparse';
                    parsed = response.result;
                    structure = getStructure(parsed, response.markdown);
                    const text = getCaseText(response.markdown);
                    caseText = text.caseText;
                    ({ footnoteContexts, footnotes, isValid } = getFootnotes(parsed, text.definitions));
                } else {
                    if (response) {
                        parentPort!.postMessage({
                            cmdType: "log",
                            data: `nzcaseparse did not parse ${fileKey}, using pdfjs: ${JSON.stringify(response)}`
                        });
                    }

                    conversionEngine = 'pdfjs'
                    const pages = await convertPDFURLWithPDFJS("file://" + filePath);

                    ({ caseText, footnoteContexts, footnotes, isValid } = parseFromPDFJSConversion(pages));
                }
            }

            if (!caseText) {
                throw (`processCase: ${filePath} No case text (and processPDF didn't throw Error)`);
            }

            parentPort!.postMessage({
                cmdType: "log",
                data: `Process case: ${caseRecord.fileKey}`
            });

            try {
                const fileProvider = caseRecord.fileProvider;
                const caseLocation = parsed ? getLocation(parsed) : parseLocation(caseText);
                const caseCitations = parseNeutralCitation({
                    caseCitations: parsed ? getCitations(parsed, caseRecord.caseCitations) : caseRecord.caseCitations,
                    fileKey: caseRecord.fileKey,
                    caseDate: caseRecord.caseDate,
                    caseText: caseText,
                });
                const court = (parsed && getCourt(parsed)) || parseCourt({
                    caseText: caseText,
                    caseCitations,
                    courts,
                });
                const lawReport = parseLawReport(lawReports, caseCitations);
                const category = parseCategory(fileProvider, court, lawReport);
                const filingNumber = (parsed && getFilingNumber(parsed)) || parseCourtFilingNumber(caseText);
                const representation = parsed ? getRepresentation(parsed) : parseRepresentation(caseText);
                const legislation = parseLegislation({
                    allLegislation,
                    caseText,
                    footnoteContexts,
                    footnotes,
                    fileKey,
                    isValid,
                });
                const judges = parsed ? getJudges(parsed) : parseJudges({ judgeTitles, fileKey, caseText });
                const saveFilePath = path.join(savePermanentJSONPath, caseRecord.fileKey + ".json");

                writeFileSync(saveFilePath, JSON.stringify(new ProcessedCaseRecord(
                    caseRecord.fileURL,
                    caseRecord.fileKey,
                    caseRecord.fileProvider,
                    caseRecord.caseDate,
                    caseRecord.caseNames,
                    caseRecord.dateAccessed,
                    isValid,
                    caseText,
                    caseCitations,
                    caseLocation,
                    representation,
                    category,
                    court,
                    filingNumber,
                    lawReport,
                    legislation,
                    judges,
                    conversionEngine,
                    '',
                    parsersVersion,
                    structure

                ), null, 4))

                return saveFilePath;

            } catch (ex) {
                throw (`processCase: ${filePath} error: \t` + ex);
            }

        }))

        for (const outcome of outcomes) {
            if (outcome.status === "fulfilled") {
                results.push(outcome.value);
            } else {
                parentPort!.postMessage({
                    cmdType: "error",
                    data: outcome.reason
                });
            }
        }

    } catch (ex) {
        parentPort!.postMessage({
            cmdType: "error",
            data: ex
        });
    }

    parentPort!.postMessage({
        cmdType: "finish",
        data: results
    } satisfies MultiThreadProcessMessageCMD<string>);

}));
