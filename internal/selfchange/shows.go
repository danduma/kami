package selfchange

import (
	"path"
	"regexp"
	"slices"
	"strings"
)

// The apps have pages of their own. The browser and the app for Mac and Windows share theirs.
const (
	OnWeb   = "web"
	OnPhone = "phone"
)

// Apps are all of them, in the order in which the owner reads of them.
var Apps = []string{OnWeb, OnPhone}

// Show is an app in which the owner sees a change, and where to look there.
type Show struct {
	App   string `json:"app"`
	Where string `json:"where,omitempty"`
}

// newBuild are the parts of an app that only a new build of it brings to the owner.
var newBuild = map[string][]string{
	OnWeb:   {"desktop/"},
	OnPhone: {"mobile/modules/", "mobile/plugins/", "mobile/app.json", "mobile/package-lock.json"},
}

// NeedsBuild names the apps that have to be installed anew before all of a change is there. Kami cannot do that.
func NeedsBuild(files []string) []string {
	var apps []string
	for _, app := range Apps {
		if slices.ContainsFunc(files, func(file string) bool {
			return !beside(file) && slices.ContainsFunc(newBuild[app], func(part string) bool { return strings.HasPrefix(file, part) })
		}) {
			apps = append(apps, app)
		}
	}
	return apps
}

// beside is what belongs to the work on an app and is not in it.
func beside(file string) bool {
	return strings.Contains(file, "/tests/") || strings.Contains(file, "/scripts/") || strings.Contains(file, ".test.") || path.Ext(file) == ".md"
}

// canShow says whether the files of a change reach the pages of an app at all. The phone has the code of the web
// app that is not drawn, and so a change there can show in both.
func canShow(app string, files []string) bool {
	return slices.ContainsFunc(files, func(file string) bool {
		if beside(file) {
			return false
		}
		web := strings.HasPrefix(file, "frontend/")
		if app == OnPhone {
			return strings.HasPrefix(file, "mobile/") || strings.HasPrefix(file, "frontend/src/") && path.Ext(file) != ".css" && path.Ext(file) != ".tsx"
		}
		return web || strings.HasPrefix(file, "desktop/")
	})
}

var showLine = regexp.MustCompile("(?m)^[ \\t>*_`-]*(WEB|PHONE)[*_`]*:[*_`]*[ \\t]*(.*?)[ \\t*_`]*$\\n?")

// split takes the lines that say where a change shows out of the last words of its agent. What the files rule out
// does not count. Without the lines, the files alone say it.
func split(said string, files []string) (string, []Show) {
	shows, found := []Show{}, false
	for _, line := range showLine.FindAllStringSubmatch(said, -1) {
		app, where := strings.ToLower(line[1]), strings.TrimSpace(line[2])
		found = true
		if strings.Trim(where, "-–—. ") == "" || !canShow(app, files) || slices.ContainsFunc(shows, func(s Show) bool { return s.App == app }) {
			continue
		}
		shows = append(shows, Show{App: app, Where: where})
	}
	if !found {
		for _, app := range Apps {
			if canShow(app, files) && slices.ContainsFunc(files, func(file string) bool { return !beside(file) && drawn(app, file) }) {
				shows = append(shows, Show{App: app})
			}
		}
	}
	slices.SortStableFunc(shows, func(a, b Show) int { return slices.Index(Apps, a.App) - slices.Index(Apps, b.App) })
	return strings.TrimSpace(showLine.ReplaceAllString(said, "")), shows
}

func drawn(app, file string) bool {
	folder := map[string]string{OnWeb: "frontend/", OnPhone: "mobile/"}[app]
	return strings.HasPrefix(file, folder) && slices.Contains([]string{".tsx", ".css", ".html", ".svg", ".png"}, path.Ext(file))
}

// Missing are the apps that the plan named and the change does not show in.
func (c Change) Missing() []string {
	var missing []string
	for _, app := range c.Apps {
		if !slices.ContainsFunc(c.Shows, func(s Show) bool { return s.App == app }) {
			missing = append(missing, app)
		}
	}
	return missing
}

var appNames = map[string]string{OnWeb: "the browser and the app for Mac and Windows", OnPhone: "the phone app"}

// whereItShows is for a card that a client shows without knowing of these changes, and for the model.
func whereItShows(shows []Show) string {
	if len(shows) == 0 {
		return "Nothing looks different. It changes how Kami works, in all apps alike."
	}
	var text strings.Builder
	for _, app := range Apps {
		at := slices.IndexFunc(shows, func(s Show) bool { return s.App == app })
		text.WriteString("In " + appNames[app] + ": ")
		switch {
		case at < 0:
			text.WriteString("nothing looks different.\n")
		case shows[at].Where == "":
			text.WriteString("you see it there.\n")
		default:
			text.WriteString(shows[at].Where + "\n")
		}
	}
	return strings.TrimSpace(text.String())
}

// WhereItShows says it for the model, with what only a new build of an app brings.
func (c Change) WhereItShows() string {
	if c.Shows == nil {
		_, c.Shows = split("", c.Files)
	}
	text := whereItShows(c.Shows)
	for _, app := range NeedsBuild(c.Files) {
		text += "\nA part of it needs a new build of " + map[string]string{OnWeb: "the app for Mac and Windows", OnPhone: "the phone app"}[app] + ", which Kami cannot make."
	}
	return text
}
