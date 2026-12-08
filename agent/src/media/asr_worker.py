"""Speech to text for the web app's mic button (and Messenger voice notes), with Meta's Omnilingual ASR
(facebookresearch/omnilingual-asr, Apache 2.0), kept loaded between clips. Reads one JSON request per line on stdin,
{"id": ..., "path": "/tmp/x.wav", "lang": "cmn_Hant" or null, "traditional": true|false}, and writes one JSON line per
request: {"id": ..., "text": ..., "seconds": ...} or {"id": ..., "error": ...}. The model card is ASR_MODEL (default
omniASR_CTC_1B: a CTC model that needs no language code, so Mandarin and English are read the same way). It runs on
the CPU (CUDA hidden), so it never competes with the models on the L4. With "traditional", Chinese is written in
Traditional characters as used in Taiwan (OpenCC s2twp), since the model writes Mandarin in Simplified ones.
Started by agent/src/media/asr.js. Ported from Serve (github.com/gino6178/serve-meta-hackathon,
agent/src/media/asr_worker.py, MIT, the same author), with the Traditional Chinese step added.
"""
import json, os, sys, time

if os.environ.get("ASR_DEVICE", "cpu") == "cpu":
    os.environ["CUDA_VISIBLE_DEVICES"] = ""

def say(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n"); sys.stdout.flush()

t0 = time.time()
try:
    import torch
    torch.set_num_threads(int(os.environ.get("ASR_THREADS", "4")))
    from omnilingual_asr.models.inference.pipeline import ASRInferencePipeline
    card, dev = os.environ.get("ASR_MODEL", "omniASR_CTC_1B"), os.environ.get("ASR_DEVICE", "cpu")
    # the pipeline's default, bfloat16, is emulated on a CPU without AMX and runs about ten times slower: float32 there
    pipeline = ASRInferencePipeline(model_card=card, device=dev, dtype=torch.float32 if dev == "cpu" else torch.bfloat16)
    try:
        import opencc
        s2t = opencc.OpenCC("s2twp")
    except Exception:
        s2t = None
    say({"ready": True, "model": card, "seconds": round(time.time() - t0, 1), "traditional": bool(s2t)})
except Exception as e:  # the gateway reports it and keeps working without voice
    say({"ready": False, "error": f"{type(e).__name__}: {e}"[:300]}); sys.exit(1)

sys.stdin.reconfigure(encoding="utf-8")
for line in sys.stdin:
    try:
        req = json.loads(line)
    except ValueError:
        continue
    t = time.time()
    try:
        lang = req.get("lang")
        out = pipeline.transcribe([req["path"]], lang=[lang] if lang else None, batch_size=1)
        text = str(out[0]).strip()
        if req.get("traditional") and s2t and any("㐀" <= ch <= "鿿" for ch in text):
            text = s2t.convert(text)
        say({"id": req.get("id"), "text": text, "seconds": round(time.time() - t, 2)})
    except Exception as e:
        say({"id": req.get("id"), "error": f"{type(e).__name__}: {e}"[:300]})
