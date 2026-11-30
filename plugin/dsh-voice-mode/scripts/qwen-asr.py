# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["mlx-qwen3-asr==0.4.4"]
# ///
"""Qwen3-ASR worker. stdin/stdout carry JSON lines, with mono 16 kHz float32 PCM as base64."""

import base64
import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

import numpy as np
from huggingface_hub import snapshot_download
from huggingface_hub.errors import LocalEntryNotFoundError
from mlx_qwen3_asr import Session

MODEL_FILES = [
    "chat_template.json", "config.json", "generation_config.json", "merges.txt",
    "model.safetensors", "model.safetensors.index.json", "preprocessor_config.json",
    "tokenizer_config.json", "vocab.json",
]


def model_directory(repo, revision):
    try:
        cached = Path(snapshot_download(repo, revision=revision, local_files_only=True))
    except LocalEntryNotFoundError:
        cached = None
    if cached and all((cached / file).is_file() for file in MODEL_FILES):
        return cached
    return Path(snapshot_download(repo, revision=revision, allow_patterns=MODEL_FILES))


def reply(message):
    print(json.dumps(message, ensure_ascii=False), flush=True)


def main(repo, revision):
    with redirect_stdout(sys.stderr):
        model = Session(str(model_directory(repo, revision)))
        warmup = model.init_streaming(chunk_size_sec=0.5, max_new_tokens=8)
        model.feed_audio(np.zeros(8000, dtype=np.float32), warmup)
    reply({"ready": True})

    streams = {}
    for line in sys.stdin:
        request = json.loads(line)
        stream_id = request.get("stream")
        op = request["op"]
        if op == "drop":
            streams.pop(stream_id, None)
            continue
        try:
            audio = np.frombuffer(base64.b64decode(request["pcm"], validate=True), dtype="<f4")
            if op == "retranscribe":
                with redirect_stdout(sys.stderr):
                    result = model.transcribe(audio)
                reply({"id": request["id"], "text": result.text.strip()})
                continue
            state = streams.get(stream_id)
            if state is None:
                # Commit bounded windows using the library's audio and token prefix cache.
                state = model.init_streaming(chunk_size_sec=0.5, max_context_sec=16.0)
            with redirect_stdout(sys.stderr):
                state = model.feed_audio(audio, state)
                if op == "finish":
                    state = model.finish_streaming(state)
                    streams.pop(stream_id, None)
                else:
                    streams[stream_id] = state
            reply({"id": request["id"], "text": state.text.strip()})
        except Exception as error:
            streams.pop(stream_id, None)
            print(f"Qwen3-ASR inference: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
            reply({"id": request["id"], "error": "inference failed"})


if __name__ == "__main__":
    main(*sys.argv[1:])
