package host

import (
	"embed"
	"io/fs"
	"path/filepath"
)

// webSkill tells how to get an answer from websites that turn programs away. It has
// addresses that worked, which change, so it is a file and follows updates.
const webSkill = "finding-on-the-web"

//go:embed skills/finding-on-the-web
var webSkillFiles embed.FS

// seedWebSkill gives the skill to Kami and, in agents, to the coding agents.
func seedWebSkill(home, agents string) error {
	bundle, err := fs.Sub(webSkillFiles, "skills/"+webSkill)
	if err != nil {
		return err
	}
	for marker, parent := range map[string]string{".finding-on-the-web-version": home, ".finding-on-the-web-shared": agents} {
		if parent == "" {
			continue
		}
		if err := seedSkillFolder(bundle, filepath.Join(parent, "skills", webSkill), filepath.Join(home, marker)); err != nil {
			return err
		}
	}
	return nil
}
