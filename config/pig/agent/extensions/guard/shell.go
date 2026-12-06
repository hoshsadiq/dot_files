package guard

// Shell command walker, the Go side of skills/skill-guard/shell.ts.
//
// A guard that only reads the first word of a bash command is bypassed by
// `bash -c 'mise x'`, `sudo env mise x`, `xargs mise x` or `$(mise x)`. This
// walker turns one command string into every simple command it would run:
// quote-aware splitting at top level, command substitutions, wrapper prefixes,
// `-c` interpreters, literal `eval`, literal variables and script files.
//
// Out of reach, and deliberately so: a command whose name comes from a variable
// set outside the tool call, and a program that shells out on its own.

import (
	"os"
	"path/filepath"
	"strings"
)

const maxShellDepth = 4

// interpreters whose `-c` argument is a command string.
var interpreters = map[string]bool{
	"sh": true, "bash": true, "zsh": true, "dash": true, "ksh": true, "fish": true,
}

// front ends that run the words after them.
var shellPrefixes = map[string]bool{
	"sudo": true, "doas": true, "env": true, "command": true, "exec": true,
	"time": true, "nohup": true, "xargs": true, "builtin": true,
}

// wrapper options that consume the word after them.
var optionValues = map[string]bool{
	"-u": true, "-g": true, "-C": true, "-n": true, "-I": true,
	"-P": true, "-L": true, "-s": true, "-d": true, "-p": true,
}

// shellChar is one rune with the quoting state that decides how to read it.
type shellChar struct {
	ch         rune
	index      int
	active     bool // outside quotes and not escaped, so syntax rather than data
	quote      bool // opens or closes a quoted run, so not part of the word
	expandable bool // a `$` here starts a variable
	literal    bool // belongs to the word text: everything but a quote or the backslash
}

// shellChars reports the quoting state of every rune in text.
func shellChars(text string) []shellChar {
	runes := []rune(text)
	out := make([]shellChar, 0, len(runes))
	quote := rune(0)
	escaped := false
	for index, ch := range runes {
		if escaped {
			escaped = false
			out = append(out, shellChar{ch: ch, index: index, literal: true})
			continue
		}
		if ch == '\\' && quote != '\'' {
			escaped = true
			out = append(out, shellChar{ch: ch, index: index})
			continue
		}
		next := toggleQuote(quote, ch)
		isQuote := next != quote
		out = append(out, shellChar{
			ch:         ch,
			index:      index,
			active:     quote == 0 && !isQuote,
			quote:      isQuote,
			expandable: !isQuote && quote != '\'',
			literal:    !isQuote,
		})
		quote = next
	}
	return out
}

// toggleQuote applies one quote character, leaving other characters alone.
func toggleQuote(quote, ch rune) rune {
	if ch == '\'' && quote != '"' {
		if quote == '\'' {
			return 0
		}
		return '\''
	}
	if ch == '"' && quote != '\'' {
		if quote == '"' {
			return 0
		}
		return '"'
	}
	return quote
}

// walkShell returns every simple command in text, as argv slices with quotes
// removed and known variables expanded.
func walkShell(text, cwd string) [][]string {
	return walk(text, assignments(text), cwd, 0)
}

func walk(text string, variables map[string]string, cwd string, depth int) [][]string {
	if depth > maxShellDepth {
		return nil
	}
	var found [][]string
	for _, segment := range splitTopLevel(text) {
		for _, body := range substitutions(segment) {
			found = append(found, walk(body, variables, cwd, depth+1)...)
		}
		argv := shellFields(segment, variables)
		if len(argv) > 0 {
			found = append(found, unwrap(argv, variables, cwd, depth)...)
		}
	}
	return found
}

// splitTopLevel splits at top-level operators, honouring quotes and escapes.
func splitTopLevel(text string) []string {
	source := []rune(stripComments(text))
	parts := []string{}
	current := []rune{}
	discard := 0
	for _, item := range shellChars(string(source)) {
		if discard > 0 {
			discard--
			continue
		}
		width := 0
		if item.active && !item.quote {
			width = operatorWidth(source, item.index)
		}
		if width == 0 {
			current = append(current, item.ch)
			continue
		}
		parts = append(parts, string(current))
		current = nil
		discard = width - 1
	}
	parts = append(parts, string(current))
	return trimmed(parts)
}

func trimmed(parts []string) []string {
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

// stripComments removes `#` comments that start a word, leaving quoted hashes.
func stripComments(text string) string {
	var out strings.Builder
	comment := false
	for _, item := range shellChars(text) {
		if comment {
			if item.ch != '\n' {
				continue
			}
			comment = false
		}
		if item.active && !item.quote && item.ch == '#' && atWordStart(out.String()) {
			comment = true
			continue
		}
		out.WriteRune(item.ch)
	}
	return out.String()
}

// atWordStart reports whether a `#` here opens a comment rather than sits in a word.
func atWordStart(current string) bool {
	if current == "" {
		return true
	}
	return strings.ContainsRune(" \t\n;|&()", rune(current[len(current)-1]))
}

// operatorWidth is 2 for `&&` and `||`, 1 for a single separator, 0 otherwise.
func operatorWidth(text []rune, index int) int {
	if index+1 < len(text) {
		pair := string(text[index : index+2])
		if pair == "&&" || pair == "||" {
			return 2
		}
	}
	if strings.ContainsRune(";\n|&()", text[index]) {
		return 1
	}
	return 0
}

// substitutions returns the bodies of `$( ... )` and backtick substitutions.
func substitutions(segment string) []string {
	runes := []rune(segment)
	bodies := []string{}
	for _, item := range shellChars(segment) {
		if !item.active {
			continue
		}
		if item.ch == '$' && item.index+1 < len(runes) && runes[item.index+1] == '(' {
			if end := closingParen(runes, item.index+1); end > 0 {
				bodies = append(bodies, string(runes[item.index+2:end]))
			}
			continue
		}
		if item.ch != '`' {
			continue
		}
		if end := indexRune(runes, '`', item.index+1); end > 0 {
			bodies = append(bodies, string(runes[item.index+1:end]))
		}
	}
	return bodies
}

func indexRune(runes []rune, want rune, from int) int {
	for index := from; index < len(runes); index++ {
		if runes[index] == want {
			return index
		}
	}
	return -1
}

// closingParen is the index of the paren closing the one at open, or -1.
func closingParen(text []rune, open int) int {
	level := 0
	for _, item := range shellChars(string(text)) {
		if item.index < open || !item.active {
			continue
		}
		switch item.ch {
		case '(':
			level++
		case ')':
			level--
		}
		if level == 0 {
			return item.index
		}
	}
	return -1
}

// wordList accumulates words between unquoted separators.
type wordList struct {
	done    []string
	current strings.Builder
	started bool
}

func (w *wordList) add(text string)   { w.current.WriteString(text); w.started = true }
func (w *wordList) touch()            { w.started = true }

func (w *wordList) breakWord() {
	if w.started {
		w.done = append(w.done, w.current.String())
	}
	w.current.Reset()
	w.started = false
}

func (w *wordList) result() []string {
	w.breakWord()
	return w.done
}

// shellFields splits one segment into words, removing quotes and expanding
// known variables.
func shellFields(segment string, variables map[string]string) []string {
	words := &wordList{}
	discard := 0
	for _, item := range shellChars(segment) {
		if discard > 0 {
			discard--
			continue
		}
		if value, end, ok := variableAt(segment, item, variables); ok {
			words.add(value)
			discard = end - item.index
			continue
		}
		if !item.quote && item.active && strings.ContainsRune(" \t\n", item.ch) {
			words.breakWord()
			continue
		}
		if item.literal {
			words.add(string(item.ch))
			continue
		}
		if item.quote {
			words.touch()
		}
	}
	return words.result()
}

// variableAt resolves the variable a `$` starts here, when it starts one.
func variableAt(text string, item shellChar, variables map[string]string) (string, int, bool) {
	if !item.expandable || item.ch != '$' {
		return "", 0, false
	}
	value, end, ok := readVariable([]rune(text), item.index, variables)
	return value, end, ok
}

// readVariable resolves $NAME, ${NAME} and ${NAME:-default} from known assignments.
func readVariable(text []rune, start int, variables map[string]string) (string, int, bool) {
	if start+1 >= len(text) {
		return "", 0, false
	}
	if text[start+1] == '{' {
		return bracedVariable(text, start, variables)
	}
	end := start + 1
	for end < len(text) && isNameRune(text[end], end == start+1) {
		end++
	}
	if end == start+1 {
		return "", 0, false
	}
	name := string(text[start+1 : end])
	if value, ok := variables[name]; ok {
		return value, end - 1, true
	}
	return string(text[start : end]), end - 1, true
}

func bracedVariable(text []rune, start int, variables map[string]string) (string, int, bool) {
	close := indexRune(text, '}', start+2)
	if close < 0 {
		return "", 0, false
	}
	expression := string(text[start+2 : close])
	name, fallback, hasFallback := strings.Cut(expression, ":-")
	if value, ok := variables[name]; ok {
		return value, close, true
	}
	if hasFallback {
		return fallback, close, true
	}
	return string(text[start : close+1]), close, true
}

func isNameRune(ch rune, first bool) bool {
	if ch == '_' || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') {
		return true
	}
	return !first && ch >= '0' && ch <= '9'
}

// assignments collects literal NAME=value pairs anywhere in the command.
func assignments(text string) map[string]string {
	variables := map[string]string{}
	runes := []rune(text)
	for index := 0; index < len(runes); index++ {
		if index > 0 && !strings.ContainsRune(" \t\n;|&(", runes[index-1]) {
			continue
		}
		name, value, end, ok := assignmentAt(runes, index)
		if !ok {
			continue
		}
		variables[name] = value
		index = end - 1
	}
	return variables
}

// nameEnd is where the NAME of a NAME=value word ends, with its `=` at that index.
func nameEnd(runes []rune, start int) (int, bool) {
	end := start
	for end < len(runes) && isNameRune(runes[end], end == start) {
		end++
	}
	if end == start || end >= len(runes) || runes[end] != '=' {
		return 0, false
	}
	return end, true
}

func assignmentAt(runes []rune, start int) (string, string, int, bool) {
	end, ok := nameEnd(runes, start)
	if !ok {
		return "", "", 0, false
	}
	name := string(runes[start:end])
	valueStart := end + 1
	if valueStart < len(runes) && (runes[valueStart] == '"' || runes[valueStart] == '\'') {
		value, next, ok := quotedValue(runes, valueStart)
		return name, value, next, ok
	}
	valueEnd := valueStart
	for valueEnd < len(runes) && !strings.ContainsRune(" \t\n;&|()", runes[valueEnd]) {
		valueEnd++
	}
	return name, string(runes[valueStart:valueEnd]), valueEnd, true
}

// quotedValue reads a quoted assignment value starting at the quote.
func quotedValue(runes []rune, start int) (string, int, bool) {
	close := indexRune(runes, runes[start], start+1)
	if close < 0 {
		return "", 0, false
	}
	return string(runes[start+1 : close]), close + 1, true
}

// unwrap follows whatever command the argument list really runs.
func unwrap(argv []string, variables map[string]string, cwd string, depth int) [][]string {
	if depth > maxShellDepth {
		return [][]string{argv}
	}
	bare := withoutAssignments(argv)
	if carried, ok := carriedText(bare, cwd); ok {
		return walk(carried, variables, cwd, depth+1)
	}
	if inner, ok := afterWrapper(bare); ok {
		return unwrap(inner, variables, cwd, depth+1)
	}
	return [][]string{bare}
}

// withoutAssignments drops leading NAME=value words.
func withoutAssignments(argv []string) []string {
	index := 0
	for index < len(argv) && isAssignment(argv[index]) {
		index++
	}
	return argv[index:]
}

func isAssignment(word string) bool {
	runes := []rune(word)
	for index, ch := range runes {
		if ch == '=' {
			return index > 0
		}
		if !isNameRune(ch, index == 0) {
			return false
		}
	}
	return false
}

// afterWrapper is the command a prefix word runs, so `sudo env mise x` yields `mise x`.
func afterWrapper(argv []string) ([]string, bool) {
	if len(argv) == 0 || !shellPrefixes[baseName(argv[0])] {
		return nil, false
	}
	rest := afterOptions(argv, baseName(argv[0]))
	if len(rest) == 0 || len(rest) == len(argv) {
		return nil, false
	}
	return rest, true
}

// carriedText is the command string an interpreter or `eval` carries, if any.
func carriedText(argv []string, cwd string) (string, bool) {
	if len(argv) == 0 {
		return "", false
	}
	name := baseName(argv[0])
	if name == "eval" {
		return strings.Join(argv[1:], " "), len(argv) > 1
	}
	if !interpreters[name] {
		return "", false
	}
	for index, word := range argv {
		if index > 0 && inlineFlag(word) && index+1 < len(argv) {
			return argv[index+1], true
		}
	}
	for _, word := range argv[1:] {
		if strings.HasPrefix(word, "-") {
			continue
		}
		return readScript(word, cwd)
	}
	return "", false
}

// inlineFlag matches -c, --command and combined short flags like -ec.
func inlineFlag(word string) bool {
	if word == "--command" {
		return true
	}
	if !strings.HasPrefix(word, "-") || strings.HasPrefix(word, "--") {
		return false
	}
	return strings.HasSuffix(word, "c")
}

// afterOptions skips a wrapper's own options: `sudo -u root cmd` lands on `cmd`.
func afterOptions(argv []string, name string) []string {
	index := 1
	for index < len(argv) {
		word := argv[index]
		if name == "env" && isAssignment(word) {
			index++
			continue
		}
		if !strings.HasPrefix(word, "-") || word == "-" {
			break
		}
		if optionValues[word] {
			index += 2
			continue
		}
		index++
	}
	if index > len(argv) {
		return nil
	}
	return argv[index:]
}

func baseName(path string) string {
	return filepath.Base(path)
}

func readScript(script, cwd string) (string, bool) {
	candidates := []string{script}
	if cwd != "" && !filepath.IsAbs(script) {
		candidates = append([]string{filepath.Join(cwd, script)}, candidates...)
	}
	for _, candidate := range candidates {
		if content, err := os.ReadFile(candidate); err == nil {
			return string(content), true
		}
	}
	return "", false
}

// matchesCommand reports whether a pattern owns argv. The pattern is a command
// word followed by the literal arguments that must come right after it: `mise`
// matches `mise run x` and `/usr/bin/mise ls`, `mise run` matches only the second.
func matchesCommand(pattern string, argv []string) bool {
	want := strings.Fields(pattern)
	if len(want) == 0 || len(argv) < len(want) {
		return false
	}
	for index, word := range want {
		if index == 0 {
			if baseName(word) != baseName(argv[index]) {
				return false
			}
			continue
		}
		if word != argv[index] {
			return false
		}
	}
	return true
}

// ownedBy is the pattern that owns a command string, if one does.
func ownedBy(patterns []string, text, cwd string) (string, bool) {
	for _, argv := range walkShell(text, cwd) {
		for _, pattern := range patterns {
			if matchesCommand(pattern, argv) {
				return pattern, true
			}
		}
	}
	return "", false
}
