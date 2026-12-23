package worker

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/store"
)

type storeTaskBridge struct {
	st store.Store
}

// NewTaskBridge lets a running script spawn and inspect child runs kept in st.
func NewTaskBridge(st store.Store) executor.TaskBridge {
	return &storeTaskBridge{st: st}
}

func (b *storeTaskBridge) SpawnChild(parentRunID, scriptName, childKey, inputJSON string) (string, error) {
	input := map[string]any{}
	if strings.TrimSpace(inputJSON) != "" {
		if err := json.Unmarshal([]byte(inputJSON), &input); err != nil {
			return "", fmt.Errorf("child input không phải JSON hợp lệ: %w", err)
		}
	}
	child, _, err := b.st.SpawnChildRun(store.SpawnChildInput{
		ParentRunID: parentRunID,
		ScriptName:  scriptName,
		ChildKey:    childKey,
		Input:       input,
	})
	if err != nil {
		return "", err
	}
	return child.ID, nil
}

func (b *storeTaskBridge) ListChildren(parentRunID string) (string, error) {
	children := b.st.ListChildRuns(parentRunID)
	return store.MarshalChildSummaries(children), nil
}

func (b *storeTaskBridge) GetChildResult(ownerID, parentRunID, childRunID string) (string, string, error) {
	children := b.st.ListChildRuns(parentRunID)
	var target *store.Run
	for _, c := range children {
		if c.ID == childRunID || c.ChildKey == childRunID {
			target = c
			break
		}
	}
	if target == nil {
		return "", "", store.ErrNotFound
	}
	out, _, _ := b.st.GetRunValidOutput(ownerID, target.ID, time.Now().UTC())
	if out == nil {
		return "", string(target.Status), nil
	}
	raw, _ := json.Marshal(out)
	return string(raw), string(target.Status), nil
}

func (b *storeTaskBridge) CancelChild(parentRunID, childRunID string) error {
	return b.st.CancelChildRun(parentRunID, childRunID, time.Now().UTC())
}

func (b *storeTaskBridge) RetryChild(parentRunID, childRunID string) (string, error) {
	child, err := b.st.RetryChildRun(parentRunID, childRunID, time.Now().UTC())
	if err != nil {
		return "", err
	}
	return child.ID, nil
}

func (b *storeTaskBridge) AreChildrenDone(parentRunID, mode, targetID string) bool {
	children := b.st.ListChildRuns(parentRunID)
	if len(children) == 0 {
		return true
	}
	isDone := func(st store.RunStatus) bool {
		return st == store.StatusCompleted || st == store.StatusFailed || st == store.StatusCancelled || st == store.StatusTimeout
	}
	switch mode {
	case "one":
		for _, c := range children {
			if c.ID == targetID || c.ChildKey == targetID {
				return isDone(c.Status)
			}
		}
		return true
	case "any":
		for _, c := range children {
			if isDone(c.Status) {
				return true
			}
		}
		return false
	default:
		for _, c := range children {
			if !isDone(c.Status) {
				return false
			}
		}
		return true
	}
}
