# Wake-word model ("Hey Somi")

Used only by Somi's local wake-word detector (D-068). Somi never sends audio to anyone before the wake word is heard.

**Model:** `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`. It is an English keyword-spotting zipformer transducer from the k2-fsa / Next-gen Kaldi project, trained with icefall on GigaSpeech XL.

- **Source archive:** https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2
  - downloaded 2026-12-03
  - sha256 `f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a`
- **License:** Apache License 2.0. The model's README declares it (`license: Apache License 2.0`). The sherpa-onnx project is also Apache-2.0.
- **Docs:** https://k2-fsa.github.io/sherpa/onnx/kws/index.html

## Files

Only the int8 files are kept here, renamed. Nothing else was changed.

| File | From the archive | sha256 |
| --- | --- | --- |
| encoder.int8.onnx | encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx | 1e721676515bcd42a186979733981213c66c80db680e1cc582dfedf3be76e678 |
| decoder.int8.onnx | decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx | e40ff43297abe815e8898494c17e71bba2152d9d40fa3eb803f75d0f7533329a |
| joiner.int8.onnx | joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx | eae9da0c7e1e6c6a3f4cc42d167899c388f6c6701b94cb96320e4f55df79624c |
| tokens.txt | tokens.txt | fd2ded4050a55d2b1578870ba8697d02371980217806b7558bd0a5cc60f3ba53 |

## The keyword

The spotter only accepts keywords that are already split into the model's BPE tokens. The tokens were computed once with the archive's `bpe.model` (sentencepiece): "HEY SOMI" becomes `▁HE Y ▁SO M I`. They are stored as `WAKE_KEYWORD_TOKENS` in `src/shared/wake.ts`.

To change the phrase:

1. Re-tokenize it: `python -c "import sentencepiece as s; print(s.SentencePieceProcessor(model_file='bpe.model').encode('HEY NEWNAME', out_type=str))"`, or use `sherpa-onnx-cli text2token`.
2. Update that constant.
