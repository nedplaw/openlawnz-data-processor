"""Runs nzcaseparse for the data processor.

Reads one JSON request per line on stdin and writes one JSON response per line on stdout, so a single Python process
serves many PDFs. src/nzcaseparse.ts is the other end.

Request:   {"path": "/path/to/judgment.pdf"}
Response:  {"result": <judgment.json, without boxes>, "markdown": "..."}
           {"unsupported": "<why nzcaseparse will not read this file>"}
           {"error": "<what went wrong>"}
On start:  {"ready": "<nzcaseparse version>"}
"""
import json
import os
import sys


def clean(value):
    """Postgres stores neither NUL characters nor unpaired surrogates."""
    if isinstance(value, str):
        return value.replace("\x00", " ").encode("utf-8", "replace").decode("utf-8")
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {key: clean(item) for key, item in value.items()}
    return value


def is_pdf(path):
    with open(path, "rb") as file:
        return b"%PDF-" in file.read(1024)


def parse(path):
    # PyMuPDF also opens HTML and plain text, so an error page saved as a .pdf would come back as a judgment
    if not is_pdf(path):
        return {"unsupported": "not_a_pdf: the file has no PDF header"}
    result = parse_pdf(path)
    verification = result["verification"]
    if verification["status"] == "unsupported":
        return {"unsupported": "; ".join(f"{r['code']}: {r['message']}" for r in verification["reasons"])}
    return {"result": clean(strip_boxes(result)), "markdown": clean(render_markdown(result))}


def main():
    # Keep the real stdout for responses and send anything a library prints to stderr.
    responses = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)

    def respond(message):
        responses.write(json.dumps(message, ensure_ascii=False) + "\n")
        responses.flush()

    respond({"ready": __version__})
    for line in sys.stdin.buffer:
        try:
            respond(parse(json.loads(line)["path"]))
        except Exception as error:
            respond({"error": f"{type(error).__name__}: {error}"})


if __name__ == "__main__":
    from nzcaseparse._version import __version__
    from nzcaseparse.boxes import strip_boxes
    from nzcaseparse.markdown import render_markdown
    from nzcaseparse.pipeline import parse_pdf

    main()
