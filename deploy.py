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
viewer3d.js is also NOT in the list: the deployed index.html rewrites its
<script src> to https://wwd.yxmama.com/viewer3d.js (same-version file served
by the download server), saving ~14KB of payload; the source file stays in
public/ for `cap sync` and for building the download-server copy
(see _min_viewer3d). Run `python3 deploy.py --check` to measure the payload
without deploying.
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
    """下载服务器用的 viewer3d.js 副本：与部署包同版本 minify + 去 MODEL_FILES。
    H5 部署包里不再带 viewer3d.js（改走 https://wwd.yxmama.com/viewer3d.js），
    但下载服务器上的那份仍由这段逻辑产出（部署前先传同版本文件到下载服务器）。
    Saves ~251 bytes of payload."""
    m = minify_text("public/viewer3d.js", text)
    m2 = re.sub(r"var MODEL_FILES=\{[^}]*\};?", "", m)
    if m2 == m:
        raise SystemExit("MODEL_FILES strip failed: pattern not found in viewer3d.js")
    return m2


def _min_features209(text):
    """下载服务器用的 features209.js 副本：与部署包同版本 minify。
    H5 部署包里不带 features209.js（改走 https://wwd.yxmama.com/features209.js），
    但下载服务器上的那份仍由这段逻辑产出（部署前先传同版本文件到下载服务器）。"""
    return minify_text("public/features209.js", text)


def _min_userlog(text):
    """下载服务器用的 userlog.js 副本：与部署包同版本 minify。
    H5 部署包里不带 userlog.js（改走 https://wwd.yxmama.com/userlog.js），
    但下载服务器上的那份仍由这段逻辑产出（部署前先传同版本文件到下载服务器）。"""
    return minify_text("public/userlog.js", text)


def _min_tokenvault(text):
    """下载服务器用的 tokenvault.js 副本：与部署包同版本 minify。
    H5 部署包里不带 tokenvault.js（改走 https://wwd.yxmama.com/tokenvault.js），
    但下载服务器上的那份仍由这段逻辑产出（部署前先传同版本文件到下载服务器）。"""
    return minify_text("public/tokenvault.js", text)


def build_payload():
    """Build the deployment JSON (minified) and return (args, payload_bytes).
    viewer3d.js 不在部署文件清单里：index.html 里的相对引用在部署副本中改写成
    绝对地址 https://wwd.yxmama.com/viewer3d.js（下载服务器上的同版本文件），
    省约 14KB payload；index.html 源码里的相对路径不动，原生 cap sync 仍读本地文件。
    features209.js 同理：2.0.9 新功能模块（约 17KB minified）走同一模式外链，
    部署前先把同版本 minified 副本传到下载服务器，否则 H5 部署后新功能加载不到。"""
    html = minify_text("public/index.html", read_text(f"{APP_DIR}/public/index.html"))
    html = html.replace('src="viewer3d.js"', 'src="https://wwd.yxmama.com/viewer3d.js"')
    html = html.replace("src='viewer3d.js'", "src='https://wwd.yxmama.com/viewer3d.js'")
    if "viewer3d.js" in html.replace("https://wwd.yxmama.com/viewer3d.js", ""):
        raise SystemExit("viewer3d.js rewrite failed: relative src remains in deployed index.html")
    # features209.js 带版本号查询串（?v=215）：Cloudflare 边缘会缓存旧副本，
    # 换 URL 才能让所有用户立刻拿到新文件；下次改 features209.js 时把版本号一起改。
    html = html.replace('src="features209.js"', 'src="https://wwd.yxmama.com/features209.js?v=215"')
    html = html.replace("src='features209.js'", "src='https://wwd.yxmama.com/features209.js?v=215'")
    if "features209.js" in html.replace("https://wwd.yxmama.com/features209.js?v=215", ""):
        raise SystemExit("features209.js rewrite failed: relative src remains in deployed index.html")
    # 启动页 logo 同理：部署前先把 public/app-icon.png 传到下载服务器，部署副本改写成绝对地址
    html = html.replace('src="app-icon.png"', 'src="https://wwd.yxmama.com/app-icon.png"')
    html = html.replace("src='app-icon.png'", "src='https://wwd.yxmama.com/app-icon.png'")
    if "app-icon.png" in html.replace("https://wwd.yxmama.com/app-icon.png", ""):
        raise SystemExit("app-icon.png rewrite failed: relative src remains in deployed index.html")
    # userlog.js 同 features209.js 模式外链：部署前先把同版本 minified 副本传到
    # 下载服务器，否则 H5 部署后日志模块加载不到。版本号 ?v=1，改 userlog.js 时一起改。
    html = html.replace('src="userlog.js"', 'src="https://wwd.yxmama.com/userlog.js?v=1"')
    html = html.replace("src='userlog.js'", "src='https://wwd.yxmama.com/userlog.js?v=1'")
    if "userlog.js" in html.replace("https://wwd.yxmama.com/userlog.js?v=1", ""):
        raise SystemExit("userlog.js rewrite failed: relative src remains in deployed index.html")
    # tokenvault.js 同 userlog.js 模式外链：部署前先把同版本 minified 副本传到
    # 下载服务器，否则 H5 部署后保活模块加载不到。版本号 ?v=1，改 tokenvault.js 时一起改。
    html = html.replace('src="tokenvault.js"', 'src="https://wwd.yxmama.com/tokenvault.js?v=1"')
    html = html.replace("src='tokenvault.js'", "src='https://wwd.yxmama.com/tokenvault.js?v=1'")
    if "tokenvault.js" in html.replace("https://wwd.yxmama.com/tokenvault.js?v=1", ""):
        raise SystemExit("tokenvault.js rewrite failed: relative src remains in deployed index.html")
    # changan-direct.js 是原生专用的直连模块，H5 部署包里根本没有这个文件：
    # 留着标签每次打开 H5 都会 404（Vercel 回 "The page could not be found"，
    # 疑似部署版 SyntaxError: Unexpected identifier 'page' 的来源），还白白多一次请求。
    # 只在部署副本里去掉，仓库 index.html 里的标签不动，原生 cap sync 仍读本地文件。
    html = re.sub(r"<script\s+src=['\"]changan-direct\.js['\"]\s*>\s*</script>", "", html)
    if "changan-direct.js" in html:
        raise SystemExit("changan-direct.js strip failed: tag remains in deployed index.html")
    files = [
        {"file": "public/index.html", "data": html, "encoding": "utf-8"},
        {"file": "public/styles.css", "data": minify_text("public/styles.css", read_text(f"{APP_DIR}/public/styles.css")), "encoding": "utf-8"},
        {"file": "public/app.js", "data": minify_text("public/app.js", read_text(f"{APP_DIR}/public/app.js")), "encoding": "utf-8"},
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
    return args, payload_bytes


def main():
    check_only = "--check" in sys.argv
    args, payload_bytes = build_payload()
    if payload_bytes > MAX_ARG:
        print(f"payload too large: {payload_bytes} bytes > {MAX_ARG}, shrink the image or split the deploy", file=sys.stderr)
        sys.exit(1)
    if check_only:
        for f in args["requestBody"]["files"]:
            print(f"  {f['file']}: {len(f['data'].encode('utf-8'))} bytes")
        print(f"payload {payload_bytes} bytes (limit {MAX_ARG}, headroom {MAX_ARG - payload_bytes})")
        return None
    with open(ARGS_FILE, "w") as f:
        f.write(json.dumps(args, ensure_ascii=False))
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
