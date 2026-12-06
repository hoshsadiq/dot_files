package guard

import (
	"path/filepath"
	"strconv"
	"strings"

	sdk "github.com/MichaelKinsy/PiG/extensions/sdk"
)

// maxBlocks lets a target through after this many refusals, so a model that
// cannot satisfy the budget is not stuck forever.
const maxBlocks = 3

func Extension() *sdk.Extension {
	e := sdk.New("guard")
	prose := &proseGuard{blocks: map[string]int{}}
	complexity := &complexityGuard{
		baseline: map[string]map[string]int{},
		warned:   map[string]int{},
		missing:  map[string]bool{},
	}
	skills := newSkillGuard()

	e.OnSessionStart(func(ctx sdk.Context, _ map[string]any) (any, error) {
		prose.reset()
		complexity.reset()
		skills.reset()
		return nil, nil
	})

	e.OnEvent(sdk.EventToolCall, prose.onToolCall)
	e.OnEvent(sdk.EventToolCall, complexity.onToolCall)
	e.OnEvent(sdk.EventToolCall, skills.onToolCall)
	e.OnEvent(sdk.EventBeforeAgentStart, skills.onBeforeAgentStart)
	e.OnEvent(sdk.EventInput, skills.onInput)
	e.OnEvent(sdk.EventToolResult, complexity.onToolResult)

	e.Command("guard", "Report which complexity tools guard can see.", func(ctx sdk.Context, _ string) error {
		ctx.Notify(strings.Join(complexityReport(), ", "), "info")
		return nil
	})

	return e
}

// complexityReport names the tool each language would use right now.
func complexityReport() []string {
	lines := []string{}
	for _, entry := range languages {
		chosen := "none"
		for _, candidate := range adapters {
			if containsString(candidate.languages, entry.id) && installed(candidate.binary) {
				chosen = candidate.binary
				break
			}
		}
		lines = append(lines, entry.id+"="+chosen)
	}
	return lines
}

// proseGuard refuses markdown, heredoc and commit-message writes that break
// the writing budget.
type proseGuard struct {
	blocks map[string]int
}

func (g *proseGuard) reset() { g.blocks = map[string]int{} }

func (g *proseGuard) onToolCall(ctx sdk.Context, event map[string]any) (any, error) {
	target, text, ok := proseCarriage(event)
	if !ok {
		return nil, nil
	}
	findings := lintMarkdown(text, Limits{})
	if len(findings) == 0 {
		return nil, nil
	}
	if g.blocks[target] >= maxBlocks {
		if ctx.HasUI() {
			ctx.Notify("guard let "+filepath.Base(target)+" through with prose findings", "warning")
		}
		return nil, nil
	}
	g.blocks[target]++
	return map[string]any{
		"block":  true,
		"reason": blockReason(target, findings),
	}, nil
}

// proseCarriage extracts the prose a tool call is about to save, as pi's
// prose-guard does: a markdown write or edit, a bash heredoc into markdown, or
// a commit / PR / MR message body.
func proseCarriage(event map[string]any) (target, text string, ok bool) {
	toolName, _ := event["toolName"].(string)
	input, _ := event["input"].(map[string]any)
	switch toolName {
	case "write", "edit":
		path := stringField(input, "path")
		if !isProseFile(path) {
			return "", "", false
		}
		if toolName == "write" {
			return path, stringField(input, "content"), true
		}
		return path, editText(input), true
	case "bash":
		command := stringField(input, "command")
		if markdown, found := bashMarkdownText(command); found {
			name := markdownToken.FindString(command)
			if name == "" {
				name = "markdown"
			}
			return name, markdown, true
		}
		message, label, found := messageText(command)
		if !found {
			return "", "", false
		}
		return label, message, true
	}
	return "", "", false
}

// editText joins the replacement text of every edit in one call.
func editText(input map[string]any) string {
	edits, _ := input["edits"].([]any)
	parts := make([]string, 0, len(edits))
	for _, entry := range edits {
		if edit, ok := entry.(map[string]any); ok {
			parts = append(parts, stringField(edit, "newText"))
		}
	}
	return strings.Join(parts, "\n\n")
}

func stringField(input map[string]any, name string) string {
	value, _ := input[name].(string)
	return value
}

// blockReason is what the model reads instead of a successful write.
func blockReason(target string, findings []proseFinding) string {
	lines := make([]string, 0, len(findings))
	for i, finding := range findings {
		if i == 8 {
			break
		}
		line := "- " + finding.Rule
		if finding.Text != "" {
			line += ": " + finding.Text
		}
		lines = append(lines, line)
	}
	return "prose-guard found " + strconv.Itoa(len(findings)) + " issue(s) in the " + target + " you are writing:\n" +
		strings.Join(lines, "\n") + "\n" +
		"Rewrite to fit the writing budget, then retry."
}

// complexityGuard reports a function a write or edit pushed over the limit.
type complexityGuard struct {
	baseline map[string]map[string]int
	warned   map[string]int
	missing  map[string]bool
}

func (g *complexityGuard) reset() {
	g.baseline = map[string]map[string]int{}
	g.warned = map[string]int{}
	g.missing = map[string]bool{}
}

// onToolCall records the complexity before the write, so existing debt in a
// file is not reported as this edit's doing.
func (g *complexityGuard) onToolCall(ctx sdk.Context, event map[string]any) (any, error) {
	toolName, _ := event["toolName"].(string)
	if toolName != "write" && toolName != "edit" {
		return nil, nil
	}
	before := map[string]int{}
	if _, functions := measureFile(targetPath(ctx, event)); functions != nil {
		for _, function := range functions {
			before[function.Name] = function.Value
		}
	}
	id, _ := event["toolCallId"].(string)
	g.baseline[id] = before
	return nil, nil
}

func (g *complexityGuard) onToolResult(ctx sdk.Context, event map[string]any) (any, error) {
	toolName, _ := event["toolName"].(string)
	if toolName != "write" && toolName != "edit" {
		return nil, nil
	}
	if isError, _ := event["isError"].(bool); isError {
		return nil, nil
	}
	path := targetPath(ctx, event)
	if languageFor(path) == "" {
		return nil, nil
	}
	tool, functions := measureFile(path)
	if tool == "" {
		g.noticeMissing(ctx, path)
		return nil, nil
	}
	id, _ := event["toolCallId"].(string)
	messages := g.newFindings(path, tool, functions, g.baseline[id])
	if len(messages) == 0 {
		return nil, nil
	}
	return map[string]any{
		"content": append(contentBlocks(event), map[string]any{
			"type": "text",
			"text": complexityWarning(tool, messages),
		}),
		"structuredContent": event["structuredContent"],
	}, nil
}

// newFindings keeps the functions this edit made worse, skipping any the guard
// already reported at the same complexity.
func (g *complexityGuard) newFindings(path, tool string, functions []measurement, before map[string]int) []string {
	messages := []string{}
	for _, function := range functions {
		if function.Value <= defaultComplexityMax {
			continue
		}
		was, seen := before[function.Name]
		if seen && was >= function.Value {
			continue
		}
		key := path + ":" + function.Name
		if g.warned[key] >= function.Value {
			continue
		}
		g.warned[key] = function.Value
		grew := "new"
		if seen {
			grew = "up from " + strconv.Itoa(was)
		}
		messages = append(messages, function.Name+" at line "+strconv.Itoa(function.Line)+
			" is complexity "+strconv.Itoa(function.Value)+" (limit "+strconv.Itoa(defaultComplexityMax)+"), "+grew+".")
	}
	return messages
}

func (g *complexityGuard) noticeMissing(ctx sdk.Context, path string) {
	lang := languageFor(path)
	if g.missing[lang] || !ctx.HasUI() {
		return
	}
	g.missing[lang] = true
	ctx.Notify("guard has no complexity tool for "+lang+". Install one of: "+
		strings.Join(toolsFor(path), ", ")+".", "warning")
}

func complexityWarning(tool string, messages []string) string {
	lines := make([]string, 0, len(messages))
	for _, message := range messages {
		lines = append(lines, "- "+message)
	}
	return "complexity-guard (" + tool + "): this edit added complexity that needs simplifying.\n" +
		strings.Join(lines, "\n") + "\n" +
		"Split each function: extract branch groups into named functions, and replace nested conditionals with early returns."
}

// contentBlocks copies the result content so the warning can be appended.
func contentBlocks(event map[string]any) []any {
	blocks := []any{}
	if existing, ok := event["content"].([]any); ok {
		blocks = append(blocks, existing...)
	}
	return blocks
}

// targetPath resolves the path a write or edit names against the session cwd.
func targetPath(ctx sdk.Context, event map[string]any) string {
	input, _ := event["input"].(map[string]any)
	path := stringField(input, "path")
	if path == "" {
		return ""
	}
	if filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(ctx.Cwd(), path)
}
