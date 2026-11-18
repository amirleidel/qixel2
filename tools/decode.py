"""Dev check: decodes rendered PGMs under simulated camera conditions.
Uses ZXing-C++ (zxingcpp) and OpenCV when available.
usage: python tools/decode.py file.pgm [...]"""
import sys

import cv2
import numpy as np

try:
    import zxingcpp
except ImportError:  # pragma: no cover
    zxingcpp = None


def variants(img, px=4):
    img = np.pad(img, 12, constant_values=255)  # 4-module quiet zone
    big = cv2.resize(img, None, fx=px, fy=px, interpolation=cv2.INTER_NEAREST)
    h = big.shape[0]
    src = np.float32([[0, 0], [h, 0], [h, h], [0, h]])
    dst = np.float32([[h * .06, h * .03], [h * .95, 0], [h, h], [0, h * .94]])
    warp = cv2.warpPerspective(big, cv2.getPerspectiveTransform(src, dst), (h, h), borderValue=255)
    return {
        "sharp": big,
        "blur": cv2.GaussianBlur(big, (0, 0), px * 0.6),
        "small": cv2.resize(img, None, fx=1.6, fy=1.6, interpolation=cv2.INTER_AREA),
        "tilt": cv2.GaussianBlur(warp, (0, 0), px * 0.4),
    }


def read(im):
    out = []
    if zxingcpp:
        r = zxingcpp.read_barcodes(im)
        out.append("Z" if r else "-")
    t, _, _ = cv2.QRCodeDetector().detectAndDecode(im)
    out.append("C" if t else "-")
    return "".join(out)


for p in sys.argv[1:]:
    img = cv2.imread(p, cv2.IMREAD_GRAYSCALE)
    res = {k: read(v) for k, v in variants(img).items()}
    print(p.replace("\\", "/").split("/")[-1].ljust(16), " ".join(f"{k}:{v}" for k, v in res.items()))
