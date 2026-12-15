"""Generate short, loopable demo tracks without sample libraries."""
import math
import random
import wave
from array import array

from database import DATA

RATE = 16000
SECONDS = 16


def generate():
    for key in ("piano", "rain", "waves", "wind"):
        path = DATA / (key + ".wav")
        if path.exists():
            continue
        rng = random.Random(key)
        samples = array("h")
        low = 0
        notes = (57, 64, 71, 72, 53, 60, 67, 69, 48, 55, 64, 67, 55, 62, 69, 71)
        for i in range(RATE * SECONDS):
            t = i / RATE
            if key == "piano":
                value = 0
                for offset in range(5):
                    age = t % 1 + offset
                    freq = 440 * 2 ** ((notes[int(t) - offset] - 69) / 12)
                    phase = math.tau * freq * age
                    env = min(1, age * 70, 5 - age) * math.exp(-1.25 * age)
                    value += env * (math.sin(phase) + 0.22 * math.sin(phase * 2.001))
                value *= 0.45
            else:
                alpha = {"rain": .55, "waves": .09, "wind": .014}[key]
                low += alpha * (rng.uniform(-1, 1) - low)
                swell = .65 + .35 * math.sin(math.tau * t / 8)
                value = low * (.3 if key == "rain" else swell * (.95 if key == "waves" else 3))
                value *= min(1, t * 100, (SECONDS - t) * 100)
            samples.append(int(31000 * max(-1, min(1, value))))
        with wave.open(str(path), "wb") as file:
            file.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
            file.writeframes(samples.tobytes())
