# -*- coding: utf-8 -*-
"""Assemble the document-start injection bundle for DouyinPad.

Layout:
  pad_shim.js                       (GM runtime, fresh implementation)
  CoverUMD + @whitesev/utils/domutils/pops/qmsg   (fetched from CDN)
  wrapper: window.__DP_runUserScript = function(){ <userscript> <pad_menu.js> }

The wrapper defers the userscript + settings-menu module until <html> exists.
"""
import io
import os
import sys

ASSETS_SRC = r"D:\BianChengStudio\TraeStudio\DouyinPadApp\app\assets_src"
ASSETS_OUT = r"D:\BianChengStudio\TraeStudio\DouyinPadApp\app\assets"
TOOLS_DIR = r"D:\BianChengStudio\TraeStudio\DouyinPadApp\tools"
USERSCRIPT = os.environ.get(
    "DYPAD_USERSCRIPT", r"d:\Users\28925\Downloads\抖音优化-2026.11.27.txt")

# 缓存目录：首次下载后离线复用，避免每次构建都走网络
CACHE_DIR = os.path.join(TOOLS_DIR, "libs")

LIBS = [
    "https://fastly.jsdelivr.net/gh/WhiteSevs/TamperMonkeyScript@86be74b83fca4fa47521cded28377b35e1d7d2ac/lib/CoverUMD/index.js",
    "https://fastly.jsdelivr.net/npm/@whitesev/utils@2.15.4/dist/index.umd.js",
    "https://fastly.jsdelivr.net/npm/@whitesev/domutils@2.0.12/dist/index.umd.js",
    "https://fastly.jsdelivr.net/npm/@whitesev/pops@4.2.11/dist/index.umd.js",
    "https://fastly.jsdelivr.net/npm/qmsg@1.7.4/dist/index.umd.js",
]

MIRRORS = {
    "https://fastly.jsdelivr.net/gh/WhiteSevs/TamperMonkeyScript@86be74b83fca4fa47521cded28377b35e1d7d2ac/lib/CoverUMD/index.js": [
        "https://cdn.jsdelivr.net/gh/WhiteSevs/TamperMonkeyScript@86be74b83fca4fa47521cded28377b35e1d7d2ac/lib/CoverUMD/index.js",
    ],
    "https://fastly.jsdelivr.net/npm/@whitesev/utils@2.15.4/dist/index.umd.js": [
        "https://cdn.jsdelivr.net/npm/@whitesev/utils@2.15.4/dist/index.umd.js",
        "https://registry.npmmirror.com/@whitesev/utils/2.15.4/files/dist/index.umd.js",
    ],
    "https://fastly.jsdelivr.net/npm/@whitesev/domutils@2.0.12/dist/index.umd.js": [
        "https://cdn.jsdelivr.net/npm/@whitesev/domutils@2.0.12/dist/index.umd.js",
        "https://registry.npmmirror.com/@whitesev/domutils/2.0.12/files/dist/index.umd.js",
    ],
    "https://fastly.jsdelivr.net/npm/@whitesev/pops@4.2.11/dist/index.umd.js": [
        "https://cdn.jsdelivr.net/npm/@whitesev/pops@4.2.11/dist/index.umd.js",
        "https://registry.npmmirror.com/@whitesev/pops/4.2.11/files/dist/index.umd.js",
    ],
    "https://fastly.jsdelivr.net/npm/qmsg@1.7.4/dist/index.umd.js": [
        "https://cdn.jsdelivr.net/npm/qmsg@1.7.4/dist/index.umd.js",
        "https://registry.npmmirror.com/qmsg/1.7.4/files/dist/index.umd.js",
    ],
}


def fetch(url, attempts=3):
    import urllib.request
    last_err = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return resp.read().decode("utf-8")
        except Exception as e:
            last_err = e
            print("  retry %d failed: %s" % (i + 1, e))
    raise last_err


def main():
    shim = io.open(ASSETS_SRC + "\\pad_shim.js", encoding="utf-8").read()
    menu = io.open(ASSETS_SRC + "\\pad_menu.js", encoding="utf-8").read()
    user = io.open(USERSCRIPT, encoding="utf-8-sig").read().replace("\r\n", "\n")

    parts = [shim]
    for idx, url in enumerate(LIBS):
        cache_path = os.path.join(CACHE_DIR, "lib%d.js" % idx)
        if os.path.exists(cache_path) and os.path.getsize(cache_path) > 200:
            code = io.open(cache_path, encoding="utf-8").read()
            print("cache hit", url)
        else:
            print("fetch", url)
            code = None
            for candidate in [url] + MIRRORS.get(url, []):
                try:
                    code = fetch(candidate)
                    print("  OK", candidate, len(code), "bytes")
                    break
                except Exception as e:
                    print("  FAIL", candidate, e)
            if code is None:
                print("FATAL: cannot download", url)
                sys.exit(1)
            os.makedirs(CACHE_DIR, exist_ok=True)
            io.open(cache_path, "w", encoding="utf-8", newline="\n").write(code)
        parts.append("\n;\n" + code + "\n")

    if "(function (" not in user[:2000] and "(function(" not in user[:2000]:
        print("WARN: userscript head looks unexpected")

    wrapper_user_open = "\n;\nwindow.__DP_runUserScript = function () {\n  try {\n"
    wrapper_user_close = "\n  } catch (__dpErr) {\n    window.__DP_USERSCRIPT_ERROR__ = String((__dpErr && __dpErr.stack) || __dpErr);\n    try { window.DouyinPadBridge && window.DouyinPadBridge.gmReady(JSON.stringify({ state: 'error', detail: String(__dpErr).slice(0, 200) })); } catch (_e) {}\n  }\n};"
    wrapper_menu_open = "\n;\nwindow.__DP_runPadMenu = function () {\n"
    wrapper_menu_close = "\n};\n"
    starter = ("\n;\n/* 启动调用必须在所有定义之后：document-start 时 documentElement 可能"
               "已存在，若启动器在前会静默跳过用户脚本 */\n"
               "if (typeof window.__DP_start === 'function') window.__DP_start();\n")
    parts.append(wrapper_user_open)
    parts.append(user)
    parts.append(wrapper_user_close)
    parts.append(wrapper_menu_open)
    parts.append(menu)
    parts.append(wrapper_menu_close)
    parts.append(starter)

    bundle = "\n".join(parts)
    os.makedirs(ASSETS_OUT, exist_ok=True)
    io.open(ASSETS_OUT + "\\pad_bundle.js", "w", encoding="utf-8", newline="\n").write(bundle)
    print("bundle written:", len(bundle), "bytes")

    # quick syntax sanity via node if available
    try:
        import subprocess
        r = subprocess.run(["node", "--check", ASSETS_OUT + "\\pad_bundle.js"],
                           capture_output=True, text=True)
        if r.returncode == 0:
            print("node --check: syntax OK")
        else:
            print("node --check FAILED:", r.stderr[:800])
            sys.exit(2)
    except FileNotFoundError:
        print("node not available, skip syntax check")


if __name__ == "__main__":
    main()
