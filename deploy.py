#!/usr/bin/env python3
"""已废弃（2026-12-12）：长安远程彻底不用 Vercel，代理已迁入管理后台
wwa.yxmama.com/admin/api/changan，H5 待迁自己服务器。本脚本保留备查，勿再运行。

Deploy ~/workspace/changan-app to Vercel (production) via the connector.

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

Incremental update (2.1.9, public/update-loader.js): index.html no longer
has static <script src> tags for the six often-changed JS files; a single
boot loader fetches https://wwd.yxmama.com/app-update/manifest.json and
loads server copies only for files whose manifest version is newer than the
bundled one, otherwise local files (3s timeout / offline / fetch failure all
fall back to local). Each script load itself has a 5s timeout with local
fallback (2026-12-11: without it a stalled <script> hung cold start forever
on domestic networks). build_app_update() generates the minified server copies
(full viewer3d.js WITH MODEL_FILES, for native) plus manifest.json from the
BUNDLED map in update-loader.js, and uploads them to the download server
(/opt/changan-download/files/app-update/) before the Vercel deploy; the H5
variant of the loader (fallback URLs = the download-server root copies,
changan-direct.js dropped) is uploaded as /opt/changan-download/files/
update-loader.js and referenced by the deployed index.html as
https://wwd.yxmama.com/update-loader.js?v=1. The manifest's file URLs point
at Gitee release attachments (xinglyunx/ChangAn-YunKong-XL, fixed `update`
release, replaced in place; manifest.json lives there too), NOT
at the download server: wwd sits behind Cloudflare free with no China nodes,
and domestic script loads from it stall; jsDelivr is equally unreachable on
some domestic networks (seen 2026-12-11). Server copies are still uploaded
as backup. If a release attachment is not uploaded yet, Gitee 404s and the
loader falls back to local files, so it degrades safely. A later JS-only
hotfix needs no repackaging: replace the changed file + manifest.json on the Gitee `update` release
and bump its version in manifest.json (URLs stay Gitee). The loader is
cache-first: startup never waits for the network, updates apply next launch.
index.html/styles.css are in the hot-update list too (loader itself is not).
"""
import base64
import hashlib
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
# 增量更新：服务端清单与版本化文件（仍传到下载服务器做备份）
UPDATE_DIR = "/tmp/changan-app-update"
UPDATE_BASE_URL = "https://wwd.yxmama.com/app-update"
# 清单里的文件地址走码云发版附件（国内直连），不用 jsDelivr，也不用下载站
# 地址：wwd 在 Cloudflare 免费版后面、无中国节点，国内拉脚本会卡住冷启动；
# jsDelivr 在部分国内网络下同样不通（2026-12-11 实测）。附件由发版时传到
# 码云仓库 xinglyunx/ChangAn-YunKong-XL 的 Release（vX.Y.Z）上；附件还没
# 传上去时码云返回 404，加载器回退本地文件，不会卡住。
MANIFEST_CDN_BASE = "https://gitee.com/xinglyunx/ChangAn-YunKong-XL"
UPDATE_LOADER_URL = "https://wwd.yxmama.com/update-loader.js?v=1"
UPDATE_FILES = ["viewer3d.js", "tokenvault.js", "app.js", "features209.js", "changan-direct.js", "userlog.js", "fuel-maintenance.js", "index.html", "styles.css"]
# BUNDLED key -> 文件名（update-loader.js 里 k 字段的映射）
UPDATE_KEY_FILE = {"viewer3d": "viewer3d.js", "tokenvault": "tokenvault.js", "app": "app.js", "features209": "features209.js", "direct": "changan-direct.js", "userlog": "userlog.js", "fuel": "fuel-maintenance.js", "html": "index.html", "css": "styles.css"}
SSH_KEY = "/home/hatch/.ssh/id_changan_server"
SSH_OPTS = "-o UserKnownHostsFile=/home/hatch/.ssh/known_hosts"
SERVER = "root@203.160.55.207"
SERVER_FILES_DIR = "/opt/changan-download/files"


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
    text, spans = _protect_quoted(text)
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s*([{}:;,>])\s*", r"\1", text)
    text = text.replace(";}", "}")
    # 0px/0em 等零长度去单位（% 不动，hsl/渐变里 0% 不能省）；#aabbcc -> #abc
    text = re.sub(r"(?<![\d.])0(?:px|em|rem|vw|vh|vmin|vmax|pt|pc|cm|mm|in|ch|ex)\b", "0", text)
    text = re.sub(r"#([0-9a-fA-F])\1([0-9a-fA-F])\2([0-9a-fA-F])\3\b", r"#\1\2\3", text)
    # 0.5 -> .5（前面是数字或点时不动，避免 10.5 变 1.5）
    text = re.sub(r"(?<![\d.])0\.(\d)", r".\1", text)
    text = _restore_quoted(text, spans)
    return text.strip()


def _min_html(text):
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    # 属性值无空格/特殊字符时去掉引号（src/href 保留引号：部署改写逻辑按带引号匹配）
    text = re.sub(r'\b(class|id|type|name|value|placeholder|maxlength|inputmode|autocomplete|autocapitalize|spellcheck|lang|charset|content|rel|for|role|aria-label|data-[\w-]+)="([A-Za-z0-9_\-.:#]+)"', r"\1=\2", text)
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
    # 先保护引号内文本再删块注释：字符串里的 /*（如 Accept: */*）不能当注释删
    text, _spans = _protect_quoted(text)
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = _restore_quoted(text, _spans)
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
            line = re.sub(r"\s*\?\s*", "?", line)
            line = re.sub(r";\}", "}", line)
            line = re.sub(r"\}\s+(else|catch|finally)\b", r"}\1", line)
            line = re.sub(r"\b(return|typeof|case)\s+(?=\x00)", r"\1", line)
            line = re.sub(r"\bfunction\s+\(", "function(", line)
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


def _read_bundled():
    """从 public/update-loader.js 的 BUNDLED 表读包内版本号 {key: int}。"""
    src = read_text(f"{APP_DIR}/public/update-loader.js")
    m = re.search(r"var BUNDLED = \{([^}]*)\}", src)
    if not m:
        raise SystemExit("BUNDLED map not found in public/update-loader.js")
    out = {}
    for k, v in re.findall(r"(\w+):\s*(\d+)", m.group(1)):
        out[k] = int(v)
    for k in UPDATE_KEY_FILE:
        if k not in out:
            raise SystemExit(f"BUNDLED missing key {k} in public/update-loader.js")
    return out


def _app_version():
    pkg = json.loads(read_text(f"{APP_DIR}/package.json"))
    return pkg["version"]


def _h5_loader_variant():
    """H5 用的 update-loader.js 变体：FILES 表改写成 H5 实际 fallback 地址
    （下载站根目录旧版外链 + Vercel 上的 app.js），去掉原生专用的
    changan-direct.js；BUNDLED 版本号与原生版一致。"""
    src = read_text(f"{APP_DIR}/public/update-loader.js")
    h5_files = ("var FILES = [{ k: 'viewer3d', f: 'viewer3d.js', src: 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/viewer3d.js', t: 'js' }, "
                "{ k: 'tokenvault', f: 'tokenvault.js', src: 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/tokenvault.js', t: 'js' }, "
                "{ k: 'app', f: 'app.js', src: 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/app.js', t: 'js' }, "
                "{ k: 'features209', f: 'features209.js', src: 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/features209.js', t: 'js' }, "
                "{ k: 'userlog', f: 'userlog.js', src: 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/userlog.js', t: 'js' }];")
    new, n = re.subn(r"var FILES = \[.*?\];", h5_files, src, count=1)
    if n != 1:
        raise SystemExit("H5 loader variant: FILES line not found in public/update-loader.js")
    return minify_text("public/update-loader.js", new)


def build_app_update():
    """生成增量更新服务端文件到 UPDATE_DIR：六个 JS 的 minified 副本
    （viewer3d.js 用完整版，带 MODEL_FILES，供原生增量加载）+ manifest.json。
    返回 (staging_dir, manifest_dict)。只生成不上传，上传见 upload_app_update。"""
    bundled = _read_bundled()
    version = _app_version()
    os.makedirs(UPDATE_DIR, exist_ok=True)
    manifest = {"version": version, "files": {}}
    for fname in UPDATE_FILES:
        src = read_text(f"{APP_DIR}/public/{fname}")
        out = minify_text(f"public/{fname}", src)
        with open(os.path.join(UPDATE_DIR, fname), "w", encoding="utf-8") as f:
            f.write(out)
        key = [k for k, v in UPDATE_KEY_FILE.items() if v == fname][0]
        v = bundled[key]
        manifest["files"][fname] = {"v": v, "url": f"{MANIFEST_CDN_BASE}/releases/download/update/{fname}"}
    with open(os.path.join(UPDATE_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
    return UPDATE_DIR, manifest


def upload_app_update():
    """生成增量更新文件并传到下载服务器（app-update/ + H5 版 loader），
    改属主权限并验证 manifest.json 可访问且带跨域头。失败直接退出，
    因为 H5 部署依赖这些文件。"""
    staging, manifest = build_app_update()
    h5_loader = _h5_loader_variant()
    with open(os.path.join(staging, "update-loader-h5.js"), "w", encoding="utf-8") as f:
        f.write(h5_loader)
    print(f"app-update staging: {staging} (version {manifest['version']})")
    for fname in UPDATE_FILES + ["manifest.json"]:
        print(f"  {fname}: {os.path.getsize(os.path.join(staging, fname))} bytes")
    rsync = ["rsync", "-av", "--no-owner", "--no-group", "-e", f"ssh -i {SSH_KEY} {SSH_OPTS}",
             staging + "/", f"{SERVER}:{SERVER_FILES_DIR}/app-update/"]
    r = subprocess.run(rsync, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        print(r.stdout[-1500:], file=sys.stderr)
        print(r.stderr[-1500:], file=sys.stderr)
        raise SystemExit("rsync app-update failed")
    remote = (
        f"cp {SERVER_FILES_DIR}/app-update/update-loader-h5.js {SERVER_FILES_DIR}/update-loader.js && "
        f"rm {SERVER_FILES_DIR}/app-update/update-loader-h5.js && "
        f"chown -R www-data:www-data {SERVER_FILES_DIR}/app-update {SERVER_FILES_DIR}/update-loader.js && "
        f"chmod 644 {SERVER_FILES_DIR}/app-update/* {SERVER_FILES_DIR}/update-loader.js"
    )
    r = subprocess.run(["ssh", "-i", SSH_KEY, SSH_OPTS, SERVER, remote],
                       capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        print(r.stdout[-1500:], file=sys.stderr)
        print(r.stderr[-1500:], file=sys.stderr)
        raise SystemExit("remote app-update finalize failed")
    r = subprocess.run(["curl", "-s", "-I", f"{UPDATE_BASE_URL}/manifest.json"],
                       capture_output=True, text=True, timeout=30)
    head = r.stdout or ""
    if "200" not in head.split("\n")[0]:
        print(head[:1000], file=sys.stderr)
        raise SystemExit("manifest.json not reachable on server")
    if "access-control-allow-origin" not in head.lower():
        print(head[:1000], file=sys.stderr)
        raise SystemExit("manifest.json missing CORS header (check Caddy /app-update/* handle)")
    print("app-update uploaded + manifest verified (200 + CORS)")


def build_payload():
    """Build the deployment JSON (minified) and return (args, payload_bytes).
    index.html 里的六个常改 JS 不再有静态 <script src> 标签，改由
    update-loader.js 启动时按清单决定走本地还是服务端；部署副本里 loader
    标签改写成下载站地址 https://wwd.yxmama.com/update-loader.js?v=1，
    loader 文件本身由 upload_app_update() 提前传到下载服务器（H5 变体）。"""
    html = minify_text("public/index.html", read_text(f"{APP_DIR}/public/index.html"))
    # 增量更新加载器标签改写成下载站地址（H5 变体文件由 upload_app_update()
    # 提前传到下载服务器）；六个常改 JS 的加载改由 loader 按清单决定。
    html = html.replace('src="update-loader.js"', f'src="{UPDATE_LOADER_URL}"')
    html = html.replace("src='update-loader.js'", f"src='{UPDATE_LOADER_URL}'")
    if "update-loader.js" in html.replace(UPDATE_LOADER_URL, ""):
        raise SystemExit("update-loader.js rewrite failed: relative src remains in deployed index.html")
    # 启动页 logo：部署前先把 public/app-icon.png 传到下载服务器，部署副本改写成绝对地址
    html = html.replace('src="app-icon.png"', 'src="https://wwd.yxmama.com/app-icon.png"')
    html = html.replace("src='app-icon.png'", "src='https://wwd.yxmama.com/app-icon.png'")
    if "app-icon.png" in html.replace("https://wwd.yxmama.com/app-icon.png", ""):
        raise SystemExit("app-icon.png rewrite failed: relative src remains in deployed index.html")
    files = [
        {"file": "public/index.html", "data": html, "encoding": "utf-8"},
        {"file": "public/styles.css", "data": minify_text("public/styles.css", read_text(f"{APP_DIR}/public/styles.css")), "encoding": "utf-8"},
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
        staging, manifest = build_app_update()
        print(f"app-update staging: {staging}")
        for fname in UPDATE_FILES + ["manifest.json"]:
            print(f"  {fname}: {os.path.getsize(os.path.join(staging, fname))} bytes")
        print(f"  manifest: {json.dumps(manifest, ensure_ascii=False)}")
        print(f"  h5 loader: {len(_h5_loader_variant().encode('utf-8'))} bytes")
        return None
    # 先传增量更新文件到下载服务器（H5 部署依赖这些文件），再部署 H5。
    upload_app_update()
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
