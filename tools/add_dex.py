# -*- coding: utf-8 -*-
"""Insert classes.dex into the base APK (fresh minimal implementation)."""
import sys
import zipfile

src, dex_path, dst = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(src, "r") as zin:
    names = zin.namelist()
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for name in names:
            if name == "classes.dex":
                continue
            zout.writestr(zin.getinfo(name), zin.read(name))
        with open(dex_path, "rb") as f:
            data = f.read()
        # resources.arsc must stay uncompressed+aligned on API30+; we already
        # zipalign afterwards, and aapt2 keeps arsc stored. classes.dex goes last.
        info = zipfile.ZipInfo("classes.dex")
        info.compress_type = zipfile.ZIP_DEFLATED
        zout.writestr(info, data)
print("dex packed:", dst)
