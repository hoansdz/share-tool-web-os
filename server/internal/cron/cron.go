package cron

import (
	"strconv"
	"strings"
	"time"
)

type TriggerSpec struct {
	Type            string `json:"type"`
	DelaySeconds    int    `json:"delaySeconds,omitempty"`
	RunAt           string `json:"runAt,omitempty"`
	IntervalSeconds int    `json:"intervalSeconds,omitempty"`
	Cron            string `json:"cron,omitempty"`
	Timezone        string `json:"timezone,omitempty"`
}

func matchField(expr string, value, min, max int) bool {
	trimmed := strings.TrimSpace(expr)
	if trimmed == "*" {
		return true
	}
	for _, part := range strings.Split(trimmed, ",") {
		part = strings.TrimSpace(part)
		if strings.HasPrefix(part, "*/") {
			step, err := strconv.Atoi(part[2:])
			if err == nil && step > 0 && (value-min)%step == 0 {
				return true
			}
			continue
		}
		if strings.Contains(part, "-") {
			bounds := strings.SplitN(part, "-", 2)
			start, err1 := strconv.Atoi(strings.TrimSpace(bounds[0]))
			end, err2 := strconv.Atoi(strings.TrimSpace(bounds[1]))
			if err1 == nil && err2 == nil && value >= start && value <= end {
				return true
			}
			continue
		}
		exact, err := strconv.Atoi(part)
		if err == nil && exact >= min && exact <= max && value == exact {
			return true
		}
	}
	return false
}

// ComputeNextCronRun calculates the next UTC time matching a 5-field cron expression in the given timezone.
func ComputeNextCronRun(expr, timezone string, from time.Time) *time.Time {
	fields := strings.Fields(expr)
	if len(fields) != 5 {
		return nil
	}
	if timezone == "" {
		timezone = "UTC"
	}
	loc, err := time.LoadLocation(timezone)
	if err != nil {
		// Fallback for common Windows environments without tzdata
		if timezone == "Asia/Ho_Chi_Minh" {
			loc = time.FixedZone("ICT", 7*3600)
		} else {
			loc = time.UTC
		}
	}

	cursor := from.UTC().Truncate(time.Minute).Add(time.Minute)
	const maxMinutes = 366 * 24 * 60
	for i := 0; i < maxMinutes; i++ {
		local := cursor.In(loc)
		if matchField(fields[0], local.Minute(), 0, 59) &&
			matchField(fields[1], local.Hour(), 0, 23) &&
			matchField(fields[2], local.Day(), 1, 31) &&
			matchField(fields[3], int(local.Month()), 1, 12) &&
			matchField(fields[4], int(local.Weekday()), 0, 6) {
			res := cursor.UTC()
			return &res
		}
		cursor = cursor.Add(time.Minute)
	}
	return nil
}

// ComputeNextRunAt computes the next scheduled execution time for a trigger specification.
func ComputeNextRunAt(trigger *TriggerSpec, now time.Time) *time.Time {
	if trigger == nil || trigger.Type == "" || trigger.Type == "immediate" {
		t := now.UTC()
		return &t
	}
	switch trigger.Type {
	case "delay":
		sec := trigger.DelaySeconds
		if sec < 0 {
			sec = 0
		}
		t := now.UTC().Add(time.Duration(sec) * time.Second)
		return &t
	case "at":
		if trigger.RunAt == "" {
			return nil
		}
		parsed, err := time.Parse(time.RFC3339, trigger.RunAt)
		if err != nil {
			return nil
		}
		t := parsed.UTC()
		return &t
	case "interval":
		sec := trigger.IntervalSeconds
		if sec < 1 {
			sec = 60
		}
		t := now.UTC().Add(time.Duration(sec) * time.Second)
		return &t
	case "cron":
		if trigger.Cron == "" {
			return nil
		}
		return ComputeNextCronRun(trigger.Cron, trigger.Timezone, now)
	default:
		return nil
	}
}
