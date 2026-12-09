#!/usr/bin/env python3
"""Regenerate branded native launcher icons and splash images from the goat logo."""
from pathlib import Path
import sys, runpy, tempfile, struct, zlib
root=Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory() as tmp:
    saved=sys.argv[:]
    try:
        sys.argv=[str(root/'dashboard/generate_icons.py'),str(root/'logo.png'),tmp]
        g=runpy.run_path(str(root/'dashboard/generate_icons.py'))
    finally:
        sys.argv=saved
w,h,rows=g['w'],g['h'],g['rows']
chunk=g['chunk']; bg=(235,229,217)
def render(path,W,H,fraction,transparent=False):
    span=min(W,H)*fraction
    iw=max(1,round(min(span,span*w/h))); ih=max(1,round(iw*h/w))
    x0=(W-iw)//2; y0=(H-ih)//2; data=bytearray()
    for y in range(H):
        data.append(0)
        for x in range(W):
            if x0<=x<x0+iw and y0<=y<y0+ih:
                sx=min(w-1,(x-x0)*w//iw); sy=min(h-1,(y-y0)*h//ih)
                r,gc,b,a=rows[sy][4*sx:4*sx+4]
                if transparent:data.extend((r,gc,b,a))
                else:data.extend(round(v*a/255+bg[i]*(1-a/255)) for i,v in enumerate((r,gc,b)))
            else:data.extend((0,0,0,0) if transparent else bg)
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',W,H,8,6 if transparent else 2,0,0,0))+chunk(b'IDAT',zlib.compress(data,9))+chunk(b'IEND',b''))
res=root/'mobile/android/app/src/main/res'
if res.exists():
    for density,n in [('mdpi',48),('hdpi',72),('xhdpi',96),('xxhdpi',144),('xxxhdpi',192)]:
        d=res/('mipmap-'+density)
        for name in ('ic_launcher.png','ic_launcher_round.png'):render(d/name,n,n,.80)
        a=round(n*2.25);render(d/'ic_launcher_foreground.png',a,a,.56,True)
    (res/'values/ic_launcher_background.xml').write_text('<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">#EBE5D9</color></resources>\n')
    for p in res.glob('drawable*/splash.png'):
        W,H=struct.unpack('>II',p.read_bytes()[16:24]);render(p,W,H,.40)
ios=root/'mobile/ios/App/App/Assets.xcassets'
if ios.exists():
    for p in (ios/'AppIcon.appiconset').glob('*.png'):render(p,1024,1024,.80)
    for p in (ios/'Splash.imageset').glob('*.png'):
        W,H=struct.unpack('>II',p.read_bytes()[16:24]);render(p,W,H,.40)
print('Scapegoat native app icons and splash assets regenerated.')
