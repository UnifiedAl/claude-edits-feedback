"""Voice-note transcriber for Claude Edits Feedback (kept running by the server while you use voice notes).
Reads one audio path per line on stdin, prints one JSON line {"text": ...} or {"error": ...}.
Uses faster-whisper (already in ~/video-editor/.venv) with a cached model, offline."""
import json, os, subprocess, sys
os.environ.setdefault("HF_HUB_OFFLINE", "1")
import numpy as np
from faster_whisper import WhisperModel

MODEL = sys.argv[1] if len(sys.argv) > 1 else "small.en"
m = WhisperModel(MODEL, device="cpu", compute_type="int8")
print(json.dumps({"ready": MODEL}), flush=True)
for line in sys.stdin:
    path = line.strip()
    if not path:
        continue
    try:
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
        audio = np.frombuffer(raw, np.float32)
        segs, _ = m.transcribe(audio, language="en", vad_filter=True, beam_size=1)
        print(json.dumps({"text": " ".join(s.text.strip() for s in segs).strip()}), flush=True)
    except Exception as e:  # keep the worker alive
        print(json.dumps({"error": str(e)}), flush=True)
