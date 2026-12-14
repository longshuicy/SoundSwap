# SoundSwap

A Chrome extension that listens to a YouTube video's audio, recognizes sounds you
pick (doorbell, meow, dog bark, …) and swaps them on the fly: the original sound
fades out and a spoken phrase plays instead.

Detection uses Google's [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)
classifier (521 sound classes) running in the browser with TensorFlow.js. No audio
leaves your computer.

Status: **v0.1 in progress** (milestones M0 + M1 of the design doc).

## Setup

```bash
npm run fetch-assets   # downloads YAMNet (~15 MB), its class map and tf.min.js
```

Then in Chrome (or Edge / Brave): `chrome://extensions` → Developer mode →
**Load unpacked** → pick the `extension/` folder. Open a YouTube video, then
use the toolbar popup and the settings page.

## Layout

```
extension/
├── manifest.json
├── content/      content.js (video discovery, audio graph, rules loop),
│                 classifier.js (YAMNet wrapper), tap-worklet.js (16 kHz tap)
├── shared/       pure logic shared with tests: rules, settings, classmap, resampler
├── options/      settings page + searchable sound combobox
├── popup/        master switch, live meter, rule toggles
├── model/        YAMNet weights + class map (fetched, not committed)
├── lib/          tf.min.js (fetched, not committed)
└── icons/
scripts/          fetch-assets.sh, package.sh, make-icons.js
test/             node:test unit tests
```

## How it works

```
video → MediaElementSource ─┬→ Gain (duck) → speakers
                             └→ AudioWorklet tap (mono 16 kHz) → ring buffer (0.975 s)
                                  → YAMNet every 250 ms → rule state machine
                                  → duck gain + speechSynthesis.speak(phrase)
```

Each rule moves Idle → Active (score ≥ threshold) → Releasing (score < 0.7 ×
threshold) → Cooldown → Idle. Scores are averaged over the last 2 windows.
Cooldown is the minimum gap between phrases, counted from the last one; a
sound that returns sooner is still ducked, just without repeating the phrase.
If several rules are active the lowest volume wins.

## Development

```bash
npm test               # unit tests (Node ≥ 18, no dependencies)
npm run package        # zip into dist/ with license files
node scripts/make-icons.js
```

Known limits: recognising a sound takes about 0.7 s, so by default the video's audio is
held back 1 s ("Lookahead" in settings) to swap it on time, which makes the sound lag
the picture by that much; set Lookahead to 0 for in-sync sound and late swaps;
speech under the target sound is ducked too; DRM sites (Netflix etc.) cannot be
supported. Settings are one `chrome.storage.sync` item (8 KB limit, roughly 25 rules).

## License

SoundSwap's code is MIT (see [LICENSE](LICENSE)). The bundled YAMNet model and
TensorFlow.js are Apache 2.0 — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
