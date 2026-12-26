package models

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"runtime"
	"time"

	"kami/internal/speech/failure"
)

const (
	unloadAfter = 5 * time.Minute // A loaded model holds over a gigabyte; loading takes about a second.
	answerTime  = 5 * time.Minute
)

// Engine transcribes with one model at a time, one recording after the other.
type Engine struct {
	*Store
	script string
	door   chan struct{} // held by whoever uses the process
	loaded *process
	idle   *time.Timer
}

type process struct {
	model  string
	cmd    *exec.Cmd
	input  io.WriteCloser
	output *bufio.Reader
}

// Open uses the recogniser at script, which comes with the Host's image.
func Open(root, script string) *Engine {
	return &Engine{Store: OpenStore(root), script: script, door: make(chan struct{}, 1)}
}

func (e *Engine) enter(ctx context.Context) error {
	select {
	case e.door <- struct{}{}:
		if e.idle != nil {
			e.idle.Stop()
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (e *Engine) leave() {
	if e.loaded != nil {
		e.idle = time.AfterFunc(unloadAfter, func() {
			// Whoever is using it now will set another time.
			select {
			case e.door <- struct{}{}:
				e.unload()
				<-e.door
			default:
			}
		})
	}
	<-e.door
}

// unload and the functions below need the door.
func (e *Engine) unload() {
	if e.loaded == nil {
		return
	}
	_ = e.loaded.cmd.Process.Kill()
	_ = e.loaded.input.Close()
	_ = e.loaded.cmd.Wait()
	e.loaded = nil
}

func (e *Engine) load(ctx context.Context, id string) error {
	m, _ := e.find(id)
	if !e.Installed(id) {
		return failure.New(failure.NotInstalled, "the speech model is not downloaded")
	}
	if e.loaded != nil && e.loaded.model == id {
		return nil
	}
	e.unload()
	cmd := exec.Command("node", e.script)
	cmd.Env = []string{"PATH=" + os.Getenv("PATH")} // None of the Host's secrets.
	input, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	e.loaded = &process{model: id, cmd: cmd, input: input, output: bufio.NewReader(output)}
	config := e.configOf(m)
	config["numThreads"], config["provider"] = min(4, max(1, runtime.NumCPU()/2)), "cpu"
	_, err = e.ask(ctx, map[string]any{"config": map[string]any{"featConfig": map[string]int{"sampleRate": SampleRate, "featureDim": 80}, "modelConfig": config}})
	return err
}

// ask sends one line and reads one. After an error the process is gone, because an answer
// that comes too late would be taken for the next one.
func (e *Engine) ask(ctx context.Context, message any) (texts []string, err error) {
	running := e.loaded
	stop := context.AfterFunc(ctx, func() { _ = running.cmd.Process.Kill() })
	defer func() {
		stop()
		if err != nil {
			e.unload()
			err = errors.Join(ctx.Err(), err)
		}
	}()
	line, err := json.Marshal(message)
	if err != nil {
		return nil, err
	}
	if _, err := running.input.Write(append(line, '\n')); err != nil {
		return nil, err
	}
	if line, err = running.output.ReadBytes('\n'); err != nil {
		return nil, errors.New("the speech model stopped")
	}
	var reply struct {
		Texts []string
		Error string
	}
	if err := json.Unmarshal(line, &reply); err != nil {
		return nil, err
	}
	if reply.Error != "" {
		return nil, errors.New(reply.Error)
	}
	return reply.Texts, nil
}

// Prepare loads the model while the person is still speaking.
func (e *Engine) Prepare(id string) {
	ctx, cancel := context.WithTimeout(e.life, answerTime)
	defer cancel()
	if e.enter(ctx) != nil {
		return
	}
	defer e.leave()
	_ = e.load(ctx, id) // The transcription that follows reports a problem.
}

func (e *Engine) Transcribe(ctx context.Context, id string, wav []byte) (string, error) {
	samples, err := pcm(wav)
	if err != nil || len(samples) == 0 {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, answerTime)
	defer cancel()
	if err := e.enter(ctx); err != nil {
		return "", err
	}
	defer e.leave()
	if err := e.load(ctx, id); err != nil {
		return "", err
	}
	m, _ := e.find(id)
	pieces := []string{}
	for _, piece := range split(samples, m.piece.Seconds()) {
		pieces = append(pieces, base64.StdEncoding.EncodeToString(piece))
	}
	texts, err := e.ask(ctx, map[string]any{"sampleRate": SampleRate, "pieces": pieces})
	return joinPieces(texts), err
}

// Remove ends a download, or deletes the model once nothing uses it.
func (e *Engine) Remove(ctx context.Context, id string) error {
	if err := e.enter(ctx); err != nil {
		return err
	}
	defer e.leave()
	if e.loaded != nil && e.loaded.model == id {
		e.unload()
	}
	return e.remove(id)
}

func (e *Engine) Close() {
	e.close()
	if ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second); e.enter(ctx) == nil {
		cancel()
		e.unload()
		<-e.door
	} else {
		cancel()
	}
}
