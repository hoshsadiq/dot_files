package guard

import "testing"

func TestParseGocyclo(t *testing.T) {
	got := parseGocyclo("13 main big main.go:3:1\n3 main (*T).Method m.go:5:1\n")
	if len(got) != 2 {
		t.Fatalf("want 2 measurements, got %v", got)
	}
	if got[0].Name != "big" || got[0].Value != 13 || got[0].Line != 3 {
		t.Fatalf("first row parsed wrong: %+v", got[0])
	}
	if got[1].Name != "(*T).Method" || got[1].Line != 5 {
		t.Fatalf("second row parsed wrong: %+v", got[1])
	}
}

func TestParseRadon(t *testing.T) {
	stdout := `{"a.py": [{"name": "f", "lineno": 4, "complexity": 12}, {"name": "g", "complexity": 2}]}`
	got := parseRadon(stdout)
	if len(got) != 2 || got[0].Name != "f" || got[0].Value != 12 || got[0].Line != 4 {
		t.Fatalf("radon parsed wrong: %+v", got)
	}
	if got[1].Line != 0 {
		t.Fatalf("a missing line must read as 0: %+v", got[1])
	}
	if len(parseRadon("not json")) != 0 {
		t.Fatal("garbage must parse to nothing")
	}
}

func TestParseLizardCSV(t *testing.T) {
	stdout := "5,12,30,2,9,\"f@1-9@file.go\",file.go,\"f\",8,1,9\n"
	got := parseLizardCSV(stdout)
	if len(got) != 1 || got[0].Name != "f" || got[0].Value != 12 || got[0].Line != 1 {
		t.Fatalf("lizard parsed wrong: %+v", got)
	}
	if len(parseLizardCSV("too,few,fields")) != 0 {
		t.Fatal("a short row must be skipped")
	}
}

func TestSplitCSV(t *testing.T) {
	if got := splitCSV(`a,"b,c",d`); len(got) != 3 || got[1] != "b,c" {
		t.Fatalf("unexpected split: %v", got)
	}
	if got := splitCSV(`a,"say ""hi""",b`); got[1] != `say "hi"` {
		t.Fatalf("escaped quote not collapsed: %q", got[1])
	}
}

func TestLanguageFor(t *testing.T) {
	cases := map[string]string{
		"main.go":        "go",
		"script.py":      "python",
		"view.tsx":       "typescript",
		"App.swift":      "swift",
		"notes.md":       "",
		"go.mod":         "",
	}
	for file, want := range cases {
		if got := languageFor(file); got != want {
			t.Errorf("languageFor(%q) = %q, want %q", file, got, want)
		}
	}
}

func TestNewFindingsSkipsPreexistingDebt(t *testing.T) {
	g := &complexityGuard{warned: map[string]int{}}
	functions := []measurement{{Name: "big", Line: 10, Value: 14}, {Name: "small", Line: 40, Value: 3}}
	if messages := g.newFindings("a.go", "gocyclo", functions, map[string]int{"big": 14}); len(messages) != 0 {
		t.Fatalf("pre-existing complexity must not be reported: %v", messages)
	}
	messages := g.newFindings("a.go", "gocyclo", functions, map[string]int{"big": 9})
	if len(messages) != 1 {
		t.Fatalf("want one finding, got %v", messages)
	}
}

func TestNewFindingsReportsOncePerComplexity(t *testing.T) {
	g := &complexityGuard{warned: map[string]int{}}
	functions := []measurement{{Name: "big", Line: 10, Value: 14}}
	before := map[string]int{}
	if len(g.newFindings("a.go", "gocyclo", functions, before)) != 1 {
		t.Fatal("the first crossing must be reported")
	}
	if len(g.newFindings("a.go", "gocyclo", functions, before)) != 0 {
		t.Fatal("the same complexity must not be reported twice")
	}
	grown := []measurement{{Name: "big", Line: 10, Value: 18}}
	if len(g.newFindings("a.go", "gocyclo", grown, before)) != 1 {
		t.Fatal("a further rise must be reported")
	}
}
