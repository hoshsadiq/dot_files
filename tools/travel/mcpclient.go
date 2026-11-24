package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// mcpClient speaks just enough of the Model Context Protocol to call a tool on a
// stateless streamable-HTTP server: initialize, then tools/call. Servers answer
// either with plain JSON or with an SSE stream carrying one data line.
type mcpClient struct {
	url  string
	http *http.Client
}

type rpcRequest struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Method  string `json:"method"`
	Params  any    `json:"params"`
}

type rpcResponse struct {
	ID     int             `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type toolResult struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	StructuredContent json.RawMessage `json:"structuredContent"`
	IsError           bool            `json:"isError"`
}

func newMCPClient(url string) *mcpClient {
	return &mcpClient{url: url, http: &http.Client{Timeout: 120 * time.Second}}
}

func (c *mcpClient) post(payload rpcRequest) (json.RawMessage, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("accept", "application/json, text/event-stream")

	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("calling %s: %w", c.url, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("%s rejected %s with %d", c.url, payload.Method, resp.StatusCode)
	}
	return decodeRPC(raw, payload.ID)
}

// decodeRPC accepts either a JSON body or an SSE stream and returns the result
// of the response matching id.
func decodeRPC(raw []byte, id int) (json.RawMessage, error) {
	for _, line := range strings.Split(string(raw), "\n") {
		payload := strings.TrimPrefix(strings.TrimSpace(line), "data:")
		if !strings.HasPrefix(strings.TrimSpace(line), "data:") {
			continue
		}
		var response rpcResponse
		if json.Unmarshal([]byte(payload), &response) != nil || response.ID != id {
			continue
		}
		if response.Error != nil {
			return nil, fmt.Errorf("%s", response.Error.Message)
		}
		return response.Result, nil
	}
	return nil, fmt.Errorf("no JSON-RPC response for id %d", id)
}

func (c *mcpClient) initialise() error {
	_, err := c.post(rpcRequest{
		JSONRPC: "2.0", ID: 1, Method: "initialize",
		Params: map[string]any{
			"protocolVersion": "2025-06-18",
			"capabilities":    map[string]any{},
			"clientInfo":      map[string]any{"name": "travel", "version": "0.1"},
		},
	})
	return err
}

// callTool initialises, invokes the tool, and returns the tool payload as JSON.
func (c *mcpClient) callTool(name string, args map[string]any) (json.RawMessage, error) {
	if err := c.initialise(); err != nil {
		return nil, err
	}
	result, err := c.post(rpcRequest{
		JSONRPC: "2.0", ID: 2, Method: "tools/call",
		Params: map[string]any{"name": name, "arguments": args},
	})
	if err != nil {
		return nil, err
	}
	var tool toolResult
	if err := json.Unmarshal(result, &tool); err != nil {
		return nil, fmt.Errorf("unreadable tool result: %w", err)
	}
	if tool.IsError {
		return nil, fmt.Errorf("%s returned an error", name)
	}
	if len(tool.StructuredContent) > 0 && string(tool.StructuredContent) != "null" {
		return tool.StructuredContent, nil
	}
	if len(tool.Content) == 0 {
		return nil, fmt.Errorf("%s returned no content", name)
	}
	return json.RawMessage(tool.Content[0].Text), nil
}
