package guard

// Parity with the TypeScript rules. Each fixture's .expected.json was written
// by `bin/prose-lint --json`, so a change here that the Node version does not
// make fails this test.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type expectedFinding struct {
	Line int    `json:"line"`
	Rule string `json:"rule"`
	Text string `json:"text"`
}

func TestParityWithNodeProseLint(t *testing.T) {
	fixtures, err := filepath.Glob(filepath.Join("testdata", "prose", "*.md"))
	if err != nil || len(fixtures) == 0 {
		t.Fatalf("no fixtures: %v", err)
	}
	for _, fixture := range fixtures {
		name := strings.TrimSuffix(filepath.Base(fixture), ".md")
		t.Run(name, func(t *testing.T) {
			compareWithGolden(t, fixture, name)
		})
	}
}

func compareWithGolden(t *testing.T, fixture, name string) {
	t.Helper()
	source, err := os.ReadFile(fixture)
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	golden, err := os.ReadFile(filepath.Join("testdata", "prose", name+".expected.json"))
	if err != nil {
		t.Fatalf("read golden: %v", err)
	}
	var want []expectedFinding
	if err := json.Unmarshal(golden, &want); err != nil {
		t.Fatalf("parse golden: %v", err)
	}
	got := lintMarkdown(string(source), Limits{})
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", rules(got), want)
	}
	for i := range want {
		if got[i].Line != want[i].Line || got[i].Rule != want[i].Rule || got[i].Text != want[i].Text {
			t.Errorf("finding %d: got %+v, want %+v", i, got[i], want[i])
		}
	}
}
