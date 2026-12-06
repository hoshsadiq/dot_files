package guard

// Parity with the pi extension's skills/skill-guard/shell.test.ts: the same
// fixtures must pass on both sides.

import (
	"os"
	"path/filepath"
	"testing"
)

func ownedByMise(t *testing.T, command, cwd string) bool {
	t.Helper()
	_, owned := ownedBy([]string{"mise"}, command, cwd)
	return owned
}

func TestWalkerOwnsMise(t *testing.T) {
	owned := []string{
		"mise run build",
		"mise install",
		"/usr/local/bin/mise ls",
		"MISE=x mise ls",
		"cd sub && mise run build",
		"mise ls | head",
		"bash -c 'mise run build'",
		`zsh -c "mise install"`,
		"sh -ec 'mise x'",
		"sudo -u root mise x",
		"sudo env A=b mise x",
		"env -i mise x",
		"command mise ls",
		"nohup mise x",
		"time mise x",
		"xargs mise install",
		`eval "mise run build"`,
		"echo $(mise ls)",
		"V=$(mise ls)",
		"M=mise; $M run",
		`M=mise; "${M}" run`,
		`"m""ise" run`,
		`m\ise run`,
	}
	for _, command := range owned {
		if !ownedByMise(t, command, "") {
			t.Errorf("expected %q to run mise", command)
		}
	}
}

func TestWalkerIgnoresOthers(t *testing.T) {
	unowned := []string{
		"npm run build",
		"echo mise",
		"cat mise.toml",
		`git commit -m "mise is great"`,
		"echo 'mise run'",
		"printf '%s' mise",
		"# mise run build",
		"bash -c 'npm ci'",
		"misex run",
		"",
	}
	for _, command := range unowned {
		if ownedByMise(t, command, "") {
			t.Errorf("expected %q not to run mise", command)
		}
	}
}

func TestWalkerReadsScripts(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "run.sh"), []byte("set -e\nmise run build\n"), 0o600); err != nil {
		t.Fatalf("write script: %v", err)
	}
	if ownedByMise(t, "./run.sh", dir) {
		t.Error("a bare script path is not a command mise owns")
	}
	if !ownedByMise(t, "bash ./run.sh", dir) {
		t.Error("an interpreter reads the script it was given")
	}
}

func TestMatchesCommand(t *testing.T) {
	cases := []struct {
		pattern string
		argv    []string
		want    bool
	}{
		{"mise", []string{"mise"}, true},
		{"mise", []string{"/usr/bin/mise", "run"}, true},
		{"mise run", []string{"mise", "run", "build"}, true},
		{"mise run", []string{"mise", "install"}, false},
		{"mise run", []string{"mise"}, false},
	}
	for _, test := range cases {
		if got := matchesCommand(test.pattern, test.argv); got != test.want {
			t.Errorf("matchesCommand(%q, %v) = %v, want %v", test.pattern, test.argv, got, test.want)
		}
	}
}

func TestWalkShellUnwraps(t *testing.T) {
	assertWalk(t, "bash -c 'mise x'", [][]string{{"mise", "x"}})
	assertWalk(t, "sudo env A=b mise x", [][]string{{"mise", "x"}})
	assertWalk(t, "echo 'unclosed", [][]string{{"echo", "unclosed"}})
}

func assertWalk(t *testing.T, command string, want [][]string) {
	t.Helper()
	got := walkShell(command, "")
	if len(got) != len(want) {
		t.Fatalf("walkShell(%q) = %v, want %v", command, got, want)
	}
	for index := range want {
		if len(got[index]) != len(want[index]) {
			t.Fatalf("walkShell(%q)[%d] = %v, want %v", command, index, got[index], want[index])
		}
		for position := range want[index] {
			if got[index][position] != want[index][position] {
				t.Fatalf("walkShell(%q)[%d] = %v, want %v", command, index, got[index], want[index])
			}
		}
	}
}

func TestGlobPattern(t *testing.T) {
	compiled := compileGlobs([]string{"**/mise.toml", "**/*.go"})
	cases := map[string]bool{
		"mise.toml":          true,
		"sub/mise.toml":      true,
		"mise.toml.bak":      false,
		"main.go":            true,
		"pkg/main.go":        true,
		"pkg/deep/main.go":   true,
		"pkg/main.go.backup": false,
	}
	for path, want := range cases {
		if got := matchesGlobs(compiled, path); got != want {
			t.Errorf("matchesGlobs(%q) = %v, want %v", path, got, want)
		}
	}
}
