package main

import (
	"fmt"
	"os"
	"os/exec"
	"sort"
	"strings"
)

// briefing renders the state a fresh session needs: the trips in play and what
// each destination last cost, so continuing does not start from an empty prompt.
func briefing(trips []Trip, all []Observation) string {
	var out strings.Builder
	out.WriteString("Travel check-in. Continue the trip research from this state.\n")
	if len(trips) == 0 {
		out.WriteString("\nNo trips are defined yet.\n")
		return out.String()
	}
	for _, trip := range trips {
		fmt.Fprintf(&out, "\n%s: %s -> %s, %s to %s, %d-%d days, %s %s\n",
			trip.Name, trip.Origin, joinDests(trip.Destinations), trip.From, trip.To,
			trip.DaysFrom, trip.DaysTo, trip.Cabin, trip.Currency)
		latest := latestPerDestination(trip, all)
		keys := make([]string, 0, len(latest))
		for destination := range latest {
			keys = append(keys, destination)
		}
		sort.Strings(keys)
		for _, destination := range keys {
			obs := latest[destination]
			fmt.Fprintf(&out, "  %s %s %.0f %s (%d days, seen %s)\n",
				obs.Destination, obs.Currency, obs.Price, obs.BestDate, obs.BestDays, obs.TS[0:10])
		}
	}
	out.WriteString("\nNext steps: compare destinations, widen the window, add a stay, or book.\n")
	return out.String()
}

func cmdResume(args []string) error {
	set := newFlags("resume")
	tripName := set.String("trip", "", "limit the briefing to one trip")
	execPi := set.Bool("exec", false, "start pi with the briefing as its first prompt")
	if err := set.Parse(args); err != nil {
		return err
	}
	trips, err := checkTargets(*tripName)
	if err != nil {
		return err
	}
	all, err := loadHistory()
	if err != nil {
		return err
	}
	text := briefing(trips, all)
	if !*execPi {
		fmt.Print(text)
		return nil
	}
	return startPi(text)
}

func startPi(prompt string) error {
	name := "travel"
	cmd := exec.Command("pi", "--name", name, prompt)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	return cmd.Run()
}
