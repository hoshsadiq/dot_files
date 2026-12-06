package herdr

// Reports this session to herdr so the agent dashboard lists it, the same way
// herdr's own pi integration does: a JSON line per report over the socket herdr
// exports. Without it a pig pane is invisible to `herdr agent list`.

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	sdk "github.com/MichaelKinsy/PiG/extensions/sdk"
)

const (
	// source labels the reports as pig's own, and agent is the name herdr draws
	// in its dashboard. herdr stores whatever a report names, so pig panes show
	// as pig rather than inheriting pi's label.
	source     = "herdr:pig"
	agentLabel = "pig"

	blockedEvent = "herdr:blocked"
)

// request is one report on the wire.
type request struct {
	ID     string         `json:"id"`
	Method string         `json:"method"`
	Params map[string]any `json:"params"`
}

// reporter owns the socket writes and the sequence numbers that order them.
type reporter struct {
	socket string
	pane   string
	seq    atomic.Int64

	mu       sync.Mutex
	inFlight bool
	queued   *pending
}

type pending struct {
	state   string
	message string
	seq     int64
}

// newReporter returns nil when herdr is not running this session.
func newReporter() *reporter {
	if os.Getenv("HERDR_ENV") != "1" {
		return nil
	}
	socket, pane := os.Getenv("HERDR_SOCKET_PATH"), os.Getenv("HERDR_PANE_ID")
	if socket == "" || pane == "" {
		return nil
	}
	r := &reporter{socket: socket, pane: pane}
	r.seq.Store(time.Now().UnixMicro())
	return r
}

func (r *reporter) nextSeq() int64 { return r.seq.Add(1) }

// send writes one request. The short deadline is retried once, because herdr
// may be restarting its listener under a live session.
func (r *reporter) send(method string, params map[string]any) bool {
	payload, err := json.Marshal(request{
		ID:     fmt.Sprintf("%s:%d", source, time.Now().UnixNano()),
		Method: method,
		Params: params,
	})
	if err != nil {
		return false
	}
	line := append(payload, '\n')
	for _, budget := range []time.Duration{500 * time.Millisecond, 1500 * time.Millisecond} {
		if r.attempt(line, budget) {
			return true
		}
	}
	return false
}

func (r *reporter) attempt(line []byte, budget time.Duration) bool {
	conn, err := net.DialTimeout("unix", r.socket, budget)
	if err != nil {
		return false
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(budget))
	if _, err := conn.Write(line); err != nil {
		return false
	}
	buffer := make([]byte, 1)
	_, _ = conn.Read(buffer)
	return true
}

// reportSession tells herdr where this session's transcript lives, which is
// what `wt resume` and the dashboard read back.
func (r *reporter) reportSession(ctx sdk.Context, reason string) {
	params := map[string]any{
		"pane_id": r.pane,
		"source":  source,
		"agent":   agentLabel,
		"seq":     r.nextSeq(),
	}
	if reason != "" {
		params["session_start_source"] = reason
	}
	if file, err := ctx.SessionManager().GetSessionFile(); err == nil && file != nil && *file != "" {
		params["agent_session_path"] = absolute(*file)
	} else if id, err := ctx.SessionManager().GetSessionID(); err == nil && id != "" {
		params["agent_session_id"] = id
	} else {
		return
	}
	r.send("pane.report_agent_session", params)
}

// queueState publishes one state, collapsing repeats so a burst of tool calls
// sends only the changes.
func (r *reporter) queueState(state, message string) {
	r.mu.Lock()
	r.queued = &pending{state: state, message: message, seq: r.nextSeq()}
	start := !r.inFlight
	if start {
		r.inFlight = true
	}
	r.mu.Unlock()
	if start {
		go r.drain()
	}
}

func (r *reporter) drain() {
	for {
		r.mu.Lock()
		next := r.queued
		r.queued = nil
		if next == nil {
			r.inFlight = false
			r.mu.Unlock()
			return
		}
		r.mu.Unlock()
		params := map[string]any{
			"pane_id": r.pane,
			"source":  source,
			"agent":   agentLabel,
			"state":   next.state,
			"seq":     next.seq,
		}
		if next.message != "" {
			params["message"] = next.message
		}
		r.send("pane.report_agent", params)
	}
}

// state tracks what herdr should show: blocked outranks working, working
// outranks idle.
type state struct {
	reporter *reporter
	root     bool

	active       bool
	blocked      int
	blockedLabel string
	last         string
	lastMessage  string
}

func (s *state) desired() (string, string) {
	switch {
	case s.blocked > 0:
		return "blocked", s.blockedLabel
	case s.active:
		return "working", ""
	}
	return "idle", ""
}

func (s *state) publish(force bool) {
	next, message := s.desired()
	if !force && next == s.last && message == s.lastMessage {
		return
	}
	s.last, s.lastMessage = next, message
	s.reporter.queueState(next, message)
}

func (s *state) onBlocked(data map[string]any) {
	if !s.root {
		return
	}
	active, _ := data["active"].(bool)
	if !active {
		s.blocked = max(0, s.blocked-1)
		if s.blocked == 0 {
			s.blockedLabel = ""
		}
		s.publish(false)
		return
	}
	label, _ := data["label"].(string)
	s.blocked++
	s.blockedLabel = label
	s.publish(false)
}

// absolute keeps a relative transcript path usable from another process.
func absolute(path string) string {
	if filepath.IsAbs(path) {
		return path
	}
	resolved, err := filepath.Abs(path)
	if err != nil {
		return path
	}
	return resolved
}

func Extension() *sdk.Extension {
	e := sdk.New("herdr")
	r := newReporter()
	if r == nil {
		return e
	}
	s := &state{reporter: r}

	e.OnEvent(sdk.EventSessionStart, func(ctx sdk.Context, data map[string]any) (any, error) {
		// Headless modes have no pane for herdr to draw.
		if ctx.Mode() != "tui" {
			return nil, nil
		}
		s.root = true
		reason, _ := data["reason"].(string)
		r.reportSession(ctx, reason)
		if idle, err := ctx.IsIdle(); err == nil {
			s.active = !idle
		}
		s.publish(true)
		return nil, nil
	})

	e.OnEvent(sdk.EventAgentStart, func(ctx sdk.Context, _ map[string]any) (any, error) {
		if !s.root {
			return nil, nil
		}
		r.reportSession(ctx, "")
		s.active = true
		s.publish(false)
		return nil, nil
	})

	e.OnEvent(sdk.EventAgentSettled, func(ctx sdk.Context, _ map[string]any) (any, error) {
		if !s.root {
			return nil, nil
		}
		if idle, err := ctx.IsIdle(); err != nil || !idle {
			return nil, nil
		}
		s.active = false
		s.publish(false)
		return nil, nil
	})

	e.OnEvent(blockedEvent, func(_ sdk.Context, data map[string]any) (any, error) {
		s.onBlocked(data)
		return nil, nil
	})

	return e
}
