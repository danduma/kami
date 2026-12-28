package host

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"kami/harness/schedule"
	"kami/internal/localstate"
)

// clientZoneHeader is on every request of an app, and names the time zone of the device.
const clientZoneHeader = "X-Client-Time-Zone"

// ownerZone keeps the time zone of the device that the owner used last. Background work, scheduled tasks and
// notices have no message of the owner to read it from. It becomes the zone of the whole Host, so
// that plans, commands and agent programs have the owner's day too.
type ownerZone struct {
	path string
	mu   sync.Mutex
}

func openOwnerZone(path string) *ownerZone {
	z := &ownerZone{path: path}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return z
	}
	name := ""
	if err == nil {
		name, err = schedule.CanonicalTimeZone(strings.TrimSpace(string(data)))
	}
	if err == nil {
		err = os.Setenv("TZ", name)
	}
	if err != nil {
		slog.Warn("read the owner's time zone", "error", err)
	}
	return z
}

// seen takes the zone that an app names. One that does not exist changes nothing.
func (z *ownerZone) seen(name string) {
	if name == "" || len(name) > 128 || name == os.Getenv("TZ") {
		return
	}
	name, err := schedule.CanonicalTimeZone(name)
	z.mu.Lock()
	defer z.mu.Unlock()
	if err != nil || name == os.Getenv("TZ") {
		return
	}
	err = errors.Join(os.Setenv("TZ", name), localstate.WritePrivate(z.path, []byte(name+"\n")))
	if err != nil {
		slog.Warn("remember the owner's time zone", "error", err)
	}
}

func (z *ownerZone) watch(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		z.seen(r.Header.Get(clientZoneHeader))
		next.ServeHTTP(w, r)
	})
}

// knownZone is empty until an app has named a zone, or the Host was started with one.
func knownZone() string {
	if zone := os.Getenv("TZ"); zone != "" {
		if _, err := time.LoadLocation(zone); err == nil {
			return zone
		}
	}
	return ""
}

// hostZone names the owner's time zone, so plans and dates follow the owner's day.
func hostZone() string {
	if zone := knownZone(); zone != "" {
		return zone
	}
	return "UTC"
}

func hostLocation() *time.Location {
	zone, err := time.LoadLocation(hostZone())
	if err != nil {
		return time.UTC
	}
	return zone
}

// ownerTime writes a time for the owner. A clock that may be wrong for them says which one it is.
func ownerTime(at time.Time) string {
	text := at.In(hostLocation()).Format("15:04, 2 Jan")
	if knownZone() == "" {
		text += " (UTC)"
	}
	return text
}
