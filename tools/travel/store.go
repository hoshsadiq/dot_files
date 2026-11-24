package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"
)

// Observation is one priced scan of a destination. It keeps the winner only:
// storing every date in the grid would drown the baseline it exists to feed.
type Observation struct {
	TS          string  `json:"ts"`
	Source      string  `json:"source"`
	Trip        string  `json:"trip,omitempty"`
	Origin      string  `json:"origin"`
	Destination string  `json:"destination"`
	Window      string  `json:"window"`
	DaysFrom    int     `json:"days_from"`
	DaysTo      int     `json:"days_to"`
	Cabin       string  `json:"cabin"`
	Currency    string  `json:"currency"`
	BestDate    string  `json:"best_date"`
	BestDays    int     `json:"best_days"`
	Price       float64 `json:"price"`
}

// Trip is a question rather than a query: where from, which candidate
// destinations, which window, and how long for at most.
type Trip struct {
	Name         string   `json:"name"`
	Origin       string   `json:"origin"`
	Destinations []string `json:"destinations"`
	From         string   `json:"from"`
	To           string   `json:"to"`
	DaysFrom     int      `json:"days_from"`
	DaysTo       int      `json:"days_to"`
	Cabin        string   `json:"cabin"`
	Currency     string   `json:"currency"`
}

func window(t Trip) string { return t.From + ".." + t.To }

func stateDir() (string, error) {
	if dir := os.Getenv("TRAVEL_STATE_DIR"); dir != "" {
		return dir, nil
	}
	base := os.Getenv("XDG_STATE_HOME")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		base = filepath.Join(home, ".local", "state")
	}
	return filepath.Join(base, "travel"), nil
}

func statePath(name string) (string, error) {
	dir, err := stateDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, name), nil
}

func appendObservation(obs Observation) error {
	path, err := statePath("history.jsonl")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	handle, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer handle.Close()
	line, err := json.Marshal(obs)
	if err != nil {
		return err
	}
	if _, err := handle.Write(append(line, '\n')); err != nil {
		return err
	}
	return nil
}

func loadHistory() ([]Observation, error) {
	path, err := statePath("history.jsonl")
	if err != nil {
		return nil, err
	}
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()

	var out []Observation
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		var obs Observation
		if json.Unmarshal(scanner.Bytes(), &obs) == nil {
			out = append(out, obs)
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func loadTrips() (map[string]Trip, error) {
	path, err := statePath("trips.json")
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]Trip{}, nil
	}
	if err != nil {
		return nil, err
	}
	trips := map[string]Trip{}
	if err := json.Unmarshal(data, &trips); err != nil {
		return nil, err
	}
	return trips, nil
}

func saveTrips(trips map[string]Trip) error {
	path, err := statePath("trips.json")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(trips, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}

func timestamp() string { return time.Now().UTC().Format(time.RFC3339) }
