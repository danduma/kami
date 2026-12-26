package models

import (
	"encoding/binary"
	"errors"
	"unicode"
	"unicode/utf8"
)

var errFormat = errors.New("the recording must be 16 kHz mono 16-bit WAV")

// pcm returns the samples of a WAV file in the one format that clients send.
func pcm(wav []byte) ([]byte, error) {
	if len(wav) < 12 || string(wav[:4]) != "RIFF" || string(wav[8:12]) != "WAVE" {
		return nil, errFormat
	}
	known := false
	for rest := wav[12:]; len(rest) >= 8; {
		size, body := int(binary.LittleEndian.Uint32(rest[4:])), rest[8:]
		switch string(rest[:4]) {
		case "fmt ":
			known = len(body) >= 16 && binary.LittleEndian.Uint16(body) == 1 && binary.LittleEndian.Uint16(body[2:]) == 1 &&
				binary.LittleEndian.Uint32(body[4:]) == SampleRate && binary.LittleEndian.Uint16(body[14:]) == 16
		case "data":
			if !known {
				return nil, errFormat
			}
			size = min(size, len(body))
			return body[:size-size%2], nil
		}
		if size += size % 2; size > len(body) {
			break
		}
		rest = body[size:]
	}
	return nil, errFormat
}

// split cuts a long recording at the quietest moment near each limit, so words stay whole.
func split(samples []byte, seconds float64) [][]byte {
	const frame = SampleRate / 10 * 2
	limit := int(seconds*SampleRate) * 2
	pieces := [][]byte{}
	for len(samples) > limit {
		cut, quietest := limit, int64(-1)
		for at := limit - frame; at >= limit*6/10; at -= frame {
			energy := int64(0)
			for i := at; i < at+frame; i += 2 {
				sample := int64(int16(binary.LittleEndian.Uint16(samples[i:])))
				energy += sample * sample
			}
			if quietest < 0 || energy < quietest {
				quietest, cut = energy, at+frame/2
			}
		}
		pieces, samples = append(pieces, samples[:cut]), samples[cut:]
	}
	return append(pieces, samples)
}

// endsUnspaced is about Chinese and Japanese, which put no spaces between sentences.
func endsUnspaced(text string) bool {
	last, _ := utf8.DecodeLastRuneInString(text)
	return unicode.In(last, unicode.Han, unicode.Hiragana, unicode.Katakana) || last >= 0x3000 && last <= 0x303f || last >= 0xff00 && last <= 0xffef
}
