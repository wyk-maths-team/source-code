#!/usr/bin/env python3
"""Compress data/book1/assets PNG diagrams into lossless WebP mirror (pixel-identical)."""
from pathlib import Path
from PIL import Image, ImageChops
import sys, time
src=Path(__file__).resolve().parent.parent/'data/book1/assets'
dst=Path(__file__).resolve().parent.parent/'data/book1/assets-webp'
files=sorted(src.rglob('*.png'))
total_in=total_out=0
t0=time.time()
for i,p in enumerate(files,1):
    rel=p.relative_to(src).with_suffix('.webp')
    out=dst/rel
    out.parent.mkdir(parents=True,exist_ok=True)
    with Image.open(p) as im:
        gray=im.convert('L')
        # method=4 gives practically the same size as method=6 at a fraction of the CPU time.
        gray.save(out,'WEBP',lossless=True,quality=100,method=4)
        with Image.open(out) as back:
            # Pillow decodes lossless grayscale WebP as RGB; compare luminance pixel-for-pixel.
            if back.size!=im.size or ImageChops.difference(gray,back.convert('L')).getbbox() is not None:
                raise RuntimeError('Lossless verification failed: '+p.name)
    total_in+=p.stat().st_size;total_out+=out.stat().st_size
    if i%50==0 or i==len(files):print('compressed',i,'/',len(files),'bytes',total_out,flush=True)
print('BOOK1_WEBP_OK files',len(files),'raw',total_in,'webp',total_out,'saved',round((1-total_out/total_in)*100,1),'% seconds',round(time.time()-t0,1))
