package httpapi

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"

	"kami/internal/proactive"
)

// ErrMessageNotFound is what OwnerFeedback gives for a message that the chat does not have.
var ErrMessageNotFound = errors.New("message not found")

// feedbackMessage reads messages/{messageId}/feedback.
func feedbackMessage(suffix string) (string, bool) {
	rest, found := strings.CutPrefix(suffix, "messages/")
	id, ended := strings.CutSuffix(rest, "/feedback")
	return id, found && ended && id != "" && !strings.Contains(id, "/")
}

// serveMessageFeedback saves what the owner said about a message. An empty verdict takes
// it back. It does not start the chat, and Kami does not answer it there.
func serveMessageFeedback(w http.ResponseWriter, r *http.Request, options NativeWorkerHTTPOptions, id, messageID string) {
	var input struct {
		Verdict *string `json:"verdict"`
		Note    string  `json:"note"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input) != nil || input.Verdict == nil {
		writeSessionJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_feedback"})
		return
	}
	if options.OwnerFeedback == nil {
		http.NotFound(w, r)
		return
	}
	err := options.OwnerFeedback(r.Context(), id, messageID, *input.Verdict, input.Note)
	switch {
	case errors.Is(err, proactive.ErrInvalidFeedback):
		writeSessionJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_feedback"})
	case errors.Is(err, ErrMessageNotFound), errors.Is(err, fs.ErrNotExist):
		writeSessionJSON(w, http.StatusNotFound, map[string]string{"error": "message_not_found"})
	case err != nil:
		slog.Error("save feedback", "error", err)
		writeSessionJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "feedback_failed"})
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
