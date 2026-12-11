/*
 * YAMNet wrapper (TensorFlow.js graph model, WebGL backend).
 * Input: Float32Array of 15,600 mono samples at 16 kHz in [-1, 1].
 * Output: Float32Array of 521 class scores (mean over the model's frames).
 */
(function (root) {
  "use strict";

  const WINDOW_SAMPLES = 15600; // 0.975 s at 16 kHz
  const NUM_CLASSES = 521;

  class Classifier {
    constructor({ modelUrl, classMapUrl, log = () => {} }) {
      this.modelUrl = modelUrl;
      this.classMapUrl = classMapUrl;
      this.log = log;
      this.model = null;
      this.classes = [];
      this.useAsync = false;
      this.backend = null;
      this.lastInferenceMs = 0;
    }

    async load() {
      const tf = root.tf;
      if (!tf) throw new Error("TensorFlow.js not loaded (lib/tf.min.js missing?)");
      if (typeof tf.setBackend !== "function" || typeof tf.loadGraphModel !== "function") {
        throw new Error(
          "TensorFlow.js failed to initialize (see the first error in the console; " +
            "shared/tf-prelude.js must load before lib/tf.min.js)"
        );
      }

      try {
        await tf.setBackend("webgl");
      } catch (e) {
        this.log("WebGL backend unavailable, using CPU", e);
        await tf.setBackend("cpu");
      }
      await tf.ready();
      this.backend = tf.getBackend();

      const [model, csv] = await Promise.all([
        tf.loadGraphModel(this.modelUrl),
        fetch(this.classMapUrl).then((r) => {
          if (!r.ok) throw new Error(`class map HTTP ${r.status}`);
          return r.text();
        }),
      ]);
      this.model = model;
      this.classes = root.SoundSwap.classmap.parseClassMap(csv);
      if (this.classes.length !== NUM_CLASSES) {
        this.log(`warning: class map has ${this.classes.length} rows, expected ${NUM_CLASSES}`);
      }

      // Warm up (compiles WebGL shaders) and detect whether predict() works.
      const silence = new Float32Array(WINDOW_SAMPLES);
      try {
        await this.classify(silence);
      } catch (e) {
        this.log("predict() failed, switching to executeAsync()", e);
        this.useAsync = true;
        await this.classify(silence);
      }
      this.log(`YAMNet ready on ${this.backend}, warm-up ${this.lastInferenceMs.toFixed(0)} ms`);
    }

    async classify(waveform) {
      const tf = root.tf;
      const t0 = performance.now();
      const input = tf.tensor1d(waveform);
      let outputs;
      try {
        outputs = this.useAsync ? await this.model.executeAsync(input) : this.model.predict(input);
      } finally {
        input.dispose();
      }
      const list = Array.isArray(outputs) ? outputs : [outputs];
      // YAMNet outputs [scores (frames x 521), embeddings, log-mel spectrogram].
      const scoresT = list.find((t) => t.shape.length === 2 && t.shape[1] === NUM_CLASSES) || list[0];
      const mean = tf.tidy(() => scoresT.mean(0));
      const data = await mean.data();
      mean.dispose();
      for (const t of list) t.dispose();
      this.lastInferenceMs = performance.now() - t0;
      return data;
    }

    /** Top-k [{ index, name, score }] sorted by score. */
    topK(scores, k = 5) {
      const idx = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]).slice(0, k);
      return idx.map((i) => ({ index: i, name: this.classes[i]?.name ?? `#${i}`, score: scores[i] }));
    }
  }

  root.SoundSwap = Object.assign(root.SoundSwap || {}, {
    classifier: { Classifier, WINDOW_SAMPLES, NUM_CLASSES },
  });
})(globalThis);
