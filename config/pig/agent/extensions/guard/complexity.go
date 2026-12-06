package guard

// Port of bin/complexity-lint.ts's adapter model. Measurement is delegated to
// whatever mature tool is installed: this file runs the tool and reads its
// output, and counts nothing of its own.

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const defaultComplexityMax = 10

// measurement is one function's cyclomatic complexity.
type measurement struct {
	Name string
	Line int
	Value int
}

// adapter is a complexity tool, the languages it covers and how to read it.
type adapter struct {
	id        string
	binary    string
	languages []string
	args      []string
	parse     func(string) []measurement
}

// language is a source language, named by the extensions that belong to it.
type language struct {
	id         string
	extensions []string
}

var languages = []language{
	{id: "go", extensions: []string{".go"}},
	{id: "python", extensions: []string{".py"}},
	{id: "typescript", extensions: []string{".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"}},
	{id: "swift", extensions: []string{".swift"}},
}

var gocycloRow = regexp.MustCompile(`^(\d+)\s+\S+\s+(\S+)\s+.+?:(\d+):\d+$`)

var adapters = []adapter{
	{id: "gocyclo", binary: "gocyclo", languages: []string{"go"}, args: []string{"-over", "0"}, parse: parseGocyclo},
	{id: "radon", binary: "radon", languages: []string{"python"}, args: []string{"cc", "-s", "-j"}, parse: parseRadon},
	{
		id:        "lizard",
		binary:    "lizard",
		languages: []string{"go", "python", "typescript", "swift"},
		args:      []string{"--csv"},
		parse:     parseLizardCSV,
	},
}

// languageFor names the language of a file, or "" when none is covered.
func languageFor(file string) string {
	extension := strings.ToLower(filepath.Ext(file))
	for _, entry := range languages {
		for _, candidate := range entry.extensions {
			if candidate == extension {
				return entry.id
			}
		}
	}
	return ""
}

// parseGocyclo reads `13 main big main.go:3:1`.
func parseGocyclo(stdout string) []measurement {
	found := []measurement{}
	for _, line := range strings.Split(stdout, "\n") {
		match := gocycloRow.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		value, err := strconv.Atoi(match[1])
		if err != nil {
			continue
		}
		at, err := strconv.Atoi(match[3])
		if err != nil {
			continue
		}
		found = append(found, measurement{Name: match[2], Line: at, Value: value})
	}
	return found
}

// parseRadon reads the JSON document `radon cc -s -j` prints.
func parseRadon(stdout string) []measurement {
	found := []measurement{}
	var data map[string][]struct {
		Name       any `json:"name"`
		Lineno     any `json:"lineno"`
		Complexity any `json:"complexity"`
	}
	if json.Unmarshal([]byte(stdout), &data) != nil {
		return found
	}
	for _, entries := range data {
		for _, entry := range entries {
			value, ok := asNumber(entry.Complexity)
			if !ok {
				continue
			}
			name, ok := entry.Name.(string)
			if !ok {
				name = "(anonymous)"
			}
			line, _ := asNumber(entry.Lineno)
			found = append(found, measurement{Name: name, Line: line, Value: value})
		}
	}
	return found
}

// parseLizardCSV reads `lizard --csv`: NLOC, CCN, token, PARAM, length,
// location, file, function, long, start, end.
func parseLizardCSV(stdout string) []measurement {
	found := []measurement{}
	for _, line := range strings.Split(stdout, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		fields := splitCSV(line)
		if len(fields) < 11 {
			continue
		}
		value, err := strconv.Atoi(strings.TrimSpace(fields[1]))
		if err != nil {
			continue
		}
		start, err := strconv.Atoi(strings.TrimSpace(fields[9]))
		if err != nil {
			continue
		}
		name := fields[7]
		if name == "" {
			name = "(anonymous)"
		}
		found = append(found, measurement{Name: name, Line: start, Value: value})
	}
	return found
}

// splitCSV splits one row, honouring the quoted names lizard writes.
func splitCSV(line string) []string {
	fields := []string{}
	var current strings.Builder
	quoted := false
	for i := 0; i < len(line); i++ {
		if quoted {
			if line[i] == '"' && (i+1 >= len(line) || line[i+1] != '"') {
				quoted = false
				continue
			}
			i += writeQuoted(&current, line, i) - 1
			continue
		}
		switch line[i] {
		case '"':
			quoted = true
		case ',':
			fields = append(fields, current.String())
			current.Reset()
		default:
			current.WriteByte(line[i])
		}
	}
	return append(fields, current.String())
}

// writeQuoted copies the quoted bytes at i and reports how many it consumed,
// collapsing the doubled quote lizard writes for a literal one.
func writeQuoted(current *strings.Builder, line string, i int) int {
	if line[i] != '"' {
		current.WriteByte(line[i])
		return 1
	}
	current.WriteByte('"')
	return 2
}

func asNumber(value any) (int, bool) {
	switch typed := value.(type) {
	case float64:
		return int(typed), true
	case json.Number:
		parsed, err := typed.Int64()
		return int(parsed), err == nil
	}
	return 0, false
}

// resolved caches where each tool was found, so a write burst does not repeat
// the lookup.
var resolved = struct {
	sync.Mutex
	paths map[string]string
}{paths: map[string]string{}}

// resolveTool finds a tool on PATH, then through mise, which holds tools the
// current directory does not pin. A resolver miss is cached as "" so one
// session does not keep paying for it.
func resolveTool(binary string) (string, bool) {
	resolved.Lock()
	cached, seen := resolved.paths[binary]
	resolved.Unlock()
	if seen {
		return cached, cached != ""
	}

	path, err := exec.LookPath(binary)
	if err != nil {
		path = miseWhich(binary)
	}
	resolved.Lock()
	resolved.paths[binary] = path
	resolved.Unlock()
	return path, path != ""
}

// miseWhich asks mise for a tool it manages but the current shell has not
// activated.
func miseWhich(binary string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	output, err := exec.CommandContext(ctx, "mise", "which", binary).Output()
	if err != nil {
		return ""
	}
	path := strings.TrimSpace(string(output))
	if path == "" || !filepath.IsAbs(path) {
		return ""
	}
	return path
}

// installed reports whether a tool can be run.
func installed(binary string) bool {
	_, ok := resolveTool(binary)
	return ok
}

// adapterFor picks the first installed tool that covers the file.
func adapterFor(file string) (adapter, bool) {
	lang := languageFor(file)
	if lang == "" {
		return adapter{}, false
	}
	for _, candidate := range adapters {
		if containsString(candidate.languages, lang) && installed(candidate.binary) {
			binary, _ := resolveTool(candidate.binary)
			candidate.binary = binary
			return candidate, true
		}
	}
	return adapter{}, false
}

// toolsFor names the tools that could measure a file's language.
func toolsFor(file string) []string {
	lang := languageFor(file)
	names := []string{}
	for _, candidate := range adapters {
		if containsString(candidate.languages, lang) {
			names = append(names, candidate.binary)
		}
	}
	return names
}

// measureFile runs the chosen tool over one file.
func measureFile(file string) (tool string, functions []measurement) {
	chosen, ok := adapterFor(file)
	if !ok {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	args := append(append([]string{}, chosen.args...), file)
	output, err := exec.CommandContext(ctx, chosen.binary, args...).Output()
	if err != nil {
		return "", nil
	}
	return chosen.id, chosen.parse(string(output))
}

func containsString(values []string, wanted string) bool {
	for _, value := range values {
		if value == wanted {
			return true
		}
	}
	return false
}
