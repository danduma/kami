package host

import (
	"context"
	"encoding/json"
	"errors"
	"os"

	sessionformat "kami/harness/session"
	"kami/internal/documents"
	"kami/internal/sessionmeta"
)

// collectDocuments looks through the owner's chats for files that were handed over
// before the list of documents existed. A chat that cannot be read does not keep the
// others out of the list.
func collectDocuments(ctx context.Context, root string, store *documents.Store) error {
	if store.Collected() {
		return nil
	}
	logs := sessionLogRoot(root)
	chats, err := hostSessionCandidates(ctx, logs)
	if err != nil {
		return err
	}
	var found []documents.Delivery
	var problems []error
	for _, chat := range chats {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if meta, err := sessionmeta.Read(root, chat.id); err != nil || meta.OwnerScope != "personal" {
			continue
		}
		header, err := sessionformat.ReadProjectHeader(ctx, logs, chat.project, chat.id)
		if err == nil {
			var artifact sessionformat.PhysicalArtifact
			artifact, err = sessionformat.FileStore{Root: logs, ProjectCWD: header.CWD}.ReadArtifact(ctx, chat.id)
			for _, event := range artifact.Events {
				var shown sessionformat.PresentedFiles
				if event.Type == "deliverables/presented" && json.Unmarshal(event.Data, &shown) == nil {
					found = append(found, documents.Delivery{Chat: chat.id, Folder: header.CWD, At: event.Time, Files: shown.Files})
				}
			}
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			problems = append(problems, err)
		}
	}
	return errors.Join(append(problems, store.Collect(found))...)
}
