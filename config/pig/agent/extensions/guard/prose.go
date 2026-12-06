package guard

// Port of bin/prose-lint.ts's rules and carriage extraction. The TypeScript
// version stays in the repo because pi still loads it; this file must keep
// reporting the same findings for the same text.

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// Limits is the writing budget. A zero field takes the default.
type Limits struct {
	MaxSentence  int
	MaxParagraph int
	MaxItem      int
}

var defaultLimits = Limits{MaxSentence: 35, MaxParagraph: 6, MaxItem: 5}

func (l Limits) withDefaults() Limits {
	if l.MaxSentence == 0 {
		l.MaxSentence = defaultLimits.MaxSentence
	}
	if l.MaxParagraph == 0 {
		l.MaxParagraph = defaultLimits.MaxParagraph
	}
	if l.MaxItem == 0 {
		l.MaxItem = defaultLimits.MaxItem
	}
	return l
}

// proseFinding is one violation, positioned by line inside the target.
type proseFinding struct {
	Line int
	Rule string
	Text string
}

var (
	excludeSegments = map[string]bool{
		"skills": true, ".agents": true, "config": true, "backup": true,
		"resources": true, "userscripts": true, "node_modules": true, ".git": true,
	}
	excludeNames = map[string]bool{
		"AGENTS.md": true, "CLAUDE.md": true, "SKILL.md": true, "TONE.md": true, "PROSE.md": true,
	}

	proseExt      = regexp.MustCompile(`(?i)\.mdx?$`)
	listItem      = regexp.MustCompile(`^\s*(?:[-*+]|\d+[.)])\s+`)
	fence         = regexp.MustCompile("^\\s*(?:`{3,}|~{3,})")
	inlineCode    = regexp.MustCompile("`[^`]*`")
	link          = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)
	autolink      = regexp.MustCompile(`<https?://[^>]*>`)
	bareURL       = regexp.MustCompile(`https?://\S+`)
	heredocMarker = regexp.MustCompile(`<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)(['"]?)`)
	messageFlag   = regexp.MustCompile(`(?:^|\s)(?:-m|--message|--body|--description)(?:=|\s+)(?:"([^"]*)"|'([^']*)')`)
	markdownToken = regexp.MustCompile(`[\w./-]*\.mdx?`)
)

// messageCarrier labels a commit or PR body that carries prose.
type messageCarrier struct {
	pattern *regexp.Regexp
	label   string
}

var messageCarriers = []messageCarrier{
	{regexp.MustCompile(`\bgit\s+commit\b`), "commit message"},
	{regexp.MustCompile(`\bgh\s+pr\s+(?:create|edit)\b`), "PR body"},
	{regexp.MustCompile(`\bglab\s+mr\s+(?:create|update)\b`), "merge request body"},
}

// isProseFile reports whether a path holds prose. Rule files and config
// markdown are lists, not prose.
func isProseFile(path string) bool {
	if path == "" || !proseExt.MatchString(path) {
		return false
	}
	if excludeNames[filepath.Base(path)] {
		return false
	}
	for _, segment := range strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' }) {
		if excludeSegments[segment] {
			return false
		}
	}
	return true
}

func stripInline(text string) string {
	text = inlineCode.ReplaceAllString(text, "")
	text = link.ReplaceAllString(text, "$1")
	text = autolink.ReplaceAllString(text, "")
	return bareURL.ReplaceAllString(text, "")
}

type proseLine struct {
	number int
	text   string
}

// proseLines returns every line outside frontmatter and fences, with inline
// code, link targets and URLs removed.
func proseLines(lines []string) []proseLine {
	out := make([]proseLine, 0, len(lines))
	inFence := false
	start := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		start = 1
		for start < len(lines) {
			if strings.TrimSpace(lines[start]) == "---" {
				start++
				break
			}
			start++
		}
	}
	for index := start; index < len(lines); index++ {
		text := lines[index]
		if fence.MatchString(text) {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		out = append(out, proseLine{number: index + 1, text: stripInline(text)})
	}
	return out
}

// proseUnit is a paragraph or one list item, the shape length limits apply to.
type proseUnit struct {
	line    int
	listItem bool
	text    string
}

func emitBlock(block []proseLine, units []proseUnit) []proseUnit {
	if len(block) == 0 {
		return units
	}
	first := strings.TrimSpace(block[0].text)
	if strings.HasPrefix(first, "#") || strings.HasPrefix(first, "<") || strings.Contains(first, "|") {
		return units
	}
	joined := make([]string, 0, len(block))
	for _, entry := range block {
		joined = append(joined, entry.text)
	}
	if !listItem.MatchString(first) {
		return append(units, proseUnit{line: block[0].number, text: strings.Join(joined, " ")})
	}
	current := -1
	for _, entry := range block {
		if listItem.MatchString(entry.text) {
			units = append(units, proseUnit{line: entry.number, listItem: true, text: entry.text})
			current = len(units) - 1
		} else if current >= 0 {
			units[current].text += " " + entry.text
		}
	}
	return units
}

// collectUnits groups paragraphs and list items for the length checks.
func collectUnits(lines []string) []proseUnit {
	units := []proseUnit{}
	block := []proseLine{}
	previous := 0
	for _, entry := range proseLines(lines) {
		blank := strings.TrimSpace(entry.text) == ""
		if blank || entry.number != previous+1 {
			units = emitBlock(block, units)
			block = nil
			if blank {
				previous = entry.number
				continue
			}
		}
		previous = entry.number
		block = append(block, entry)
	}
	return emitBlock(block, units)
}

// splitSentences breaks on terminal punctuation followed by whitespace, which
// RE2 cannot express as a lookbehind.
func splitSentences(text string) []string {
	var sentences []string
	start := 0
	runes := []rune(text)
	for i, r := range runes {
		if r != '.' && r != '!' && r != '?' {
			continue
		}
		if i+1 < len(runes) && unicode.IsSpace(runes[i+1]) {
			sentences = append(sentences, string(runes[start:i+1]))
			start = i + 1
		}
	}
	if start < len(runes) {
		sentences = append(sentences, string(runes[start:]))
	}
	return sentences
}

func countWords(sentence string) int {
	return len(strings.Fields(sentence))
}

func snippet(sentence string) string {
	runes := []rune(sentence)
	if len(runes) > 60 {
		return string(runes[:57]) + "..."
	}
	return sentence
}

// lintMarkdown reports every rule a markdown document breaks.
func lintMarkdown(source string, limits Limits) []proseFinding {
	limits = limits.withDefaults()
	lines := strings.Split(strings.ReplaceAll(source, "\r\n", "\n"), "\n")
	findings := append([]proseFinding{}, punctFindings(lines)...)
	findings = append(findings, lengthFindings(lines, limits)...)
	return findings
}

// punctFindings reports the banned punctuation on every prose line.
func punctFindings(lines []string) []proseFinding {
	findings := []proseFinding{}
	for _, entry := range proseLines(lines) {
		if strings.Contains(entry.text, "\u2014") {
			findings = append(findings, proseFinding{Line: entry.number, Rule: "em dash"})
		}
		if strings.Contains(entry.text, "\u2013") {
			findings = append(findings, proseFinding{Line: entry.number, Rule: "en dash"})
		}
		if strings.Contains(entry.text, ";") {
			findings = append(findings, proseFinding{Line: entry.number, Rule: "semicolon"})
		}
	}
	return findings
}

// lengthFindings reports sentences and units past the writing budget.
func lengthFindings(lines []string, limits Limits) []proseFinding {
	findings := []proseFinding{}
	for _, unit := range collectUnits(lines) {
		findings = append(findings, unitFindings(unit, limits)...)
	}
	return findings
}

func unitFindings(unit proseUnit, limits Limits) []proseFinding {
	findings := []proseFinding{}
	sentences := []string{}
	for _, sentence := range splitSentences(unit.text) {
		if strings.TrimSpace(sentence) == "" {
			continue
		}
		sentences = append(sentences, sentence)
		if words := countWords(sentence); words > limits.MaxSentence {
			findings = append(findings, proseFinding{
				Line: unit.line,
				Rule: "sentence of " + strconv.Itoa(words) + " words",
				Text: snippet(strings.TrimSpace(sentence)),
			})
		}
	}
	max, kind := limits.MaxParagraph, "paragraph of "
	if unit.listItem {
		max, kind = limits.MaxItem, "list item of "
	}
	if len(sentences) > max {
		findings = append(findings, proseFinding{
			Line: unit.line,
			Rule: kind + strconv.Itoa(len(sentences)) + " sentences",
		})
	}
	return findings
}

// heredocMarkerOf reads the delimiter a heredoc opens with. RE2 has no
// backreferences, so the closing quote is compared here instead of in the
// pattern.
func heredocMarkerOf(line string) (string, bool) {
	for _, match := range heredocMarker.FindAllStringSubmatch(line, -1) {
		if match[1] == match[3] {
			return match[2], true
		}
	}
	return "", false
}

// heredocBodies returns the body of every heredoc in a shell command.
func heredocBodies(command string) []string {
	lines := strings.Split(command, "\n")
	bodies := []string{}
	for i := 0; i < len(lines); i++ {
		marker, ok := heredocMarkerOf(lines[i])
		if !ok {
			continue
		}
		body := []string{}
		for j := i + 1; j < len(lines); j++ {
			if strings.TrimSpace(lines[j]) == marker {
				i = j
				break
			}
			body = append(body, lines[j])
		}
		if len(body) > 0 {
			bodies = append(bodies, strings.Join(body, "\n"))
		}
	}
	return bodies
}

// bashMarkdownText returns the heredoc prose a bash call writes into markdown.
func bashMarkdownText(command string) (string, bool) {
	mentionsMarkdown := false
	for _, token := range strings.Fields(command) {
		if isProseFile(strings.Trim(token, `'"`)) {
			mentionsMarkdown = true
			break
		}
	}
	if !mentionsMarkdown {
		return "", false
	}
	bodies := heredocBodies(command)
	if len(bodies) == 0 {
		return "", false
	}
	return strings.Join(bodies, "\n\n"), true
}

// messageText returns the commit or PR message a command would save.
func messageText(command string) (text, label string, ok bool) {
	index := -1
	for i, carrier := range messageCarriers {
		if carrier.pattern.MatchString(command) {
			index = i
			label = carrier.label
			break
		}
	}
	if index < 0 {
		return "", "", false
	}
	parts := []string{}
	for _, match := range messageFlag.FindAllStringSubmatch(command, -1) {
		value := match[1]
		if value == "" {
			value = match[2]
		}
		if value != "" {
			parts = append(parts, value)
		}
	}
	parts = append(parts, heredocBodies(command)...)
	if len(parts) == 0 {
		return "", "", false
	}
	return strings.Join(parts, "\n\n"), label, true
}

