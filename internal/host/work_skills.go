package host

import (
	"embed"
	"errors"
	"io/fs"
	"path/filepath"
)

// webSkill tells how to get an answer from websites that turn programs away, and businessSkill
// how to run a company with the tool company. Both change with experience, so they are files and
// follow updates.
const (
	webSkill      = "finding-on-the-web"
	businessSkill = "running-a-business"
)

//go:embed skills/finding-on-the-web skills/running-a-business
var workSkills embed.FS

// seedWorkSkills gives the skills to Kami and, in agents, to the coding agents.
func seedWorkSkills(home, agents string) error {
	var failed error
	for _, name := range []string{webSkill, businessSkill} {
		bundle, err := fs.Sub(workSkills, "skills/"+name)
		if err != nil {
			return err
		}
		for marker, parent := range map[string]string{"." + name + "-version": home, "." + name + "-shared": agents} {
			if parent != "" {
				failed = errors.Join(failed, seedSkillFolder(bundle, filepath.Join(parent, "skills", name), filepath.Join(home, marker)))
			}
		}
	}
	return failed
}
