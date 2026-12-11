# Third-party notices

SoundSwap's own source code is released under the MIT License (see `LICENSE`).
The packaged extension also bundles the third-party components below, which
keep their own licenses. They are downloaded by `scripts/fetch-assets.sh` and
are not committed to this repository.

| Component | Files in the extension | License | Source |
| --- | --- | --- | --- |
| YAMNet (Google) — TensorFlow.js model weights | `extension/model/model.json`, `extension/model/*.bin` | Apache License 2.0 | https://www.kaggle.com/models/google/yamnet |
| YAMNet class map | `extension/model/yamnet_class_map.csv` | Apache License 2.0 | https://github.com/tensorflow/models/tree/master/research/audioset/yamnet |
| TensorFlow.js | `extension/lib/tf.min.js` | Apache License 2.0 | https://github.com/tensorflow/tfjs |

The Apache License 2.0 is compatible with distributing these components
alongside MIT-licensed code. When you redistribute a packaged build (zip or
store listing), include this file and a copy of the Apache License 2.0
(https://www.apache.org/licenses/LICENSE-2.0.txt), and do not remove any
copyright or NOTICE text shipped with those files.

YAMNet was trained on Google's AudioSet; the class names come from the AudioSet
ontology (CC BY 4.0, https://research.google.com/audioset/).
