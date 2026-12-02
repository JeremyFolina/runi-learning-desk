#!/usr/bin/python3 -I
# Text of a PDF, by the position of every glyph on the page. Puts Hebrew in reading order.
# Used for files whose Hebrew comes out scrambled in macOS's own reader, and as the only reader on Windows.
# Reads files that are encrypted without a password (RC4, as the Reichman syllabi are). No dependencies.
#   pdftext.py <file.pdf>
import re, sys, zlib, unicodedata, hashlib, struct

for _s in (sys.stdout, sys.stderr):   # Hebrew output on Windows, whose console default is not UTF-8 (-I ignores PYTHONIOENCODING)
    if hasattr(_s, "reconfigure"):
        _s.reconfigure(encoding="utf-8")

WS = b" \t\r\n\f\x00"
DEL = b"()<>[]{}/%"

class Ref(tuple):
    pass

class Name(str):
    pass

class Op(str):
    pass

class Lex:
    def __init__(self, b, i=0):
        self.b, self.i = b, i

    def ws(self):
        b, n = self.b, len(self.b)
        while self.i < n:
            c = b[self.i:self.i + 1]
            if c in (b" ", b"\t", b"\r", b"\n", b"\f", b"\x00"):
                self.i += 1
            elif c == b"%":
                while self.i < n and b[self.i:self.i + 1] not in (b"\r", b"\n"):
                    self.i += 1
            else:
                return

    def obj(self, refs=True):
        self.ws()
        b, i = self.b, self.i
        if i >= len(b):
            return None
        c = b[i:i + 1]
        if b[i:i + 2] == b"<<":
            self.i += 2
            d = {}
            while True:
                self.ws()
                if self.b[self.i:self.i + 2] == b">>":
                    self.i += 2
                    return d
                k = self.obj(refs)
                if k is None:
                    return d
                d[str(k)] = self.obj(refs)
        if c == b"<":
            j = b.find(b">", i)
            h = re.sub(rb"[^0-9A-Fa-f]", b"", b[i + 1:j])
            self.i = j + 1
            return bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
        if c == b"(":
            return self.string()
        if c == b"[":
            self.i += 1
            a = []
            while True:
                self.ws()
                if self.i >= len(b):
                    return a
                if b[self.i:self.i + 1] == b"]":
                    self.i += 1
                    return a
                a.append(self.obj(refs))
        if c == b"/":
            j = i + 1
            while j < len(b) and b[j] not in WS and b[j] not in DEL:
                j += 1
            self.i = j
            return Name(re.sub(rb"#([0-9A-Fa-f]{2})", lambda m: bytes([int(m[1], 16)]), b[i + 1:j]).decode("latin1"))
        if c in b"])}>{":
            self.i += 1
            return Op(c.decode())
        if refs:
            m = re.compile(rb"(\d+)\s+(\d+)\s+R(?![A-Za-z0-9])").match(b, i)
            if m:
                self.i = m.end()
                return Ref((int(m[1]), int(m[2])))
        j = i
        while j < len(b) and b[j] not in WS and b[j] not in DEL:
            j += 1
        if j == i:
            j += 1
        self.i = j
        t = b[i:j].decode("latin1")
        try:
            return float(t) if "." in t else int(t)
        except ValueError:
            return Op(t)

    def string(self):
        b, i, depth, out = self.b, self.i + 1, 1, bytearray()
        esc = {110: 10, 114: 13, 116: 9, 98: 8, 102: 12}
        while i < len(b):
            c = b[i]
            if c == 92:
                i += 1
                if i >= len(b):
                    break
                m = re.compile(rb"[0-7]{1,3}").match(b, i)
                if m:
                    out.append(int(m[0], 8) & 255)
                    i = m.end()
                    continue
                if b[i] in (10, 13):
                    if b[i:i + 2] == b"\r\n":
                        i += 1
                else:
                    out.append(esc.get(b[i], b[i]))
            elif c == 40:
                depth += 1
                out.append(c)
            elif c == 41:
                depth -= 1
                if not depth:
                    i += 1
                    break
                out.append(c)
            else:
                out.append(c)
            i += 1
        self.i = i
        return bytes(out)

PAD = bytes.fromhex("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A")

def rc4(key, data):
    S, j = list(range(256)), 0
    for i in range(256):
        j = (j + S[i] + key[i % len(key)]) & 255
        S[i], S[j] = S[j], S[i]
    out, i, j = bytearray(len(data)), 0, 0
    for k, c in enumerate(data):
        i = (i + 1) & 255
        j = (j + S[i]) & 255
        S[i], S[j] = S[j], S[i]
        out[k] = c ^ S[(S[i] + S[j]) & 255]
    return bytes(out)

class Pdf:
    def __init__(self, b):
        self.b, self.at, self.cache, self.snum, self.key = b, {}, {}, {}, None
        for m in re.finditer(rb"(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b", b):
            self.at[int(m[1])] = m.end()
        m = re.search(rb"/Encrypt\s+(\d+)\s+\d+\s+R", b)
        if m:
            self.key = self.open_key(int(m[1]))
        elif b.find(b"/Encrypt") >= 0:
            raise ValueError("encrypted")
        self.packed = {}
        for n in list(self.at):
            o = self.get(Ref((n, 0)))
            if isinstance(o, tuple) and isinstance(o[0], dict) and o[0].get("Type") == "ObjStm":
                d, data = o[0], self.data(o)
                lx = Lex(data)
                heads = [(lx.obj(False), lx.obj(False)) for _ in range(int(self.get(d.get("N"))))]
                first = int(self.get(d.get("First")))
                for num, off in heads:
                    if num not in self.at:
                        self.packed[num] = (data, first + off)

    def open_key(self, n):
        """the file key for the standard handler with an empty password (RC4 only)"""
        e = self.get(Ref((n, 0)))
        if not isinstance(e, dict) or self.get(e.get("Filter")) != "Standard" or int(self.get(e.get("V", 0))) not in (1, 2):
            raise ValueError("encrypted")
        self.encnum = n
        R = int(self.get(e.get("R", 2)))
        ln = int(self.get(e.get("Length", 40))) // 8 if R >= 3 else 5
        O = self.get(e.get("O"))
        P = int(self.get(e.get("P")))
        m = re.search(rb"/ID\s*\[\s*<([0-9A-Fa-f\s]*)>", self.b[self.b.rfind(b"/Encrypt"):] or self.b)
        ID = bytes.fromhex(m[1].decode().replace(" ", "")) if m else b""
        k = hashlib.md5(PAD + bytes(O) + struct.pack("<i", P) + ID).digest()
        if R >= 3:
            for _ in range(50):
                k = hashlib.md5(k[:ln]).digest()
        return k[:ln]

    def get(self, o):
        if not isinstance(o, Ref):
            return o
        n = o[0]
        if n in self.cache:
            return self.cache[n]
        self.cache[n] = None
        r = None
        if n in self.at:
            lx = Lex(self.b, self.at[n])
            r = lx.obj()
            lx.ws()
            if isinstance(r, dict) and self.b[lx.i:lx.i + 6] == b"stream":
                s = lx.i + 6
                s += 2 if self.b[s:s + 2] == b"\r\n" else 1
                r = (r, s)
                self.snum[s] = n
        elif n in getattr(self, "packed", {}):
            data, off = self.packed[n]
            r = Lex(data, off).obj()
        self.cache[n] = r
        return r

    def dic(self, o):
        o = self.get(o)
        return o[0] if isinstance(o, tuple) and not isinstance(o, Ref) else (o if isinstance(o, dict) else {})

    def data(self, o):
        o = self.get(o)
        if not isinstance(o, tuple):
            return b""
        d, s = o
        ln = self.get(d.get("Length"))
        e = s + ln if isinstance(ln, int) else self.b.find(b"endstream", s)
        if self.b[e:e + 20].lstrip()[:9] != b"endstream":
            e = self.b.find(b"endstream", s)
        raw = self.b[s:e]
        n = self.snum.get(s)
        if self.key and n is not None and self.get(d.get("Type")) != "XRef":
            raw = rc4(hashlib.md5(self.key + struct.pack("<i", n)[:3] + b"\x00\x00").digest()[:min(len(self.key) + 5, 16)], raw)
        f = self.get(d.get("Filter"))
        fs = f if isinstance(f, list) else [f] if f else []
        for x in fs:
            if self.get(x) != "FlateDecode":
                return b""
            try:
                raw = zlib.decompress(raw)
            except zlib.error:
                raw = zlib.decompressobj().decompress(raw)
        p = self.dic(d.get("DecodeParms"))
        if p.get("Predictor", 1) >= 10:
            w = int(p.get("Columns", 1))
            out, prev = bytearray(), bytearray(w)
            for i in range(0, len(raw), w + 1):
                t, row = raw[i], bytearray(raw[i + 1:i + 1 + w])
                for k in range(len(row)):
                    l = row[k - 1] if k else 0
                    u = prev[k]
                    if t == 1: row[k] = (row[k] + l) & 255
                    elif t == 2: row[k] = (row[k] + u) & 255
                    elif t == 3: row[k] = (row[k] + (l + u) // 2) & 255
                    elif t == 4:
                        c = prev[k - 1] if k else 0
                        pa, pb, pc = abs(u - c), abs(l - c), abs(l + u - 2 * c)
                        row[k] = (row[k] + (l if pa <= pb and pa <= pc else u if pb <= pc else c)) & 255
                out += row
                prev = row
            raw = bytes(out)
        return raw

def u16(b):
    return b.decode("utf-16-be", "ignore")

def uni(name):
    base = name.split(".")[0]
    out = ""
    for part in base.split("_"):
        m = re.fullmatch(r"uni([0-9A-Fa-f]{4})", part) or re.fullmatch(r"u([0-9A-Fa-f]{4,6})", part)
        if m:
            out += chr(int(m[1], 16))
        elif len(part) == 1 and part.isalpha():
            out += part
        else:
            return ""
    return out

class Font:
    def __init__(self, pdf, f):
        f = pdf.dic(f)
        self.two = f.get("Subtype") == "Type0"
        self.map, self.w, self.dw = {}, {}, 1000.0
        cm = pdf.data(f.get("ToUnicode")).decode("latin1")
        for sec in re.findall(r"beginbfchar(.*?)endbfchar", cm, re.S):
            for a, b in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>", sec):
                self.map[int(a, 16)] = u16(bytes.fromhex(b.zfill(len(b) + len(b) % 2)))
        for sec in re.findall(r"beginbfrange(.*?)endbfrange", cm, re.S):
            for a, b, c, arr in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[(.*?)\])", sec, re.S):
                lo, hi = int(a, 16), int(b, 16)
                if c:
                    base = bytearray(bytes.fromhex(c.zfill(len(c) + len(c) % 2)))
                    v = int.from_bytes(base[-2:], "big")
                    for k in range(lo, min(hi, lo + 65535) + 1):
                        self.map[k] = u16(bytes(base[:-2]) + ((v + k - lo) & 0xFFFF).to_bytes(2, "big"))
                else:
                    for k, x in enumerate(re.findall(r"<([0-9A-Fa-f]+)>", arr)):
                        self.map[lo + k] = u16(bytes.fromhex(x))
        if self.two:
            df = pdf.get(f.get("DescendantFonts")) or [{}]
            df = pdf.dic(df[0])
            self.dw = float(pdf.get(df.get("DW", 1000)) or 1000)
            a, i = [pdf.get(x) for x in (pdf.get(df.get("W")) or [])], 0
            while i < len(a):
                if i + 1 < len(a) and isinstance(a[i + 1], list):
                    for k, x in enumerate(a[i + 1]):
                        self.w[a[i] + k] = float(pdf.get(x))
                    i += 2
                elif i + 2 < len(a):
                    for k in range(int(a[i]), min(int(a[i + 1]), int(a[i]) + 70000) + 1):
                        self.w[k] = float(a[i + 2])
                    i += 3
                else:
                    break
        else:
            fc = pdf.get(f.get("FirstChar")) or 0
            for k, x in enumerate(pdf.get(f.get("Widths")) or []):
                self.w[fc + k] = float(pdf.get(x) or 0)
            self.dw = 500.0
            # glyph names in the font's own encoding are the surest: they describe exactly these codes
            enc = pdf.get(f.get("Encoding"))
            enc = enc if isinstance(enc, dict) else {}
            self.named = {}
            code = 0
            for x in pdf.get(enc.get("Differences")) or []:
                x = pdf.get(x)
                if isinstance(x, (int, float)):
                    code = int(x)
                else:
                    u = uni(str(x))
                    if u:
                        self.named[code] = u
                    code += 1

    def codes(self, s):
        return [int.from_bytes(s[i:i + 2], "big") for i in range(0, len(s) - 1, 2)] if self.two else list(s)

    def ch(self, c):
        if c in getattr(self, "named", {}):
            return self.named[c]
        if c in self.map:
            return self.map[c]
        return "" if self.two else bytes([c & 255]).decode("mac_roman", "ignore")

def mul(m, n):
    return (m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2],
            m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5])

def glyphs(pdf, content, res, ctm, out, fonts, depth=0):
    res = pdf.dic(res)
    fdict, xobj = pdf.dic(res.get("Font")), pdf.dic(res.get("XObject"))
    lx, st, stack = Lex(content), [], []
    tm = lm = (1, 0, 0, 1, 0, 0)
    font, size, tc, tw, th, tl, rise = None, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0

    def show(s):
        nonlocal tm
        if not font or not isinstance(s, bytes):
            return
        for c in font.codes(s):
            w = font.w.get(c, font.dw) / 1000.0
            m = mul((size * th, 0, 0, size, 0, rise), mul(tm, ctm))
            t = font.ch(c)
            adv = (w * size + tc + (tw if c == 32 and not font.two else 0)) * th
            e = mul((1, 0, 0, 1, adv, 0), mul(tm, ctm))
            if t:
                out.append((m[4], m[5], abs(e[4] - mul(tm, ctm)[4]), max(abs(m[3]), abs(m[1]), 1.0), t))
            tm = mul((1, 0, 0, 1, adv, 0), tm)

    while True:
        o = lx.obj(False)
        if o is None:
            break
        if not isinstance(o, Op):
            st.append(o)
            continue
        try:
            if o == "q": stack.append((ctm, font, size, tc, tw, th, tl, rise))
            elif o == "Q":
                if stack: ctm, font, size, tc, tw, th, tl, rise = stack.pop()
            elif o == "cm": ctm = mul(tuple(st[-6:]), ctm)
            elif o == "BT": tm = lm = (1, 0, 0, 1, 0, 0)
            elif o == "Tf":
                r = fdict.get(str(st[-2]))
                k = tuple(r) if isinstance(r, Ref) else id(r)
                if k not in fonts: fonts[k] = Font(pdf, r)
                font, size = fonts[k], float(st[-1])
            elif o == "Tc": tc = float(st[-1])
            elif o == "Tw": tw = float(st[-1])
            elif o == "Tz": th = st[-1] / 100.0
            elif o == "TL": tl = float(st[-1])
            elif o == "Ts": rise = float(st[-1])
            elif o in ("Td", "TD"):
                if o == "TD": tl = -st[-1]
                lm = mul((1, 0, 0, 1, st[-2], st[-1]), lm); tm = lm
            elif o == "Tm": tm = lm = tuple(st[-6:])
            elif o == "T*": lm = mul((1, 0, 0, 1, 0, -tl), lm); tm = lm
            elif o == "Tj": show(st[-1])
            elif o in ("'", '"'):
                lm = mul((1, 0, 0, 1, 0, -tl), lm); tm = lm
                show(st[-1])
            elif o == "TJ":
                for x in st[-1]:
                    if isinstance(x, bytes): show(x)
                    elif isinstance(x, (int, float)): tm = mul((1, 0, 0, 1, -x / 1000.0 * size * th, 0), tm)
            elif o == "Do" and depth < 6:
                r = xobj.get(str(st[-1]))
                d = pdf.dic(r)
                if d.get("Subtype") == "Form":
                    mt = tuple(pdf.get(x) for x in (pdf.get(d.get("Matrix")) or (1, 0, 0, 1, 0, 0)))
                    glyphs(pdf, pdf.data(r), d.get("Resources") or res, mul(mt, ctm), out, fonts, depth + 1)
            elif o == "BI":
                e = re.compile(rb"\sEI\s").search(content, lx.i)
                lx.i = e.end() if e else len(content)
        except (IndexError, TypeError, ValueError, KeyError):
            pass
        st = []

heb = re.compile(r"[֐-׿יִ-ﭏ]")
MIRROR = str.maketrans("()[]{}<>", ")(][}{><")

def order(parts):
    """parts: the line's words and gaps from left to right, already as text runs"""
    s = "".join(parts)
    if not heb.search(s):
        return s
    toks = re.findall(r"[A-Za-z0-9@_./:%+#&=?~'’\"-]*[A-Za-z0-9%](?: ?[A-Za-z0-9@_./:%+#&=?~'’\"-]*[A-Za-z0-9%])*|.", s, re.S)
    return "".join(t if len(t) > 1 or re.match(r"[A-Za-z0-9]", t) else t.translate(MIRROR) for t in reversed(toks))

def lines(gl):
    gl = [g for g in gl if g[4].strip()]
    gl.sort(key=lambda g: -g[1])
    rows = []
    for g in gl:
        if rows and abs(rows[-1][0] - g[1]) < max(2.0, g[3] * 0.35):
            rows[-1][1].append(g)
        else:
            rows.append([g[1], [g]])
    text = []
    for _, r in rows:
        r.sort(key=lambda g: g[0])
        cells, cur, prev = [], [], None
        for g in r:
            if prev is not None:
                gap = g[0] - (prev[0] + prev[2])
                if gap > prev[3] * 1.6:
                    cells.append(cur)
                    cur = []
                elif gap > prev[3] * 0.14:
                    cur.append(" ")
            cur.append(unicodedata.normalize("NFKC", g[4]))
            prev = g
        cells.append(cur)
        rtl = any(heb.search(x) for x in "".join("".join(c) for c in cells))
        done = [order(c).strip() for c in cells]
        text.append(" | ".join(reversed(done) if rtl else done))
    return "\n".join(text)

def read(path):
    pdf = Pdf(open(path, "rb").read())
    root = None
    for n in list(pdf.at) + list(pdf.packed):
        d = pdf.dic(Ref((n, 0)))
        if d.get("Type") == "Catalog":
            root = d
    out, fonts = [], {}

    def walk(node, res, depth=0):
        d = pdf.dic(node)
        res = d.get("Resources") or res
        if d.get("Type") == "Pages" or "Kids" in d:
            if depth < 30:
                for k in pdf.get(d.get("Kids")) or []:
                    walk(k, res, depth + 1)
            return
        c = pdf.get(d.get("Contents"))
        content = b"\n".join(pdf.data(x) for x in c) if isinstance(c, list) else pdf.data(d.get("Contents"))
        gl = []
        glyphs(pdf, content, res, (1, 0, 0, 1, 0, 0), gl, fonts)
        out.append("[עמוד %d] %s" % (len(out) + 1, lines(gl)))

    walk((root or {}).get("Pages"), None)
    return "\n".join(out)

if __name__ == "__main__":
    print(read(sys.argv[1]))
