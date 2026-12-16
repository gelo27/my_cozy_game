"""Encode 24 kHz mono int16 PCM from stdin with LAME (optional kb/s, default 40)."""
import ctypes as c
from ctypes.util import find_library
import os
from pathlib import Path
import sys

library = os.getenv("LAME_LIBRARY") or find_library("mp3lame")
if not library and os.name == "nt":
    audacity_lame = Path(os.environ["ProgramFiles"]) / "Audacity" / "libmp3lame.dll"
    if audacity_lame.is_file():
        library = str(audacity_lame)
if not library:
    raise SystemExit("Set LAME_LIBRARY to the path of libmp3lame.")

lame = c.CDLL(library)
lame.lame_init.restype = c.c_void_p
lame.lame_init_params.argtypes = [c.c_void_p]
lame.lame_close.argtypes = [c.c_void_p]
lame.lame_encode_buffer.argtypes = [c.c_void_p, c.c_void_p, c.c_void_p, c.c_int, c.c_void_p, c.c_int]
lame.lame_encode_flush.argtypes = [c.c_void_p, c.c_void_p, c.c_int]
lame.lame_get_lametag_frame.argtypes = [c.c_void_p, c.c_void_p, c.c_size_t]
lame.lame_get_lametag_frame.restype = c.c_size_t

def encode(pcm):
    handle = lame.lame_init()
    if not handle:
        raise RuntimeError("LAME initialization failed")
    try:
        config = dict(in_samplerate=24000, out_samplerate=24000, num_channels=1, mode=3,
                      VBR=3, VBR_mean_bitrate_kbps=int(sys.argv[2]) if len(sys.argv) > 2 else 40, quality=2, bWriteVbrTag=1)
        for option, value in config.items():
            setter = getattr(lame, "lame_set_" + option)
            setter.argtypes = [c.c_void_p, c.c_int]
            if setter(handle, value) != 0:
                raise RuntimeError(f"LAME rejected {option}")
        if lame.lame_init_params(handle) != 0:
            raise RuntimeError("LAME configuration failed")
        count = len(pcm) // 2
        output = c.create_string_buffer(7200 + count * 5 // 4)
        size = lame.lame_encode_buffer(handle, pcm, pcm, count, output, len(output))
        tail = c.create_string_buffer(7200)
        extra = lame.lame_encode_flush(handle, tail, len(tail))
        if size < 0 or extra < 0:
            raise RuntimeError("LAME encoding failed")
        encoded = output.raw[:size] + tail.raw[:extra]
        tag = c.create_string_buffer(4096)
        tag_size = lame.lame_get_lametag_frame(handle, tag, len(tag))
        # Every line includes enough trailing padding for builds of LAME without this tag.
        if tag_size == 0:
            return encoded
        if tag_size > min(len(tag), len(encoded)):
            raise RuntimeError("Invalid gapless timing header")
        return tag.raw[:tag_size] + encoded[tag_size:]
    finally:
        lame.lame_close(handle)

Path(sys.argv[1]).write_bytes(encode(sys.stdin.buffer.read()))
