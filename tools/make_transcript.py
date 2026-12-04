"""Transcript companion for Claude Edits Feedback: word timings on the PREVIEW's own timeline.
Usage: make_transcript.py <preview.mp4> [--model small.en] [--out <json>]
Writes <Previews>/.transcript/<stem>.json  {video, made, model, lines:[{id, s, e, text, words:[[w,s,e],…]}]}
Optional: --captions <json/srt> to store the caption text actually burned in (per line, by time overlap)."""
import argparse, datetime, json, os, re, subprocess, sys
os.environ.setdefault("HF_HUB_OFFLINE", "1")
import numpy as np
from faster_whisper import WhisperModel


def load_audio(path, sr=16000):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def srt_lines(path):
    out = []
    txt = open(path, encoding="utf-8").read()
    for block in re.split(r"\n\s*\n", txt.strip()):
        m = re.search(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)\s*\n(.*)", block, re.S)
        if m:
            g = [int(x) for x in m.groups()[:8]]
            out.append({"s": g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000, "e": g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000, "text": " ".join(m.group(9).split())})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("preview")
    ap.add_argument("--model", default="small.en")
    ap.add_argument("--out")
    ap.add_argument("--captions", help="SRT of the captions as rendered (optional)")
    a = ap.parse_args()
    p = os.path.abspath(a.preview)
    out = a.out or os.path.join(os.path.dirname(p), ".transcript", os.path.splitext(os.path.basename(p))[0] + ".json")
    m = WhisperModel(a.model, device="cpu", compute_type="int8")
    segs, _ = m.transcribe(load_audio(p), language="en", word_timestamps=True, vad_filter=True)
    lines = []
    for i, s in enumerate(segs, 1):
        words = [[w.word.strip(), round(w.start, 3), round(w.end, 3)] for w in (s.words or []) if w.word.strip()]
        lines.append({"id": f"L{i}", "s": round(s.start, 3), "e": round(s.end, 3), "text": s.text.strip(), "words": words})
    if a.captions:
        caps = srt_lines(a.captions)
        for ln in lines:
            hit = [c["text"] for c in caps if c["s"] < ln["e"] and c["e"] > ln["s"]]
            if hit:
                ln["caption"] = " ".join(hit)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump({"video": os.path.basename(p), "made": datetime.datetime.now().isoformat(timespec="seconds"), "model": a.model,
               "lines": lines}, open(out, "w"), indent=1)
    print(f"transcript companion: {out} ({len(lines)} lines, {sum(len(l['words']) for l in lines)} words)")


if __name__ == "__main__":
    main()
