package httpapi

import (
	"net/http"

	"kami/internal/hostload"
)

// serverLoadPath tells how busy the computer is that Kami runs on.
const serverLoadPath = "/v1/host/load"

func serveLoad(w http.ResponseWriter, reader *hostload.Reader) {
	if reader != nil {
		if load, err := reader.Read(); err == nil {
			writeSessionJSON(w, http.StatusOK, load)
			return
		}
	}
	writeSessionJSON(w, http.StatusNotFound, map[string]string{"error": hostload.ErrUnavailable.Error()})
}
