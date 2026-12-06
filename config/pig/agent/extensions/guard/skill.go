package guard

// Skill gate, the Go side of pi's skills/skill-guard extension.
//
// A skill that owns files or commands declares them in its own frontmatter:
//
//	metadata:
//	  auto-load:
//	    globs: ["**/*.go"]
//	    commands: ["mise"]
//
// The guard blocks the first edit or write to a matching file, and the first
// bash command matching one of the skill's patterns, until that skill's SKILL.md
// has been read or the skill was force-loaded with /skill:<name>. After
// skillMaxBlocks refusals for one skill it steps aside and says so, rather than
// looping.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	sdk "github.com/MichaelKinsy/PiG/extensions/sdk"
)

// skillMaxBlocks lets a target through after this many refusals.
const skillMaxBlocks = 2

var defaultSkillTools = []string{"edit", "write"}

// skillRouter is one skill's claim on files and commands.
type skillRouter struct {
	name     string
	filePath string
	baseDir  string
	globs    []*regexp.Regexp
	commands []string
	tools    map[string]bool
}

// skillTarget is the call a router has something to say about.
type skillTarget struct {
	router int
	what   string
}

type skillGuard struct {
	routers   []*skillRouter
	signature string
	loaded    map[string]bool
	blocks    map[string]int
}

func newSkillGuard() *skillGuard {
	return &skillGuard{loaded: map[string]bool{}, blocks: map[string]int{}}
}

func (g *skillGuard) reset() {
	g.loaded = map[string]bool{}
	g.blocks = map[string]int{}
}

// autoLoadFile is the part of a skill's frontmatter the guard reads.
type autoLoadFile struct {
	Metadata struct {
		AutoLoad struct {
			Globs    []string `json:"globs"`
			Commands []string `json:"commands"`
			Tools    []string `json:"tools"`
		} `json:"auto-load"`
	} `json:"metadata"`
}

func (g *skillGuard) onBeforeAgentStart(ctx sdk.Context, _ map[string]any) (any, error) {
	options, err := ctx.GetSystemPromptOptions()
	if err != nil {
		return nil, nil
	}
	g.refresh(ctx, options.Skills)
	return nil, nil
}

// refresh reloads the declarations when the installed skill set changes.
func (g *skillGuard) refresh(ctx sdk.Context, skills []sdk.SystemPromptSkill) {
	paths := make([]string, 0, len(skills))
	for _, skill := range skills {
		paths = append(paths, skill.FilePath)
	}
	signature := strings.Join(paths, "\n")
	if signature == g.signature {
		return
	}
	g.signature = signature
	g.routers = loadRouters(ctx, skills)
	g.reset()
}

func loadRouters(ctx sdk.Context, skills []sdk.SystemPromptSkill) []*skillRouter {
	routers := make([]*skillRouter, 0, len(skills))
	for _, skill := range skills {
		router, ok := loadRouter(ctx, skill)
		if ok {
			routers = append(routers, router)
		}
	}
	return routers
}

func loadRouter(ctx sdk.Context, skill sdk.SystemPromptSkill) (*skillRouter, bool) {
	content, err := os.ReadFile(skill.FilePath)
	if err != nil {
		return nil, false
	}
	parsed, err := ctx.ParseFrontmatter(string(content))
	if err != nil {
		return nil, false
	}
	var declared autoLoadFile
	if err := json.Unmarshal(parsed.Frontmatter, &declared); err != nil {
		return nil, false
	}
	auto := declared.Metadata.AutoLoad
	if len(auto.Globs) == 0 && len(auto.Commands) == 0 {
		return nil, false
	}
	tools := auto.Tools
	if len(tools) == 0 {
		tools = defaultSkillTools
	}
	router := &skillRouter{
		name:     skill.Name,
		filePath: skill.FilePath,
		baseDir:  skill.BaseDir,
		globs:    compileGlobs(auto.Globs),
		commands: auto.Commands,
		tools:    map[string]bool{},
	}
	for _, tool := range tools {
		router.tools[tool] = true
	}
	return router, true
}

// compileGlobs turns `**`, `*` and `?` patterns into matchers.
func compileGlobs(globs []string) []*regexp.Regexp {
	compiled := make([]*regexp.Regexp, 0, len(globs))
	for _, glob := range globs {
		if match, err := regexp.Compile(globPattern(glob)); err == nil {
			compiled = append(compiled, match)
		}
	}
	return compiled
}

// globPattern rewrites a glob as an anchored regular expression.
func globPattern(glob string) string {
	var out strings.Builder
	out.WriteString("^")
	for index := 0; index < len(glob); index++ {
		ch := glob[index]
		rest := glob[index+1:]
		switch {
		case ch == '*' && strings.HasPrefix(rest, "*/"):
			out.WriteString("(?:.*/)?")
			index += 2
		case ch == '*':
			out.WriteString(".*")
		case ch == '?':
			out.WriteString("[^/]")
		default:
			out.WriteString(regexp.QuoteMeta(string(ch)))
		}
	}
	out.WriteString("$")
	return out.String()
}

// onInput records an explicit /skill:<name> load.
func (g *skillGuard) onInput(_ sdk.Context, data map[string]any) (any, error) {
	text, _ := data["text"].(string)
	fields := strings.Fields(text)
	if len(fields) == 0 {
		return nil, nil
	}
	if name, ok := strings.CutPrefix(fields[0], "/skill:"); ok && name != "" {
		g.loaded[name] = true
	}
	return nil, nil
}

func (g *skillGuard) onToolCall(ctx sdk.Context, event map[string]any) (any, error) {
	if len(g.routers) == 0 {
		return nil, nil
	}
	target, ok := g.target(ctx, event)
	if !ok || g.loaded[g.routers[target.router].name] {
		return nil, nil
	}
	refusal, blocked := g.refuse(ctx, target)
	if !blocked {
		return nil, nil
	}
	return refusal, nil
}

// target records a load and names the router a call needs, if one does.
func (g *skillGuard) target(ctx sdk.Context, event map[string]any) (skillTarget, bool) {
	toolName, _ := event["toolName"].(string)
	input, _ := event["input"].(map[string]any)
	path := stringField(input, "path")
	switch toolName {
	case "read":
		g.markRead(path, ctx.Cwd())
		return skillTarget{}, false
	case "bash":
		return g.commandTarget(stringField(input, "command"), ctx.Cwd())
	case "edit", "write":
		return g.fileTarget(toolName, path, ctx.Cwd())
	}
	return skillTarget{}, false
}

func (g *skillGuard) markRead(path, cwd string) {
	absolute := resolvePath(path, cwd)
	for _, router := range g.routers {
		if router.filePath == absolute {
			g.loaded[router.name] = true
		}
	}
}

func (g *skillGuard) commandTarget(command, cwd string) (skillTarget, bool) {
	for _, router := range g.routers {
		if namesSkill(command, router) {
			g.loaded[router.name] = true
		}
	}
	for index, router := range g.routers {
		if pattern, owned := ownedBy(router.commands, command, cwd); owned {
			return skillTarget{router: index, what: "running " + pattern}, true
		}
	}
	return skillTarget{}, false
}

func (g *skillGuard) fileTarget(tool, path, cwd string) (skillTarget, bool) {
	absolute := resolvePath(path, cwd)
	relative, err := filepath.Rel(cwd, absolute)
	if err != nil || strings.HasPrefix(relative, "..") || filepath.IsAbs(relative) {
		return skillTarget{}, false
	}
	for index, router := range g.routers {
		if isInside(router.baseDir, absolute) || !router.tools[tool] {
			continue
		}
		if matchesGlobs(router.globs, relative) {
			return skillTarget{router: index, what: "editing " + relative}, true
		}
	}
	return skillTarget{}, false
}

// refuse blocks the call until the same skill has been refused skillMaxBlocks times.
func (g *skillGuard) refuse(ctx sdk.Context, target skillTarget) (map[string]any, bool) {
	router := g.routers[target.router]
	if g.blocks[router.name] >= skillMaxBlocks {
		if ctx.HasUI() {
			ctx.Notify("guard let "+target.what+" through without "+router.name, "warning")
		}
		return nil, false
	}
	g.blocks[router.name]++
	return map[string]any{
		"block": true,
		"reason": "Load the " + router.name + " skill before " + target.what + ". " +
			"Read " + router.filePath + " first; it routes to the skills this change needs.",
	}, true
}

func matchesGlobs(globs []*regexp.Regexp, path string) bool {
	for _, glob := range globs {
		if glob.MatchString(path) {
			return true
		}
	}
	return false
}

func namesSkill(command string, router *skillRouter) bool {
	return strings.Contains(command, router.filePath) ||
		strings.Contains(command, "/skills/"+router.name+"/SKILL.md")
}

func isInside(parent, child string) bool {
	relative, err := filepath.Rel(parent, child)
	return err == nil && relative != "" && !strings.HasPrefix(relative, "..")
}

func resolvePath(path, cwd string) string {
	if path == "" {
		return ""
	}
	if filepath.IsAbs(path) {
		return filepath.Clean(path)
	}
	return filepath.Join(cwd, path)
}
