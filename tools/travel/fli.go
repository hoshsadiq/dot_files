package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
)

// datePrice is one row of fli's date grid: the cheapest fare for a departure
// date and the trip length that price assumes.
type datePrice struct {
	Currency      string  `json:"currency"`
	DepartureDate string  `json:"departure_date"`
	ReturnDate    string  `json:"return_date"`
	Price         float64 `json:"price"`
}

type dateGrid struct {
	Success bool        `json:"success"`
	Dates   []datePrice `json:"dates"`
}

func runFli(args []string) ([]byte, error) {
	var stdout, stderr bytes.Buffer
	cmd := exec.Command("fli", args...)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		tail := lastLines(stderr.String(), 3)
		if tail == "" {
			tail = lastLines(stdout.String(), 3)
		}
		return nil, fmt.Errorf("fli %s failed: %w\n%s", strings.Join(args, " "), err, tail)
	}
	return stdout.Bytes(), nil
}

// cheapestDate asks fli for the whole window at one trip length and returns the
// cheapest departure in it. One call per (destination, length) pair.
func cheapestDate(origin, destination string, trip Trip, days int) (*datePrice, error) {
	out, err := runFli([]string{
		"dates", origin, destination,
		"--from", trip.From,
		"--to", trip.To,
		"--duration", fmt.Sprint(days),
		"--round",
		"--class", trip.Cabin,
		"--currency", trip.Currency,
		"--format", "json",
	})
	if err != nil {
		return nil, err
	}
	var grid dateGrid
	if err := json.Unmarshal(out, &grid); err != nil {
		return nil, fmt.Errorf("fli returned unreadable JSON: %w", err)
	}
	return minOf(grid.Dates), nil
}

func minOf(rows []datePrice) *datePrice {
	var best *datePrice
	for i := range rows {
		if rows[i].Price <= 0 {
			continue
		}
		if best == nil || rows[i].Price < best.Price {
			best = &rows[i]
		}
	}
	return best
}

func lastLines(text string, count int) string {
	lines := strings.Split(strings.TrimRight(text, "\n"), "\n")
	if len(lines) > count {
		lines = lines[len(lines)-count:]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}
