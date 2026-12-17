"""Restore the legacy piano track only for existing user playlists."""
import math
import wave
from array import array

from database import DATA, database

RATE = 16000
SECONDS = 16


def generate():
    path = DATA / "piano.wav"
    if path.exists():
        return
    with database() as q:
        if not q("SELECT 1 FROM layers WHERE media_id='piano' LIMIT 1"):
            return
    samples = array("h")
    notes = (57, 64, 71, 72, 53, 60, 67, 69, 48, 55, 64, 67, 55, 62, 69, 71)
    for i in range(RATE * SECONDS):
        t = i / RATE
        value = 0
        for offset in range(5):
            age = t % 1 + offset
            freq = 440 * 2 ** ((notes[int(t) - offset] - 69) / 12)
            phase = math.tau * freq * age
            env = min(1, age * 70, 5 - age) * math.exp(-1.25 * age)
            value += env * (math.sin(phase) + 0.22 * math.sin(phase * 2.001))
        value *= 0.45
        samples.append(int(31000 * max(-1, min(1, value))))
    with wave.open(str(path), "wb") as file:
        file.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        file.writeframes(samples.tobytes())
