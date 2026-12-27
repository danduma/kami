package speech

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"kami/internal/speech/failure"
	"kami/internal/speech/live"
)

const Path = "/v1/speech"

const (
	maxRecording = 20 << 20 // Ten minutes of 16 kHz 16-bit sound are 19 MB.
	maxCall      = 96 << 10
)

// alive is how often a client hears that its recording is still being worked on. It takes a
// longer silence for a lost connection; see frontend/src/chat/voiceStream.ts.
var alive = 5 * time.Second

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
			s.transcribe(w, r, a)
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

// transcribe answers with a line for each update, and empty lines in between.
func (s *Service) transcribe(w http.ResponseWriter, r *http.Request, a Audio) {
	w.Header().Set("Content-Type", "application/x-ndjson")
	var writing sync.Mutex
	write := func(line []byte) error {
		writing.Lock()
		defer writing.Unlock()
		if _, err := w.Write(append(line, '\n')); err != nil {
			return err
		}
		return http.NewResponseController(w).Flush()
	}
	emit := func(u Update) error {
		line, err := json.Marshal(u)
		if err != nil {
			return err
		}
		return write(line)
	}
	_ = write(nil)
	done, beating := make(chan struct{}), sync.WaitGroup{}
	beating.Go(func() {
		tick := time.NewTicker(alive)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				_ = write(nil)
			case <-done:
				return
			}
		}
	})
	began, source := time.Now(), s.source(a.Source)
	err := s.Transcribe(r.Context(), a, emit)
	close(done)
	beating.Wait() // The writer is not ours after this returns.
	details := []any{"source", source, "bytes", len(a.WAV), "took", time.Since(began).Round(time.Millisecond)}
	switch {
	case r.Context().Err() != nil:
		slog.Warn("speech.abandoned by the client", details...)
	case err != nil:
		// Provider errors can contain credentials or echoed prompts. Clients get only the code.
		slog.Warn("transcribe speech", append(details, "error", err)...)
		_ = emit(Update{Error: failure.Code(err, failure.Unavailable)})
	default:
		slog.Info("speech.transcribed", details...)
	}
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
