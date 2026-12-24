import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import { existsSync } from "fs";
import { createInterface } from "readline";
import { fileURLToPath } from "url";
import { NzcaseparseResult } from "./nzcaseparseFields.js";

const FILE_TIMEOUT_MS = 120_000;

const workerScript = fileURLToPath(new URL("../python/nzcaseparse_worker.py", import.meta.url));
const localPython = fileURLToPath(new URL("../.venv/bin/python", import.meta.url));

export type NzcaseparseResponse =
    { ready: string } |
    { result: NzcaseparseResult, markdown: string } |
    { unsupported: string } |
    { error: string };

export function getPythonPath() {
    return process.env.NZCASEPARSE_PYTHON || (existsSync(localPython) ? localPython : "python3");
}

// One long-lived Python process that parses one PDF at a time. If the process dies or hangs, only the file it was on
// fails, and the next file starts a new process.
export class Nzcaseparse {

    private child?: ChildProcessWithoutNullStreams;
    private waiting?: (response: NzcaseparseResponse) => void;
    private queue: Promise<unknown> = Promise.resolve();

    public parse(path: string): Promise<NzcaseparseResponse> {
        const response = this.queue.then(async () => {
            if (!this.child) {
                const started = await this.start();
                if (!("ready" in started)) {
                    return started;
                }
            }
            return this.exchange(() => this.child!.stdin.write(JSON.stringify({ path }) + "\n"));
        });
        this.queue = response;
        return response;
    }

    // Throws, saying what to do about it, if nzcaseparse cannot run here. Returns its version.
    public async check(): Promise<string> {
        const started = await this.start();
        this.stop();
        if (!("ready" in started)) {
            throw new Error(
                `nzcaseparse cannot run with "${getPythonPath()}". Run "npm run setup:nzcaseparse", or set CASE_PARSER=pdfjs to do without it.\n`
                + ("error" in started ? started.error : "")
            );
        }
        return started.ready;
    }

    public stop() {
        this.child?.kill("SIGKILL");
        this.child = undefined;
    }

    private start(): Promise<NzcaseparseResponse> {
        return this.exchange(() => {
            const child = spawn(getPythonPath(), [workerScript]);
            this.child = child;

            let stderr = "";
            child.stderr.on("data", data => stderr = (stderr + data).slice(-2000));

            const failed = (reason: string) => {
                if (this.child === child) {
                    this.child = undefined;
                    this.waiting?.({ error: `${reason} ${stderr}`.trim() });
                }
            };
            child.on("error", error => failed(error.message));
            child.on("close", (code, signal) => failed(`Python stopped (${signal || code}).`));
            child.stdin.on("error", () => { }); // "close" reports it

            createInterface({ input: child.stdout }).on("line", line => {
                if (this.child === child) {
                    this.waiting?.(JSON.parse(line));
                }
            });
        });
    }

    private exchange(send: () => void): Promise<NzcaseparseResponse> {
        return new Promise(resolve => {
            const timeout = setTimeout(() => {
                this.stop();
                this.waiting?.({ error: `No answer in ${FILE_TIMEOUT_MS / 1000} seconds` });
            }, FILE_TIMEOUT_MS);

            this.waiting = response => {
                clearTimeout(timeout);
                this.waiting = undefined;
                resolve(response);
            };

            send();
        });
    }
}
