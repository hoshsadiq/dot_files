package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
)

// maxLengths caps how many trip lengths one scan sweeps. Each length is a
// separate fli call, so a wide range costs real time per destination.
const maxLengths = 8

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintf(os.Stderr, "travel: %v\n", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		usage()
		return nil
	}
	switch args[0] {
	case "trip":
		return cmdTrip(args[1:])
	case "scan":
		return cmdScan(args[1:])
	case "compare":
		return cmdCompare(args[1:])
	case "history":
		return cmdHistory(args[1:])
	case "check":
		return cmdCheck(args[1:])
	case "resume":
		return cmdResume(args[1:])
	case "help", "-h", "--help":
		usage()
		return nil
	default:
		return fmt.Errorf("unknown command %q, see travel help", args[0])
	}
}

func usage() {
	fmt.Print(`travel — trip price research

  travel trip add NAME --origin LHR --dest TLL,RIX --from 2027-05-01 --to 2027-05-31
                       [--days 3-9] [--cabin ECONOMY] [--currency GBP]
  travel trip list | show NAME | rm NAME
  travel scan --trip NAME [--dest TLL] [--days 3-9]
  travel compare --trip NAME
  travel history ORIGIN DEST
  travel check [--trip NAME] [--threshold 10]
  travel resume [--trip NAME] [--exec]

State lives under $XDG_STATE_HOME/travel (default ~/.local/state/travel).
`)
}

// newFlags builds a FlagSet that reports errors instead of exiting, so every
// command shares one failure path.
func newFlags(name string) *flag.FlagSet {
	set := flag.NewFlagSet(name, flag.ContinueOnError)
	set.SetOutput(os.Stderr)
	return set
}

func splitList(value string) []string {
	var out []string
	for _, part := range strings.Split(value, ",") {
		part = strings.ToUpper(strings.TrimSpace(part))
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

func parseDays(value string) (int, int, error) {
	if !strings.Contains(value, "-") {
		var single int
		if _, err := fmt.Sscanf(value, "%d", &single); err != nil || single < 1 {
			return 0, 0, fmt.Errorf("--days takes a number or a range like 3-9, got %q", value)
		}
		return single, single, nil
	}
	var from, to int
	if _, err := fmt.Sscanf(value, "%d-%d", &from, &to); err != nil {
		return 0, 0, fmt.Errorf("--days takes a range like 3-9, got %q", value)
	}
	if from < 1 || to < from {
		return 0, 0, fmt.Errorf("--days range must be positive and ascending, got %q", value)
	}
	return from, to, nil
}

// lengths returns the trip lengths to sweep, sampled evenly when the range is
// wider than maxLengths so the cheapest ends are never skipped.
func lengths(from, to int) []int {
	if to-from+1 <= maxLengths {
		out := make([]int, 0, to-from+1)
		for day := from; day <= to; day++ {
			out = append(out, day)
		}
		return out
	}
	out := make([]int, 0, maxLengths)
	step := float64(to-from) / float64(maxLengths-1)
	for i := 0; i < maxLengths; i++ {
		out = append(out, from+int(float64(i)*step+0.5))
	}
	return out
}

func requireTrip(name string) (Trip, error) {
	if name == "" {
		return Trip{}, errors.New("--trip is required")
	}
	trips, err := loadTrips()
	if err != nil {
		return Trip{}, err
	}
	trip, ok := trips[name]
	if !ok {
		return Trip{}, fmt.Errorf("no trip named %q, add it with travel trip add", name)
	}
	return trip, nil
}
