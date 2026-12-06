package guard

import (
	"strings"
	"testing"
)

func rules(findings []proseFinding) []string {
	out := make([]string, 0, len(findings))
	for _, finding := range findings {
		out = append(out, finding.Rule)
	}
	return out
}

func hasRule(findings []proseFinding, rule string) bool {
	for _, finding := range findings {
		if finding.Rule == rule {
			return true
		}
	}
	return false
}

func TestLintBannedPunctuation(t *testing.T) {
	source := "A dash \u2014 here.\nAn en dash \u2013 here.\nA semicolon here; and more.\n"
	findings := lintMarkdown(source, Limits{})
	for _, want := range []string{"em dash", "en dash", "semicolon"} {
		if !hasRule(findings, want) {
			t.Fatalf("missing %q in %v", want, rules(findings))
		}
	}
}

func TestLintIgnoresFencesAndFrontmatter(t *testing.T) {
	source := "---\ntitle: a \u2014 b\n---\n\n```\ncode \u2014 here;\n```\n\nClean sentence.\n"
	if findings := lintMarkdown(source, Limits{}); len(findings) != 0 {
		t.Fatalf("want no findings, got %v", rules(findings))
	}
}

func TestLintStripsInlineCodeAndLinks(t *testing.T) {
	source := "Use `a;b` and [the label here](https://example.com/a;b) now.\n"
	findings := lintMarkdown(source, Limits{})
	if hasRule(findings, "semicolon") {
		t.Fatalf("code and link targets must be stripped: %v", rules(findings))
	}
	// The link label is prose and keeps its punctuation, as in the TypeScript version.
	labelled := lintMarkdown("See [a; b](https://example.com).\n", Limits{})
	if !hasRule(labelled, "semicolon") {
		t.Fatalf("a link label is prose: %v", rules(labelled))
	}
}

func TestLintLongSentence(t *testing.T) {
	source := strings.Repeat("word ", 36) + "end.\n"
	findings := lintMarkdown(source, Limits{})
	if !hasRule(findings, "sentence of 37 words") {
		t.Fatalf("want a long-sentence finding, got %v", rules(findings))
	}
}

func TestLintParagraphLimit(t *testing.T) {
	source := "One. Two. Three. Four. Five. Six. Seven.\n"
	findings := lintMarkdown(source, Limits{})
	if !hasRule(findings, "paragraph of 7 sentences") {
		t.Fatalf("want a paragraph finding, got %v", rules(findings))
	}
}

func TestLintListItemLimit(t *testing.T) {
	source := "- One. Two. Three. Four. Five. Six.\n"
	findings := lintMarkdown(source, Limits{})
	if !hasRule(findings, "list item of 6 sentences") {
		t.Fatalf("want a list item finding, got %v", rules(findings))
	}
}

func TestLintIgnoresHeadingsAndTables(t *testing.T) {
	source := "# A heading that is a heading. With. Many. Short. Sentences. Here.\n\n| a | b |\n"
	if findings := lintMarkdown(source, Limits{}); len(findings) != 0 {
		t.Fatalf("want no findings, got %v", rules(findings))
	}
}

func TestIsProseFile(t *testing.T) {
	cases := map[string]bool{
		"docs/guide.md":            true,
		"docs/guide.mdx":           true,
		"AGENTS.md":                false,
		"docs/SKILL.md":            false,
		"config/agent/notes.md":     false,
		"skills/foo/README.md":      false,
		"src/main.go":              false,
		"node_modules/pkg/readme.md": false,
	}
	for path, want := range cases {
		if got := isProseFile(path); got != want {
			t.Errorf("isProseFile(%q) = %v, want %v", path, got, want)
		}
	}
}

func TestHeredocBodies(t *testing.T) {
	command := "cat > guide.md <<'EOF'\nfirst line\nsecond line\nEOF\n"
	bodies := heredocBodies(command)
	if len(bodies) != 1 || !strings.Contains(bodies[0], "second line") {
		t.Fatalf("unexpected bodies: %v", bodies)
	}
}

func TestBashMarkdownText(t *testing.T) {
	if _, found := bashMarkdownText("echo hi > out.md"); found {
		t.Fatal("a redirect with no heredoc carries no prose")
	}
	text, found := bashMarkdownText("cat > doc.md <<EOF\na long line\nEOF")
	if !found || !strings.Contains(text, "a long line") {
		t.Fatalf("want heredoc prose, got %q found=%v", text, found)
	}
}

func TestMessageText(t *testing.T) {
	text, label, found := messageText(`git commit -S -m "feat: add a thing; with a semicolon"`)
	if !found || label != "commit message" || !strings.Contains(text, "semicolon") {
		t.Fatalf("commit message not read: %q %q %v", text, label, found)
	}
	if _, _, found := messageText("ls -la"); found {
		t.Fatal("a plain command carries no message")
	}
	_, label, found = messageText("gh pr create --body 'x'")
	if !found || label != "PR body" {
		t.Fatalf("PR body not read: %q %v", label, found)
	}
}

func TestCarriageForWriteAndEdit(t *testing.T) {
	target, text, ok := proseCarriage(map[string]any{
		"toolName": "write",
		"input":    map[string]any{"path": "docs/a.md", "content": "text \u2014 here"},
	})
	if !ok || target != "docs/a.md" || !strings.Contains(text, "\u2014") {
		t.Fatalf("write carriage: %q %q %v", target, text, ok)
	}
	_, text, ok = proseCarriage(map[string]any{
		"toolName": "edit",
		"input": map[string]any{
			"path": "docs/a.md",
			"edits": []any{
				map[string]any{"newText": "one"},
				map[string]any{"newText": "two"},
			},
		},
	})
	if !ok || text != "one\n\ntwo" {
		t.Fatalf("edit carriage: %q %v", text, ok)
	}
	if _, _, ok := proseCarriage(map[string]any{"toolName": "read", "input": map[string]any{}}); ok {
		t.Fatal("read carries no prose")
	}
}
