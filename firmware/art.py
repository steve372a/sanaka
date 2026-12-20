"""Rasterize localized labels and vector icons for the boot ROM, without a runtime font engine."""
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
import hashlib
import re
import struct

FONT_SHA = 'b6dfc945aae0daf9b15019f59c2f7b18d17da3b92f00c3ec32fb5f0333696d9c'
MENU_SIZES = [32, 32, 20, 20, 20, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 16, 15, 17, 20, 16, 15, 15, 18, 15, 15, 14, 14, 13, 13, 17, 15]
EXTRA_SIZES = [31, 20, 20, 15, 14, 14, 14, 14, 14, 14, 17, 17, 17, 22, 22, 22, 22, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 15, 17, 15, 15, 18, 11, 14, 11]


def translations(lang):
    rows = {}
    for line in Path(__file__).with_name('启动界面翻译.txt').read_text(encoding='utf-8-sig').splitlines():
        if not line or line.startswith('#'):
            continue
        key, original, target = line.replace('\\n', '\n').split('\t')
        if key in rows or not original or not target or '\0' in line:
            raise ValueError(f'Invalid translation entry {key}')
        if re.findall(r'%[0-9]*(?:ll)?(?:pP|.)', original) != re.findall(r'%[0-9]*(?:ll)?(?:pP|.)', target) or original.count('%') != target.count('%'):
            raise ValueError(f'Format placeholders changed in {key}')
        rows[key] = (original, target if lang == 'chn' else original)
    return rows


def console_atlas(fontpath, rows):
    strings = bytearray()
    chars = set(range(32, 127))
    for key, (original, target) in rows.items():
        if key.startswith(('menu.', 'splash.')):
            continue
        strings.extend((original + '\0' + target + '\0').encode())
        chars.update(ord(c) for c in target if ord(c) >= 128)
    strings.extend(bytes(4 - len(strings) % 4))
    table = 12 + len(strings)
    buf = bytearray(struct.pack('<III', 12, table, len(chars))) + strings + bytes(8 * len(chars))
    font = ImageFont.truetype(str(fontpath), 16)
    for index, code in enumerate(sorted(chars)):
        width = 9 if code < 128 else 16
        glyph = Image.new('L', (width, 20))
        # Narrow wide Latin letters horizontally without changing their baseline.
        full = max(width, round(font.getlength(chr(code)))) if code < 128 else width
        if full > width:
            glyph = Image.new('L', (full, 20))
        ImageDraw.Draw(glyph).text((full // 2, 16), chr(code), anchor='ms', font=font, fill=255, stroke_width=0)
        if full > width:
            glyph = glyph.resize((width,20), Image.Resampling.LANCZOS)
        struct.pack_into('<II', buf, table + 8 * index, code, len(buf))
        buf.extend(glyph.tobytes())
    return buf


def icon(index):
    image = Image.new('L', (256, 256))
    d = ImageDraw.Draw(image)
    def box(x,y,w,h,r): d.rounded_rectangle((x*4,y*4,(x+w)*4,(y+h)*4),r*4,outline=255,width=12)
    def line(*points): d.line([(x*4,y*4) for x,y in points],255,12,joint='curve')
    def oval(x,y,rx,ry): d.ellipse(((x-rx)*4,(y-ry)*4,(x+rx)*4,(y+ry)*4),outline=255,width=12)
    if index==0:
        line((10,42),(10,19),(4,26));line((18,18),(57,18));line((18,32),(49,32));line((18,46),(40,46))
    elif index==1:
        box(9,9,46,46,5);box(21,9,22,16,2);box(17,33,30,22,3);line((37,13),(37,21))
    elif index==2:
        box(5,32,54,20,6);line((6,36),(14,15),(18,12),(46,12),(50,15),(58,36));line((13,42),(19,42));line((24,42),(29,42))
    elif index==3:
        oval(32,32,26,26);oval(32,32,7,7);d.arc((48,48,208,208),182,265,255,12);d.arc((48,48,208,208),2,85,255,12)
    elif index==4:
        oval(32,32,26,26);oval(32,32,12,26);line((6,32),(58,32));line((11,18),(53,18));line((11,46),(53,46))
    elif index==5:
        box(16,19,32,39,7);box(22,5,20,15,1);line((28,9),(28,14));line((36,9),(36,14));oval(32,46,4,4)
    elif index==6:
        oval(32,32,26,26);line((32,15),(32,33),(43,40))
    elif index==7:
        d.arc((20,32,236,248),145,395,255,13);line((9,50),(55,50));line((29,40),(45,21));oval(29,40,5,5)
    elif index==8: line((13,24),(32,43),(51,24))
    elif index==9: line((40,10),(18,32),(40,54))
    elif index==10: line((24,10),(46,32),(24,54))
    elif index==11: line((8,32),(25,49),(55,15))
    elif index==12:
        d.polygon([(12,8),(12,205),(65,154),(104,241),(146,221),(109,143),(187,143)],fill=255)
    elif index==13: line((13,41),(32,22),(51,41))
    elif index==14:
        box(12,12,40,40,6);box(22,22,20,20,3)
        for n in (21,32,43):
            for a,b in ((5,12),(52,59)):line((a,n),(b,n));line((n,a),(n,b))
    elif index==15:
        box(5,9,54,37,6);line((32,46),(32,55));line((17,55),(47,55));line((15,36),(24,25),(32,32),(47,18))
    elif index==16:
        line((32,4),(56,17),(56,46),(32,60),(8,46),(8,17),(32,4));line((8,17),(32,31),(56,17));line((32,31),(32,60))
    elif index==17:
        oval(32,32,26,26);line((32,28),(32,46));d.ellipse((120,66,136,82),fill=255)
    elif index==18:  # Display
        box(5,9,54,37,6);line((32,46),(32,55));line((19,55),(45,55))
    elif index==19:  # Memory module
        box(3,15,58,30,4)
        for x in (11,27,43):box(x,22,10,15,1)
        for x in (9,16,23,38,45,52):line((x,46),(x,51))
    elif index==20:  # Speedometer
        d.arc((20,28,236,244),145,395,255,13);line((10,50),(54,50));line((31,38),(46,22));oval(30,39,4,4)
        for x,y in ((13,27),(21,18),(32,14)):line((x,y),(x+1,y+4))
    elif index==21:  # Firmware
        box(5,10,54,44,6);line((5,22),(59,22));line((12,16),(16,16));line((20,16),(24,16))
        line((16,30),(24,37),(16,44));line((30,44),(45,44))
    return image.resize((64,64),Image.Resampling.LANCZOS)


def info_glyphs(fontpath):
    # 16 px Source Han Sans like the labels, with two 4-bit alpha samples per byte.
    font = ImageFont.truetype(str(fontpath), 16)
    data = bytearray()
    for start,stop in ((0x4e00,0xa000),(0x3000,0x3040),(0xff00,0xff60)):
        for code in range(start,stop):
            glyph = Image.new('L', (16, 18))
            ImageDraw.Draw(glyph).text((8, 15), chr(code), font=font, anchor='ms', fill=255)
            px = glyph.tobytes()
            data.extend(((a+8)//17)*16 + (b+8)//17 for a,b in zip(px[::2],px[1::2]))
    return bytes(data)


def artwork(fontpath, lang):
    if hashlib.sha256(Path(fontpath).read_bytes()).hexdigest()!=FONT_SHA:
        raise ValueError('Use Adobe SourceHanSansSC-Light.otf v2.005')
    images=[]
    rows = translations(lang)
    def label(text,size):
        font=ImageFont.truetype(str(fontpath),size)
        if font.getlength(text) > 556:
            raise ValueError(f'Menu label too wide: {text}')
        canvas=Image.new('L',(560,64))
        ImageDraw.Draw(canvas).text((2,0), text, font=font,fill=255)
        images.append(canvas.crop(canvas.getbbox()))
    for i, size in enumerate(MENU_SIZES): label(rows[f'menu.{i}'][1], size)
    for c in '0123456789/': label(c,14)
    images.extend(icon(i) for i in range(13))
    logo=Image.open(Path(__file__).with_name('chn.png')).convert('RGB').crop((242,104,398,260))
    images.append(logo.resize((34,34),Image.Resampling.LANCZOS))
    assert len(images)==60
    images.extend(icon(i) for i in range(13,17))
    for i, size in enumerate(EXTRA_SIZES,64): label(rows[f'menu.{i}'][1], size)
    assert len(images)==100
    for size in (11,23,42):
        for digit in '0123456789':label(digit,size)
    assert len(images)==130
    images.append(Image.new('L',(1,1)))  # Slot 130 remains the console catalog pointer.
    for i,size in enumerate([31,21,21,16,16,16,16,16,16,16,16,11,11],131):label(rows[f'menu.{i}'][1],size)
    images.append(logo.resize((92,92),Image.Resampling.LANCZOS))
    assert len(images)==145
    for i,size in enumerate([20,29]+[16]*13+[20],145):label(rows[f'menu.{i}'][1],size)
    images.append(icon(17).resize((34,34),Image.Resampling.LANCZOS))
    for i in (18,2,14,19,16,20,21):
        images.append(icon(i).resize((23,23),Image.Resampling.LANCZOS))
    assert len(images)==169
    font=ImageFont.truetype(str(fontpath),16)
    for code in range(32,127):
        w=max(4,round(font.getlength(chr(code))))
        glyph=Image.new('L',(w+2,20))
        ImageDraw.Draw(glyph).text((1,16),chr(code),anchor='ls',font=font,fill=255)
        images.append(glyph)
    label(rows['menu.89'][1],16)
    buf=bytearray(len(images)*8)
    for i,im in enumerate(images):
        struct.pack_into('<IHH',buf,i*8,len(buf),*im.size)
        buf.extend(im.tobytes() if im.mode=='L' else im.tobytes('raw','BGRX'))
        buf.extend(bytes(-len(buf)%4))
    struct.pack_into('<I',buf,130*8,len(buf))
    buf.extend(console_atlas(fontpath, rows))
    return buf
