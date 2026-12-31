package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"kami/harness/agent"
	"kami/harness/assembly"
	sessionformat "kami/harness/session"
	"kami/internal/approvals"
	"kami/internal/apps"
)

// App tools run within the ordinary Agent tool pipeline. Page bridges never expose this tool.
type appTool struct {
	store    *apps.Store
	fileRoot string
	origin   func() approvals.Origin
}

func newAppToolProvider(store *apps.Store, maps *mapDesk, origins ...func() approvals.Origin) assembly.NativePresetToolProvider {
	return func(_ context.Context, identity assembly.NativeRuntimeIdentity, _ *sessionformat.LiveSession, _ assembly.Resources) ([]agent.Tool, error) {
		origin := func() approvals.Origin { return approvals.Origin{Chat: identity.SessionID} }
		if len(origins) > 0 {
			origin = origins[0]
		}
		available := []agent.Tool{appTool{store: store, origin: origin}, showAppTool{store: store}}
		if maps != nil {
			available = append(available, showMapTool{desk: maps})
		}
		return available, nil
	}
}

type appArgs struct {
	Query      string                `json:"query"`
	Args       []any                 `json:"args"`
	Changes    []apps.RecordMutation `json:"changes"`
	AssetID    string                `json:"assetId"`
	Offset     int                   `json:"offset"`
	Operation  string                `json:"operation"`
	ID         string                `json:"id"`
	Title      string                `json:"title"`
	Type       string                `json:"type"`
	SourcePath string                `json:"sourcePath"`
	Build      string                `json:"build"`
	Pinned     *bool                 `json:"pinned"`
	Topic      *string               `json:"topic"`
	App        string                `json:"app"`
	Name       string                `json:"name"`
	Collect    []string              `json:"collections"`
	Write      bool                  `json:"write"`
}

func (t appTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "app", Description: "Create, inspect, publish and maintain personal web applications. Build and check projects with ordinary development tools. create also puts a card of the new App into this chat, which says that it is being made and turns into the App by itself when it is published. Publish copies a complete built directory inside the independent App project (projectPath), containing index.html; it does not build code. Before it goes live, Kami opens the build in Chromium at phone size, light and dark. One that throws, stays blank or misses files is not published: you get the reasons and pictures, and the live app stays. A result with a warning is live but was not checked: tell the owner. Each App has its own chat, which works in its project and stands in the owner's list of chats: under the App's topic, or under Side chats when it has none. Changes to its code go to subagent with projectPath as cwd, from any chat. Load app-builder for SDK and environment details. Use query for one read-only SQL statement over records(collection,id,value,deleted,position,updated_at), with args for bound parameters; 5 seconds, 1000 rows. Use write with changes for atomic put/patch/delete batches; stable changeId per mutation, fields merge and deletion wins. More than 20 deletions waits for the owner through approvals. undo brings back the build before the live one together with its project files, at once; records stay. inspect lists the kept builds. restore_records replaces all current records with the copy kept with a build, and delete removes an App with everything in it; both cannot be undone and wait for the owner to tap a card, so do them only when the owner asks. An App made in a topic, or in a chat inside it, belongs to that topic: leave it there, also when its subject is another one. Give topic, a slug, with create or update only when the owner names the topic; an empty one with update takes the App out of its topic. link lets the App id read collections of another App, given in app by id or title; its code calls the link by name, as in app.linked(name). Add write only when the owner wants the App to change that data too. It is made at once, except for an App from the market, which waits for the owner. unlink takes it away. inspect says under links which Apps read this one and which it reads: keep the collections and fields that others read as they are, or change those Apps too. export_app writes one ZIP with source, records and uploads.", Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["operation"],"properties":{"operation":{"type":"string","enum":["list","create","inspect","publish","undo","restore_records","delete","update","query","write","import_asset","export_asset","assets","export_app","link","unlink"]},"id":{"type":"string"},"title":{"type":"string"},"type":{"type":"string","enum":["dashboard","travel","shopping","reading","work","finance","health","game","other"]},"assetId":{"type":"string"},"offset":{"type":"integer","minimum":0},"sourcePath":{"type":"string"},"build":{"type":"string"},"query":{"type":"string"},"args":{"type":"array"},"changes":{"type":"array","items":{"type":"object","required":["changeId","operation","collection"],"properties":{"changeId":{"type":"string"},"operation":{"type":"string","enum":["put","patch","delete"]},"collection":{"type":"string"},"id":{"type":"string"},"value":{"type":"object"}}}},"pinned":{"type":"boolean"},"topic":{"type":"string"},"app":{"type":"string"},"name":{"type":"string","description":"Name of a link: small letters, digits and dashes"},"collections":{"type":"array","items":{"type":"string"}},"write":{"type":"boolean"}}}`)}
}
func (t appTool) Validate(raw json.RawMessage) error {
	var a appArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&a) != nil || decoder.Decode(new(any)) != io.EOF {
		return apps.ErrInvalid
	}
	switch a.Operation {
	case "list":
		return nil
	case "create":
		if strings.TrimSpace(a.Title) == "" {
			return apps.ErrInvalid
		}
		return nil
	case "import_asset", "export_asset", "export_app", "assets", "inspect", "query", "write", "publish", "undo", "restore_records", "delete", "update", "link", "unlink":
		if uuid.Validate(a.ID) != nil {
			return apps.ErrInvalid
		}
		if (a.Operation == "publish" || a.Operation == "export_app" || a.Operation == "import_asset" || a.Operation == "export_asset") && a.SourcePath == "" {
			return apps.ErrInvalid
		}
		if a.Operation == "export_asset" && uuid.Validate(a.AssetID) != nil {
			return apps.ErrInvalid
		}
		if a.Operation == "restore_records" && a.Build == "" {
			return apps.ErrInvalid
		}
		if a.Operation == "link" && (a.App == "" || a.Name == "" || len(a.Collect) == 0) || a.Operation == "unlink" && a.Name == "" {
			return apps.ErrInvalid
		}
		if a.Operation == "query" && strings.TrimSpace(a.Query) == "" {
			return apps.ErrInvalid
		}
		if a.Operation == "write" && a.Changes == nil {
			return apps.ErrInvalid
		}
		return nil
	}
	return apps.ErrInvalid
}

// ExecutePresented puts a new App into the chat at once. Its card says that the App is
// being made, and turns into the App when it is published.
func (t appTool) ExecutePresented(ctx context.Context, raw json.RawMessage) (string, json.RawMessage, error) {
	text, err := t.Execute(ctx, raw)
	var a appArgs
	if err != nil || json.Unmarshal(raw, &a) != nil || a.Operation != "create" {
		return text, nil, err
	}
	var made showAppArguments
	if err := json.Unmarshal([]byte(text), &made); err != nil {
		return "", nil, err
	}
	meta, err := json.Marshal(map[string]any{"app": showAppArguments{ID: made.ID}})
	return text, meta, err
}
func (t appTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	if e := t.Validate(raw); e != nil {
		return "", e
	}
	var a appArgs
	json.Unmarshal(raw, &a)
	if a.Operation != "list" && a.Operation != "create" {
		metadata, err := t.store.Get(ctx, a.ID)
		if err != nil {
			return "", err
		}
		t.fileRoot = metadata.ProjectPath
	}
	var v any
	var err error
	switch a.Operation {
	case "list":
		v, err = t.store.List(ctx)
	case "create":
		v, err = t.store.CreateIn(ctx, a.Title, a.Type, t.newAppTopic(a.Topic))
	case "inspect":
		metadata, e := t.store.Get(ctx, a.ID)
		err = e
		if err == nil {
			collections, e := t.store.RecordCollections(ctx, a.ID)
			err = e
			if err == nil {
				var problems []apps.PageError
				var builds []apps.KeptBuild
				problems, err = t.store.PageErrors(ctx, a.ID)
				if err == nil {
					builds, err = t.store.Builds(ctx, a.ID)
				}
				var look *apps.Presentation
				if err == nil {
					look, err = t.store.Presentation(ctx, a.ID)
				}
				found := map[string]any{"app": metadata, "collections": collections, "applicationAvailable": metadata.Published, "errors": problems, "builds": builds}
				if err == nil {
					found["links"], err = t.store.Links(ctx, a.ID)
				}
				if look != nil && look.Widget != nil {
					found["widget"] = look.Widget
				}
				v = found
			}
		}
	case "publish":
		var metadata apps.App
		metadata, err = t.store.Get(ctx, a.ID)
		if err == nil {
			v, err = t.store.PublishFiles(ctx, a.ID, metadata.ProjectPath, a.SourcePath)
		}
	case "undo":
		var undone apps.App
		undone, err = t.store.Undo(ctx, a.ID, a.Build, t.asks())
		v = map[string]any{"app": undone, "next": "The files of the project are those of the build that is live now. Read them again before you change anything."}
	case "restore_records":
		var asked apps.AppRequest
		asked, err = t.store.RequestRecordRestore(ctx, a.ID, a.Build, t.asks())
		v = waitingRequest{asked, approvals.WaitText}
	case "delete":
		var asked apps.AppRequest
		asked, err = t.store.RequestDelete(ctx, a.ID, t.asks(), false)
		v = waitingRequest{asked, approvals.WaitText}
	case "export_app":
		err = t.store.ExportApplication(ctx, a.ID, t.fileRoot, a.SourcePath)
		v = map[string]any{"sourcePath": a.SourcePath}
	case "import_asset":
		v, err = t.store.ImportWorkspaceAsset(ctx, a.ID, t.fileRoot, a.SourcePath)
	case "export_asset":
		err = t.store.ExportAsset(ctx, a.ID, a.AssetID, t.fileRoot, a.SourcePath)
		v = map[string]any{"sourcePath": a.SourcePath}
	case "assets":
		v, err = t.store.Assets(ctx, a.ID, a.Offset)
	case "query":
		v, err = t.store.QueryRecords(ctx, a.ID, a.Query, a.Args...)
	case "write":
		v, err = t.store.SubmitRecordBatch(ctx, a.ID, t.asks(), a.Changes)
	case "link":
		var made apps.LinkResult
		made, err = t.store.ConnectApps(ctx, apps.LinkRequest{App: a.ID, Name: a.Name, Target: a.App, Collections: a.Collect, Write: a.Write}, t.asks(), true)
		if v = made; made.Pending {
			v = waitingRequest{apps.AppRequest{Pending: true, Approval: made.Approval}, approvals.WaitText}
		}
	case "unlink":
		err = t.store.RemoveLink(ctx, a.ID, a.Name)
		v = map[string]any{"removed": err == nil}
	case "update":
		var m apps.App
		m, err = t.store.Get(ctx, a.ID)
		if err == nil {
			if a.Title != "" {
				m.Title = a.Title
			}
			if a.Type != "" {
				m.Type = a.Type
			}
			if a.Pinned != nil {
				m.Pinned = *a.Pinned
			}
			v, err = t.store.Update(ctx, m)
			if err == nil && a.Topic != nil {
				v, err = t.store.SetTopic(ctx, a.ID, *a.Topic)
			}
		}
	}
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(v)

	return string(b), err
}

type waitingRequest struct {
	apps.AppRequest
	Next string `json:"next"`
}

// asks is where the request of this tool call comes from, as the Host knows it.
func (t appTool) asks() approvals.Origin {
	if t.origin == nil {
		return approvals.Origin{}
	}
	return t.origin()
}

func (t appTool) projectFile(name string, limit int64, kind string) (string, error) {
	if name == "" {
		return "", apps.ErrInvalid
	}
	if filepath.IsAbs(name) {
		var e error
		name, e = filepath.Rel(t.fileRoot, name)
		if e != nil {
			return "", e
		}
	}
	root, err := os.OpenRoot(t.fileRoot)
	if err != nil {
		return "", err
	}
	defer root.Close()
	f, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return "", err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return "", fmt.Errorf("app %s must be a regular workspace file under %d bytes", kind, limit)
	}
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if int64(len(b)) > limit {
		return "", apps.ErrInvalid
	}
	return string(b), err
}

func (t appTool) exportDataFile(name, source string) error {
	if name == "" {
		return apps.ErrInvalid
	}
	if filepath.IsAbs(name) {
		var err error
		name, err = filepath.Rel(t.fileRoot, name)
		if err != nil {
			return err
		}
	}
	root, err := os.OpenRoot(t.fileRoot)
	if err != nil {
		return err
	}
	defer root.Close()
	f, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, write := f.WriteString(source)
	return errors.Join(write, f.Sync(), f.Close())
}
