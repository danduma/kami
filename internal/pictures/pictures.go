// Package pictures makes small copies of pictures for clients that are far away. Kami's own pictures
// have a megabyte and more, which takes a minute on a bad line.
package pictures

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/color"
	stddraw "image/draw"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"strconv"
	"sync"
	"time"

	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"

	"kami/harness/attachments"
)

// Param asks for a small copy, by the length of its longer side.
const Param = "preview"

const (
	// A smaller file is sent as it is.
	worthwhile = 60 << 10
	largest    = 50 << 20
	maxPixels  = 40_000_000
	maxKept    = 32 << 20
)

// The sides that clients ask for: in the chat, and on the whole screen.
var sides = map[string]int{"640": 640, "1600": 1600}

var copies = struct {
	sync.Mutex // also decodes one picture at a time
	rows       map[string][]byte
	size       int
}{rows: map[string][]byte{}}

// Serve answers with a small copy, if the client asks for one and it has fewer bytes. Otherwise it
// writes nothing and the caller sends the file. The key names the file and its version.
func Serve(w http.ResponseWriter, r *http.Request, key string, size int64, read func() ([]byte, error)) bool {
	side := sides[r.URL.Query().Get(Param)]
	if side == 0 || size < worthwhile || size > largest {
		return false
	}
	digest := sha256.Sum256([]byte(strconv.Itoa(side) + "\x00" + key))
	tag := hex.EncodeToString(digest[:16])
	small := smallCopy(tag, side, read)
	if small == nil {
		return false
	}
	header := w.Header()
	header.Set("Content-Type", "image/jpeg")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Cache-Control", "private, no-cache")
	header.Set("ETag", `"`+tag+`"`)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(small))
	return true
}

func smallCopy(tag string, side int, read func() ([]byte, error)) []byte {
	copies.Lock()
	defer copies.Unlock()
	if small, found := copies.rows[tag]; found {
		return small
	}
	data, err := read()
	if err != nil {
		return nil
	}
	small := shrink(data, side)
	if copies.size+len(small) > maxKept || len(copies.rows) >= 1000 {
		copies.rows, copies.size = map[string][]byte{}, 0
	}
	copies.rows[tag] = small
	copies.size += len(small)
	return small
}

// shrink returns nil for what it cannot make smaller. A GIF can move, so it stays as it is.
func shrink(data []byte, side int) []byte {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format == "gif" || int64(config.Width)*int64(config.Height) > maxPixels {
		return nil
	}
	picture, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	picture = attachments.ApplyImageOrientation(picture, data, "image/"+format)
	width, height := picture.Bounds().Dx(), picture.Bounds().Dy()
	if longest := max(width, height); longest > side {
		width, height = max(1, width*side/longest), max(1, height*side/longest)
	}
	small := image.NewRGBA(image.Rect(0, 0, width, height))
	stddraw.Draw(small, small.Bounds(), image.NewUniform(color.White), image.Point{}, stddraw.Src)
	xdraw.ApproxBiLinear.Scale(small, small.Bounds(), picture, picture.Bounds(), stddraw.Over, nil)
	var out bytes.Buffer
	if jpeg.Encode(&out, small, &jpeg.Options{Quality: 80}) != nil || out.Len() >= len(data) {
		return nil
	}
	return out.Bytes()
}
