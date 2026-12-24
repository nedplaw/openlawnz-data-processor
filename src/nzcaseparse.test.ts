import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Nzcaseparse } from "./nzcaseparse.js";

const directory = mkdtempSync(path.join(tmpdir(), "nzcaseparse-"));

// Stands in for Python: echoes each path, and dies on crash.pdf
const fakePython = path.join(directory, "python");
writeFileSync(fakePython, `#!${process.execPath}
console.log(JSON.stringify({ ready: "test" }));
require("readline").createInterface({ input: process.stdin }).on("line", line => {
    const { path } = JSON.parse(line);
    if (path === "crash.pdf") {
        console.error("boom");
        process.exit(3);
    }
    console.log(JSON.stringify({ unsupported: path }));
});
`);
chmodSync(fakePython, 0o755);

test("a crash fails only the file it happened on", async () => {
    process.env.NZCASEPARSE_PYTHON = fakePython;
    const parser = new Nzcaseparse();
    const responses = await Promise.all(["a.pdf", "crash.pdf", "b.pdf"].map(file => parser.parse(file)));
    parser.stop();
    assert.deepEqual(responses[0], { unsupported: "a.pdf" });
    assert.match((responses[1] as { error: string }).error, /boom/);
    assert.deepEqual(responses[2], { unsupported: "b.pdf" });
});

test("a missing Python is reported with what to do about it", async () => {
    process.env.NZCASEPARSE_PYTHON = path.join(directory, "missing");
    await assert.rejects(new Nzcaseparse().check(), /npm run setup:nzcaseparse/);
});

test("nzcaseparse itself answers, when it is installed", async t => {
    delete process.env.NZCASEPARSE_PYTHON;
    const installed = new Nzcaseparse();
    try {
        await installed.check();
    } catch {
        return t.skip("nzcaseparse is not installed");
    }
    const notAPdf = path.join(directory, "not.pdf");
    writeFileSync(notAPdf, "<html><body>403 Forbidden</body></html>");
    const response = await installed.parse(notAPdf);
    installed.stop();
    assert.match((response as { unsupported: string }).unsupported, /not_a_pdf/);
});
