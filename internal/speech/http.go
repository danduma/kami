package speech

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"kami/internal/speech/failure"
	"kami/internal/speech/live"
)

const Path = "/v1/speech"

const (
	maxRecording = 20 << 20 // Ten minutes of 16 kHz 16-bit sound are 19 MB.
	maxCall      = 96 << 10
)

// refuse gives clients the code in the form of the other Host errors.
func refuse(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
}

func reply(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func (s *Service) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		switch {
		case r.URL.Path == Path+"/settings" && r.Method == http.MethodGet:
			reply(w, s.View())
		case r.URL.Path == Path+"/settings" && r.Method == http.MethodPut:
			var c Settings
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&c); err != nil {
				http.Error(w, "invalid_speech_settings", 400)
				return
			}
			if err := s.Save(c); err != nil {
				http.Error(w, err.Error(), 400)
				return
			}
			reply(w, s.View())
		case r.URL.Path == Path+"/transcribe" && r.Method == http.MethodPost:
			asked := r.URL.Query().Get("source")
			if s.source(asked) == Device {
				http.Error(w, ErrDevice.Error(), 409)
				return
			}
			// Each recording is independent; an interrupted request leaves no server session.
			wav, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRecording))
			if err != nil {
				http.Error(w, "speech_chunk_too_large", 413)
				return
			}
			if len(wav) < 44 || string(wav[:4]) != "RIFF" || string(wav[8:12]) != "WAVE" {
				http.Error(w, "invalid_wav", 400)
				return
			}
			a := Audio{WAV: wav, Source: asked, Language: r.URL.Query().Get("language"), Hints: strings.Split(r.URL.Query().Get("hints"), "\n")}
			w.Header().Set("Content-Type", "application/x-ndjson")
			enc := json.NewEncoder(w)
			emit := func(u Update) error {
				if err := enc.Encode(u); err != nil {
					return err
				}
				return http.NewResponseController(w).Flush()
			}
			if err = s.Transcribe(r.Context(), a, emit); err != nil && !errors.Is(err, r.Context().Err()) {
				// Provider errors can contain credentials or echoed prompts. Clients get only the code.
				slog.Warn("transcribe speech", "source", s.source(asked), "error", err)
				_ = emit(Update{Error: failure.Code(err, failure.Unavailable)})
			}
		case r.URL.Path == Path+"/prepare" && r.Method == http.MethodPost:
			if s.Prepare != nil {
				go s.Prepare(s.source(r.URL.Query().Get("source")))
			}
			w.WriteHeader(http.StatusAccepted)
		case strings.HasPrefix(r.URL.Path, Path+"/models/") && s.Models != nil:
			s.modelHTTP(w, r, strings.TrimPrefix(r.URL.Path, Path+"/models/"))
		case (r.URL.Path == Path+"/calls" || strings.HasPrefix(r.URL.Path, Path+"/calls/")) && s.Calls != nil:
			s.callHTTP(w, r, strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, Path+"/calls"), "/"))
		default:
			http.NotFound(w, r)
		}
	})
}

// modelHTTP downloads a model, or cancels its download or deletes it.
func (s *Service) modelHTTP(w http.ResponseWriter, r *http.Request, id string) {
	if !s.Models.Known(id) {
		http.NotFound(w, r)
		return
	}
	var err error
	switch r.Method {
	case http.MethodPost:
		err = s.Models.Download(id)
	case http.MethodDelete:
		if err = s.Models.Remove(r.Context(), id); err == nil && s.Settings().Source == id {
			err = s.Save(Settings{Source: Auto})
		}
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if err != nil {
		slog.Warn("change a speech model", "model", id, "error", err)
		refuse(w, http.StatusInternalServerError, failure.Code(err, failure.Unavailable))
		return
	}
	reply(w, s.View())
}

// callHTTP starts a call, follows it, reads answers aloud on it and hangs up.
func (s *Service) callHTTP(w http.ResponseWriter, r *http.Request, rest string) {
	id, action, _ := strings.Cut(rest, "/")
	body := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCall))
	switch {
	case id == "" && r.Method == http.MethodPost:
		var start live.Start
		if body.Decode(&start) != nil || !strings.HasPrefix(start.SDP, "v=0") {
			http.Error(w, "invalid_call", http.StatusBadRequest)
			return
		}
		call, sdp, err := s.Calls.Start(r.Context(), start)
		if err != nil {
			refuse(w, http.StatusBadGateway, failure.Code(err, failure.Unavailable))
			return
		}
		reply(w, map[string]string{"id": call, "sdp": sdp})
	case id != "" && action == "" && r.Method == http.MethodGet:
		after, _ := strconv.Atoi(r.URL.Query().Get("after"))
		events, found := s.Calls.Events(r.Context(), id, after)
		if !found {
			http.NotFound(w, r)
			return
		}
		reply(w, map[string]any{"events": events})
	case id != "" && action == "" && r.Method == http.MethodDelete:
		s.Calls.HangUp(id)
		w.WriteHeader(http.StatusNoContent)
	case action == "speech" && r.Method == http.MethodPost:
		var speech struct{ Text string }
		if body.Decode(&speech) != nil || strings.TrimSpace(speech.Text) == "" {
			http.Error(w, "invalid_speech", http.StatusBadRequest)
			return
		}
		found, err := s.Calls.Speak(r.Context(), id, speech.Text)
		switch {
		case err != nil:
			slog.Warn("read an answer aloud", "error", err)
			refuse(w, http.StatusBadGateway, failure.Unavailable)
		case !found:
			http.NotFound(w, r)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	default:
		http.NotFound(w, r)
	}
}
