package selfchange

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"time"

	"kami/internal/keeper/protocol"
)

// ErrOldKeeper says that the recovery service is from before it could run programs.
var ErrOldKeeper = errors.New("the recovery service of this installation is too old for this; run ./install.sh --update in the folder that Kami is installed in")

// Programs tells which programs run beside Kami, and what room there is.
func (k *Keeper) Programs(ctx context.Context) (protocol.Programs, error) {
	var out protocol.Programs
	err := k.call(ctx, http.MethodGet, "programs", nil, &out)
	if err != nil && err.Error() == "404 Not Found" {
		err = ErrOldKeeper
	}
	return out, err
}

// PutProgram begins to install a program or to bring it to another version.
func (k *Keeper) PutProgram(ctx context.Context, p protocol.Program, anyway bool) error {
	path := "programs"
	if anyway {
		path += "?anyway=1"
	}
	return k.call(ctx, http.MethodPost, path, p, nil)
}

// TurnProgram does start, stop or remove, and waits for its end.
func (k *Keeper) TurnProgram(ctx context.Context, id, action string) error {
	return k.long(ctx, http.MethodPost, "programs/"+url.PathEscape(id)+"/"+action, bytes.NewReader(nil), nil)
}

// CopyProgram gives the data of a program. The caller closes it.
func (k *Keeper) CopyProgram(ctx context.Context, id string) (io.ReadCloser, error) {
	response, err := k.send(ctx, http.MethodGet, "programs/"+url.PathEscape(id)+"/copy", nil)
	if err != nil {
		return nil, err
	}
	return response.Body, nil
}

// LoadProgram puts a copy in the place of a program's data.
func (k *Keeper) LoadProgram(ctx context.Context, id string, from io.Reader) error {
	return k.long(ctx, http.MethodPost, "programs/"+url.PathEscape(id)+"/load", from, nil)
}

// ProgramLog is the end of what each part of a program wrote.
func (k *Keeper) ProgramLog(ctx context.Context, id string) (map[string]string, error) {
	var out map[string]string
	return out, k.long(ctx, http.MethodGet, "programs/"+url.PathEscape(id)+"/log", nil, &out)
}

func (k *Keeper) long(ctx context.Context, method, path string, body io.Reader, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 40*time.Minute)
	defer cancel()
	response, err := k.send(ctx, method, path, body)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if out == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(out)
}
