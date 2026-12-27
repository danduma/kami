package connectors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"time"

	"golang.org/x/image/draw"
	"kami/harness/attachments"
	"kami/thirdparty/accounts"
)

// maxPicture is the largest file that is taken for a post.
const maxPicture = 50 << 20

var pictureID = regexp.MustCompile(`^[a-f0-9]{64}$`)

func digest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func (s *Service) postFile(kind, id string) string {
	return filepath.Join(filepath.Dir(s.options.Path), "posts", kind, id)
}

// writeOnce saves a file that is named after what it holds.
func writeOnce(path string, data []byte) error {
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".new-")
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err = errors.Join(err, f.Close()); err == nil {
		err = os.Rename(f.Name(), path)
	}
	if err != nil {
		_ = os.Remove(f.Name())
	}
	return err
}

// keepPicture copies a picture for a post. What Go cannot read, such as HEIC, is
// converted first.
func (s *Service) keepPicture(ctx context.Context, data []byte, name string) (heldPicture, error) {
	if len(data) > maxPicture {
		return heldPicture{}, fmt.Errorf("%s is larger than 50 MB", name)
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		if data, err = convertPicture(ctx, data); err == nil {
			config, _, err = image.DecodeConfig(bytes.NewReader(data))
		}
	}
	if err != nil || config.Width*config.Height > 100_000_000 {
		return heldPicture{}, fmt.Errorf("%s is not a picture that can be read", name)
	}
	source, err := openPicture(data)
	if err != nil {
		return heldPicture{}, fmt.Errorf("%s is not a picture that can be read", name)
	}
	p := heldPicture{Hash: digest(data), Name: filepath.Base(name), Width: source.Bounds().Dx(), Height: source.Bounds().Dy()}
	return p, writeOnce(s.postFile("pictures", p.Hash), data)
}

func convertPicture(ctx context.Context, data []byte) ([]byte, error) {
	folder, err := os.MkdirTemp("", "kami-picture-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(folder)
	in, out := filepath.Join(folder, "in"), filepath.Join(folder, "out.png")
	if err := os.WriteFile(in, data, 0o600); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	if err := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error", "-i", in, "-frames:v", "1", out).Run(); err != nil {
		return nil, err
	}
	return os.ReadFile(out)
}

// openPicture decodes a picture and turns it as its EXIF data says.
func openPicture(data []byte) (image.Image, error) {
	source, format, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	return attachments.ApplyImageOrientation(source, data, "image/"+format), nil
}

// prepared is a picture as one network gets it. Its file has no EXIF data, so it does
// not say where the picture was taken.
type prepared struct {
	ID     string `json:"id"`
	Type   string `json:"type"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Size   int    `json:"size"`
}

// prepare fits a picture to a network. The same picture and form are prepared once.
func (s *Service) prepare(hash string, form accounts.PictureForm) (prepared, error) {
	form.Max, form.Required, form.Public = 0, false, false // They do not change the file.
	key, _ := json.Marshal([]any{hash, form})
	note := s.postFile("prepared", digest(key)+".json")
	var p prepared
	if data, err := os.ReadFile(note); err == nil && json.Unmarshal(data, &p) == nil {
		if _, err := os.Stat(s.postFile("prepared", p.ID)); err == nil {
			return p, nil
		}
	}
	// Large pictures take much memory, so they come one after the other.
	s.preparing.Lock()
	defer s.preparing.Unlock()
	raw, err := os.ReadFile(s.postFile("pictures", hash))
	if err != nil {
		return p, err
	}
	source, err := openPicture(raw)
	if err != nil {
		return p, err
	}
	data, kind, size, err := fit(source, form, bytes.HasPrefix(raw, []byte("\x89PNG")))
	if err != nil {
		return p, err
	}
	p = prepared{ID: digest(data), Type: kind, Width: size.X, Height: size.Y, Size: len(data)}
	about, _ := json.Marshal(p)
	return p, errors.Join(writeOnce(s.postFile("prepared", p.ID), data), writeOnce(note, about))
}

// fit shrinks a picture until it is small enough. Other proportions than the network
// takes get a white border.
func fit(source image.Image, form accounts.PictureForm, lossless bool) ([]byte, string, image.Point, error) {
	size := source.Bounds().Size()
	frame := size
	if ratio := float64(size.X) / float64(size.Y); form.Wide > 0 && ratio > form.Wide {
		frame.Y = int(float64(size.X)/form.Wide) + 1
	} else if form.Narrow > 0 && ratio < form.Narrow {
		frame.X = int(float64(size.Y)*form.Narrow) + 1
	}
	side := max(frame.X, frame.Y)
	if form.Side > 0 {
		side = min(side, form.Side)
	}
	for smallest := min(side, 200); side >= smallest; side = side * 3 / 4 {
		scale := float64(side) / float64(max(frame.X, frame.Y))
		out := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(frame.X)*scale+.5)), max(1, int(float64(frame.Y)*scale+.5))))
		flat := form.JPEG || !lossless || frame != size
		if flat {
			draw.Draw(out, out.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
		}
		inner := image.Pt(max(1, int(float64(size.X)*scale+.5)), max(1, int(float64(size.Y)*scale+.5)))
		corner := out.Bounds().Size().Sub(inner).Div(2)
		draw.CatmullRom.Scale(out, image.Rectangle{Min: corner, Max: corner.Add(inner)}, source, source.Bounds(), draw.Over, nil)
		if !form.JPEG && lossless {
			var buffer bytes.Buffer
			if err := png.Encode(&buffer, out); err != nil {
				return nil, "", size, err
			}
			if form.Bytes == 0 || buffer.Len() <= form.Bytes {
				return buffer.Bytes(), "image/png", out.Bounds().Size(), nil
			}
			// As JPEG it may still go out in full size.
			solid := image.NewRGBA(out.Bounds())
			draw.Draw(solid, solid.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
			draw.Draw(solid, solid.Bounds(), out, image.Point{}, draw.Over)
			out = solid
		}
		for _, quality := range []int{92, 85, 75} {
			var buffer bytes.Buffer
			if err := jpeg.Encode(&buffer, out, &jpeg.Options{Quality: quality}); err != nil {
				return nil, "", size, err
			}
			if form.Bytes == 0 || buffer.Len() <= form.Bytes {
				return buffer.Bytes(), "image/jpeg", out.Bounds().Size(), nil
			}
		}
	}
	return nil, "", size, errors.New("the picture cannot be made small enough")
}

// smaller is a prepared picture for a page, which cannot load a large one.
func (s *Service) smaller(id string, width int) ([]byte, string, error) {
	data, err := os.ReadFile(s.postFile("prepared", id))
	if err != nil {
		return nil, "", ErrNotFound
	}
	if width <= 0 {
		return data, http.DetectContentType(data), nil
	}
	source, err := openPicture(data)
	if err != nil {
		return nil, "", err
	}
	size := source.Bounds().Size()
	data, kind, _, err := fit(source, accounts.PictureForm{Side: min(max(size.X, size.Y), max(width, width*size.Y/max(1, size.X))), JPEG: true}, false)
	return data, kind, err
}
