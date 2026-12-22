"""Build the Kept demo video from real screenshots of the Forge development site.

    /usr/bin/python3 video/build_video.py            # writes video/out/kept-demo.mp4

Every screen is an unedited capture of Jira with Kept installed (video/shots/). The script only
crops, pans and adds the caption band below the picture, so captions never cover the UI.
Narration: ElevenLabs text to speech (key read from the file named by ELEVENLABS_ENV_FILE),
cached in video/out/voice by text. Needs ffmpeg and Pillow. Opens no window.
"""
import hashlib, json, os, subprocess, sys, urllib.request
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
SHOTS, OUT = HERE / "shots", HERE / "out"
VOICE = OUT / "voice"
W, H, PIC_H, FPS = 1920, 1080, 960, 20
BG, FG, DIM, GREEN, BLUE = (16, 24, 40), (240, 244, 250), (150, 162, 180), (120, 220, 140), (76, 154, 255)
SANS = "/System/Library/Fonts/Helvetica.ttc"
VOICE_ID, MODEL = "XrExE9yKIg1WjnnlVkGX", "eleven_multilingual_v2"   # premade voice "Matilda"
WIN = (3200, 1960)                                                    # browser window, 2x pixels
FULL = (0, 176, 3200, 1600)

def font(size, bold=False):
    return ImageFont.truetype(SANS, size, index=1 if bold else 0)

def key():
    f = os.environ.get("ELEVENLABS_ENV_FILE", "")
    if f and Path(f).exists():
        for line in Path(f).read_text().splitlines():
            if line.startswith("ELEVENLABS_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"')
    return os.environ.get("ELEVENLABS_API_KEY", "")

def tts(text):
    VOICE.mkdir(parents=True, exist_ok=True)
    p = VOICE / (hashlib.sha256((VOICE_ID + MODEL + text).encode()).hexdigest()[:16] + ".mp3")
    if p.exists():
        return p
    k = key()
    if not k:
        sys.exit("no ElevenLabs key and no cached clip for: " + text[:50])
    body = json.dumps({"text": text, "model_id": MODEL, "voice_settings": {"stability": 0.5, "similarity_boost": 0.75}}).encode()
    req = urllib.request.Request("https://api.elevenlabs.io/v1/text-to-speech/%s?output_format=mp3_44100_128" % VOICE_ID,
                                 data=body, headers={"xi-api-key": k, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        p.write_bytes(r.read())
    return p

def dur(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)]))

_cache = {}
def shot(name):
    """The capture cut down to the browser window (the capture includes the window shadow)."""
    if name not in _cache:
        im = Image.open(SHOTS / (name + ".png")).convert("RGB")
        mx, my = (im.width - WIN[0]) // 2, (im.height - WIN[1]) // 2
        _cache[name] = im.crop((mx, my, mx + WIN[0], my + WIN[1]))
    return _cache[name]

def wrap(d, text, f, width):
    lines, line = [], ""
    for w in text.split():
        t = (line + " " + w).strip()
        if d.textlength(t, font=f) <= width:
            line = t
        else:
            lines.append(line); line = w
    lines.append(line)
    return lines

def band(frame, caption):
    d = ImageDraw.Draw(frame)
    d.rectangle((0, PIC_H, W, H), fill=BG)
    f = font(34)
    lines = wrap(d, caption, f, W - 160)
    if len(lines) > 2:
        f = font(29); lines = wrap(d, caption, f, W - 120)
    y = PIC_H + (H - PIC_H - len(lines) * (f.size + 8)) // 2
    for ln in lines:
        d.text(((W - d.textlength(ln, font=f)) // 2, y), ln, font=f, fill=FG)
        y += f.size + 8

def ease(t):
    return t * t * (3 - 2 * t)

def card(lines):
    im = Image.new("RGB", (W, PIC_H), BG)
    d = ImageDraw.Draw(im)
    total = sum(s + 26 for _, s, _, _ in lines)
    y = (PIC_H - total) // 2
    for text, size, bold, color in lines:
        f = font(size, bold)
        d.text(((W - d.textlength(text, font=f)) // 2, y), text, font=f, fill=color)
        y += size + 26
    return im

# One entry per spoken line: (narration, [visual parts]). A part is ("shot", name, crop_from, crop_to, weight)
# or ("card", lines, weight). Crops are x, y, w, h in window pixels with w = 2h.
MAIN, PANEL, COMMENTS = (620, 300, 1680, 840), (620, 860, 1680, 840), (620, 1010, 1680, 840)
SCRIPT = json.loads((HERE / os.environ.get("KEPT_SCRIPT", "script.json")).read_text())

def render():
    OUT.mkdir(exist_ok=True)
    clips, parts_out = [], []
    for i, seg in enumerate(SCRIPT):
        a = tts(seg["say"])
        clips.append(a)
        total = dur(a) + seg.get("pause", 0.7)
        wsum = sum(p["weight"] for p in seg["parts"])
        for p in seg["parts"]:
            parts_out.append((seg, p, total * p["weight"] / wsum))
    lst = OUT / "audio.txt"
    sil = OUT / "sil.mp3"
    with lst.open("w") as f:
        for i, (seg, a) in enumerate(zip(SCRIPT, clips)):
            pad = OUT / ("a%02d.wav" % i)
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(a), "-af", "apad=pad_dur=%s" % seg.get("pause", 0.7),
                            "-ar", "44100", "-ac", "2", str(pad)], check=True)
            f.write("file '%s'\n" % pad)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-c:a", "pcm_s16le", str(OUT / "audio.wav")], check=True)
    ff = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-",
                           "-i", str(OUT / "audio.wav"), "-af", "loudnorm=I=-16:TP=-1.5", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
                           "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", str(OUT / "kept-demo.mp4")],
                          stdin=subprocess.PIPE)
    acc, done = 0.0, 0
    for seg, p, secs in parts_out:
        acc += secs
        n = int(round(acc * FPS)) - done
        done += n
        still = card([(x[0], x[1], x[2], tuple(x[3])) for x in p["lines"]]) if p["kind"] == "card" else None
        for k in range(n):
            frame = Image.new("RGB", (W, H), BG)
            if still is not None:
                frame.paste(still, (0, 0))
            else:
                t = ease(min(1.0, k / max(1, n * 0.6)))
                c0, c1 = p["from"], p.get("to", p["from"])
                x, y, w, h = [c0[j] + (c1[j] - c0[j]) * t for j in range(4)]
                frame.paste(shot(p["shot"]).resize((W, PIC_H), Image.LANCZOS, box=(x, y, x + w, y + h)), (0, 0))
            band(frame, seg["say"])
            ff.stdin.write(frame.tobytes())
    ff.stdin.close(); ff.wait()
    print("frames", done, "seconds", round(done / FPS, 1))

if __name__ == "__main__":
    render()
