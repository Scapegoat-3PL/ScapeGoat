#!/usr/bin/env python3
"""Generate install icons from the repository's original RGBA PNG, using stdlib only."""
from pathlib import Path
import struct, zlib, sys
def read_png(p):
    data=Path(p).read_bytes()
    assert data[:8]==b'\x89PNG\r\n\x1a\n'
    pos=8; chunks=[]
    while pos<len(data):
        n=struct.unpack('>I',data[pos:pos+4])[0]; kind=data[pos+4:pos+8]; b=data[pos+8:pos+8+n]; pos+=12+n
        if kind==b'IHDR':
            w,h,depth,color,comp,filt,interlace=struct.unpack('>IIBBBBB',b)
            assert (depth,color,comp,filt,interlace)==(8,6,0,0,0)
        if kind==b'IDAT': chunks.append(b)
    raw=zlib.decompress(b''.join(chunks)); rows=[]; prev=bytearray(w*4); offset=0
    def paeth(a,b,c):
        p=a+b-c; pa=abs(p-a); pb=abs(p-b); pc=abs(p-c)
        return a if pa<=pb and pa<=pc else b if pb<=pc else c
    for y in range(h):
        f=raw[offset]; row=bytearray(raw[offset+1:offset+1+w*4]); offset+=1+w*4
        for i in range(w*4):
            a=row[i-4] if i>=4 else 0; b=prev[i]; c=prev[i-4] if i>=4 else 0
            if f==1: row[i]=(row[i]+a)&255
            elif f==2: row[i]=(row[i]+b)&255
            elif f==3: row[i]=(row[i]+((a+b)//2))&255
            elif f==4: row[i]=(row[i]+paeth(a,b,c))&255
            else: assert f==0
        rows.append(row); prev=row
    return w,h,rows
def chunk(t,b): return struct.pack('>I',len(b))+t+b+struct.pack('>I',zlib.crc32(t+b)&0xffffffff)
w,h,rows=read_png(sys.argv[1]); out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True)
bg=(235,229,217)
for n in (192,512):
    iw=int(n*.8); ih=round(iw*h/w); x0=(n-iw)//2;y0=(n-ih)//2
    data=bytearray()
    for y in range(n):
        data.append(0)
        for x in range(n):
            if x0<=x<x0+iw and y0<=y<y0+ih:
                sx=min(w-1,(x-x0)*w//iw); sy=min(h-1,(y-y0)*h//ih); p=rows[sy][4*sx:4*sx+4]; a=p[3]/255
                data.extend(round(p[k]*a+bg[k]*(1-a)) for k in range(3))
            else: data.extend(bg)
    (out/('icon-%s.png'%n)).write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',n,n,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(data,9))+chunk(b'IEND',b''))
