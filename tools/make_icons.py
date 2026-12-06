# -*- coding: utf-8 -*-
"""Generate launcher mipmaps from the user-provided app icon."""
import io
import os
from PIL import Image

SRC = r"d:\Users\28925\Downloads\图片Pad文字添加.png"
RES = r"D:\BianChengStudio\TraeStudio\DouyinPadApp\app\res"

SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

im = Image.open(SRC).convert("RGBA")
print("source:", im.size, im.mode)

for folder, size in SIZES.items():
    out_dir = os.path.join(RES, folder)
    os.makedirs(out_dir, exist_ok=True)
    icon = im.resize((size, size), Image.LANCZOS)
    icon.save(os.path.join(out_dir, "ic_launcher.png"), "PNG")
    print("wrote", folder, size)
print("done")
