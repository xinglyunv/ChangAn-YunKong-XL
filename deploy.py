#!/usr/bin/env python3
"""Deploy ~/workspace/changan-app to Vercel (production) via the connector.

Usage: python3 deploy.py
Prints the live URL on success. Requires the Vercel connector to be
connected and the project changan-car-control-free to exist.

How it works: builds the create_deployment JSON (text files inlined as
utf-8, car image as base64 webp), writes it to /tmp/vercel-deploy-args.json,
then calls the connector CLI. The JSON must stay under 131072 bytes
(MAX_ARG_STRLEN); the car image is kept small (720px webp) for this reason.
If the payload grows past the limit, shrink the image further or split the
deploy.
App-only files are deliberately NOT in the list below and never count toward
the limit: public/vendor/ (local Three.js, ~700KB) and
public/changan-direct.js (native direct-to-Changan module) ship to the IPA
via `cap sync` only; H5 loads Three.js from vendor/ with a CDN onerror
fallback, and changan-direct.js 404s harmlessly in H5.
"""
import base64
import json
import os
import re
import subprocess
import sys

APP_DIR = os.path.expanduser("~/workspace/changan-app")
TEAM_ID = "team_Uft30lVbbkxUz2vBiZii178B"
PROJECT_ID = "prj_XG0fJal5BidS7AcKNBvJzuuGQYBv"
PROJECT_NAME = "changan-car-control-free"
ARGS_FILE = "/tmp/vercel-deploy-args.json"
MAX_ARG = 131072


def read_text(p):
    with open(p, "r", encoding="utf-8") as f:
        return f.read()


def _protect_quoted(text):
    """Replace '...' and "..." spans with placeholders; returns (text, spans)."""
    spans = []
    def repl(m):
        spans.append(m.group(0))
        return "\x00%d\x00" % (len(spans) - 1)
    text = re.sub(r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"", repl, text)
    return text, spans


def _restore_quoted(text, spans):
    for i, s in enumerate(spans):
        text = text.replace("\x00%d\x00" % i, s)
    return text


def _min_css(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text, spans = _protect_quoted(text)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s*([{}:;,>])\s*", r"\1", text)
    text = text.replace(";}", "}")
    text = _restore_quoted(text, spans)
    return text.strip()


def _min_html(text):
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text, spans = _protect_quoted(text)
    text = re.sub(r">\s+<", "><", text)
    text = re.sub(r"\s+", " ", text)
    text = _restore_quoted(text, spans)
    # HTML 属性用单引号同样合法，且 JSON 里单引号不用转义（双引号要写成 \"）；
    # 只有源文件里没有任何单引号时才转，避免属性值含单引号时破坏 HTML。
    if "'" not in text:
        text = text.replace('"', "'")
    return text.strip()


def _min_js(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"(?m)^\s*//[^\n]*\n", "", text)
    lines = []
    for line in text.split("\n"):
        line = line.strip()
        if not line:
            continue
        # only collapse inner whitespace on lines without string/template
        # literals; otherwise only the leading indent is stripped (safe).
        if "`" not in line:
            # protect '...' and "..." spans, collapse whitespace outside
            # them, and drop spaces around punctuation/operators outside
            # them. + - * / are deliberately left alone: a/b/c, a+b and
            # ++/-- and regex literals must not be re-tokenized.
            line, spans = _protect_quoted(line)
            # 尾随 // 注释：引号已保护，剩下的 // 一律是注释（本项目三处 JS
            # 里没有含 // 的正则字面量，也没有模板字符串里的 //；新加代码须
            # 保持这一点，否则这行会把正则/模板截断）。
            line = re.sub(r"//.*$", "", line).rstrip()
            if not line:
                continue
            line = re.sub(r"\s+", " ", line)
            line = re.sub(r"\s*([=,;:\(\)\{\}])\s*", r"\1", line)
            line = re.sub(r"\s*(&&|\|\||<|>|\&|\||!|%)\s*", r"\1", line)
            line = _restore_quoted(line, spans)
        lines.append(line)
    # join adjacent lines where the boundary is unambiguous, saving the
    # newline byte. A line ending in ; { } , ( [ = : ? & | ! ~ ^ < > or an
    # operator cannot continue into the next line as the same token, except:
    #   - a line ending in / followed by / or * would start a comment
    #   - a line ending in + or - followed by the same char would make ++/--
    #   - a line ending in ) ] } followed by / would turn a regex into division
    #   - any line containing a backtick (multi-line template literal)
    out = []
    for line in lines:
        if not out:
            out.append(line)
            continue
        prev = out[-1]
        if "`" in prev or "`" in line or not prev or prev[-1] not in ";{,(=:?&|!~^<>+-*/%":
            out.append(line)
            continue
        if prev[-1] == "/" and line[:1] in ("/", "*"):
            out.append(line); continue
        if prev[-1] == "*" and line[:1] == "/":
            out.append(line); continue
        if prev[-1] == "+" and line.startswith("+"):
            out.append(line); continue
        if prev[-1] == "-" and line.startswith("-"):
            out.append(line); continue
        if prev[-1] in (")", "]", "}") and line.startswith("/"):
            out.append(line); continue
        out[-1] = prev + line
    return "\n".join(out)


def minify_text(path, text):
    """Deploy-time minify only (sources stay readable). Strips comments and
    collapses whitespace; keeps the payload under the 131072-byte limit."""
    if path.endswith(".css"):
        return _min_css(text)
    if path.endswith(".html"):
        return _min_html(text)
    if path.endswith(".js"):
        return _min_js(text)
    return re.sub(r"\n\s*\n", "\n", text)


def _min_viewer3d(text):
    """H5-only strip for the deployed copy: MODEL_FILES is only read inside
    modelUrlFor() behind isNativeApp() && (short-circuit), so H5 never
    evaluates it; the Capacitor App reads the untouched source via cap sync,
    so local models keep working. Saves ~251 bytes of payload."""
    m = minify_text("public/viewer3d.js", text)
    m2 = re.sub(r"var MODEL_FILES=\{[^}]*\};?", "", m)
    if m2 == m:
        raise SystemExit("MODEL_FILES strip failed: pattern not found in viewer3d.js")
    return m2


def read_b64(p):
    with open(p, "rb") as f:
        return base64.b64encode(f.read()).decode()


def main():
    files = [
        {"file": "public/index.html", "data": minify_text("public/index.html", read_text(f"{APP_DIR}/public/index.html")), "encoding": "utf-8"},
        {"file": "public/styles.css", "data": minify_text("public/styles.css", read_text(f"{APP_DIR}/public/styles.css")), "encoding": "utf-8"},
        {"file": "public/app.js", "data": minify_text("public/app.js", read_text(f"{APP_DIR}/public/app.js")), "encoding": "utf-8"},
        {"file": "public/viewer3d.js", "data": _min_viewer3d(read_text(f"{APP_DIR}/public/viewer3d.js")), "encoding": "utf-8"},
        {"file": "api/changan.js", "data": minify_text("api/changan.js", read_text(f"{APP_DIR}/api/changan.js")), "encoding": "utf-8"},
        {"file": "vercel.json", "data": read_text(f"{APP_DIR}/vercel.json"), "encoding": "utf-8"},
        {"file": "package.json", "data": read_text(f"{APP_DIR}/package.json"), "encoding": "utf-8"},
    ]
    args = {
        "teamId": TEAM_ID,
        "requestBody": {
            "name": PROJECT_NAME,
            "project": PROJECT_ID,
            "target": "production",
            "files": files,
        },
    }
    payload = json.dumps(args, ensure_ascii=False)
    # 上限按字节算（shell 单个参数 MAX_ARG_STRLEN=131072 字节）；
    # 中文在 UTF-8 下占 3 字节，len(字符数) 会低估，必须用字节数。
    payload_bytes = len(payload.encode("utf-8"))
    if payload_bytes > MAX_ARG:
        print(f"payload too large: {payload_bytes} bytes > {MAX_ARG}, shrink the image or split the deploy", file=sys.stderr)
        sys.exit(1)
    with open(ARGS_FILE, "w") as f:
        f.write(payload)
    print(f"payload {payload_bytes} bytes, deploying...")

    # call-tool reads the JSON from the shell; use a file redirect via bash -c
    cmd = f'/opt/hatch/bin/vercel call-tool --name create_deployment --arguments-json "$(cat {ARGS_FILE})"'
    result = subprocess.run(["bash", "-c", cmd], capture_output=True, text=True, timeout=600)
    out = result.stdout.strip()
    if not out:
        print("empty response from vercel", file=sys.stderr)
        print(result.stderr[:2000], file=sys.stderr)
        sys.exit(1)
    try:
        data = json.loads(out)
        text = data["content"][0]["text"]
        dep = json.loads(text)["result"]["deployment"]
    except Exception as e:
        print(f"could not parse deployment response: {e}", file=sys.stderr)
        print(out[:2000], file=sys.stderr)
        sys.exit(1)
    dep_id = dep["id"]
    url = dep["url"]
    print(f"deployment {dep_id} state={dep.get('state')} url=https://{url}")
    print(f"alias: https://{PROJECT_NAME}.vercel.app")
    return dep_id


if __name__ == "__main__":
    main()
