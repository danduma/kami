// Package models downloads speech models to the Host and transcribes with them there.
package models

import "time"

const SampleRate = 16000

type file struct {
	name   string
	bytes  int64
	sha256 string
}

type model struct {
	id string
	// The Hugging Face repository, and the exact revision that the checksums belong to.
	repository, revision string
	files                []file
	piece                time.Duration // the longest that it handles well in one go
	// config is sherpa-onnx's modelConfig, with file names in the model's folder.
	config map[string]any
}

func (m model) bytes() (total int64) {
	for _, file := range m.files {
		total += file.bytes
	}
	return total
}

var catalog = []model{
	{
		id:         "parakeet-v3",
		repository: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8", revision: "47ae16ffe8296c615b38407145d645adf5f9e8c0",
		files: []file{
			{"tokens.txt", 93_939, "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"},
			{"joiner.int8.onnx", 6_355_277, "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98"},
			{"decoder.int8.onnx", 11_845_274, "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5"},
			{"encoder.int8.onnx", 653_312_901, "269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8"},
		},
		piece: time.Minute,
		config: map[string]any{
			"tokens":     "tokens.txt",
			"transducer": map[string]any{"encoder": "encoder.int8.onnx", "decoder": "decoder.int8.onnx", "joiner": "joiner.int8.onnx"},
			"modelType":  "nemo_transducer",
		},
	},
	{
		id:         "sense-voice",
		repository: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17", revision: "2365baeacb507f821a0c8120fcee3d484dba7a07",
		files: []file{
			{"tokens.txt", 315_894, "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"},
			{"model.int8.onnx", 239_233_841, "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"},
		},
		piece: 28 * time.Second,
		config: map[string]any{
			"tokens":     "tokens.txt",
			"senseVoice": map[string]any{"model": "model.int8.onnx", "language": "auto", "useInverseTextNormalization": 1},
		},
	},
	{
		id:         "whisper-turbo",
		repository: "csukuangfj/sherpa-onnx-whisper-turbo", revision: "2ca6ff69fc878651b770880507669577ac41c2ff",
		files: []file{
			{"turbo-tokens.txt", 816_730, "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"},
			{"turbo-decoder.int8.onnx", 361_080_764, "20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547"},
			{"turbo-encoder.int8.onnx", 674_716_297, "b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b"},
		},
		piece: 28 * time.Second, // Whisper only ever looks at 30 seconds.
		config: map[string]any{
			"tokens":  "turbo-tokens.txt",
			"whisper": map[string]any{"encoder": "turbo-encoder.int8.onnx", "decoder": "turbo-decoder.int8.onnx", "task": "transcribe"},
		},
	},
}
