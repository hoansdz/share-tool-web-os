package monitor

import "testing"

func TestComputeAllowedWorkersThresholds(t *testing.T) {
	cases := []struct {
		usedMB    float64
		current   int
		wantAllow int
		wantAcc   bool
		wantProt  bool
	}{
		{120, 3, 3, true, false},
		{220, 3, 3, true, false},
		{260, 3, 2, true, false},
		{310, 2, 2, true, false},
		{340, 2, 1, true, false},
		{390, 1, 0, false, false},
		{460, 0, 0, false, true},
	}

	for _, tc := range cases {
		allowed, acc, prot := ComputeAllowedWorkers(3, tc.usedMB, tc.current)
		if allowed != tc.wantAllow || acc != tc.wantAcc || prot != tc.wantProt {
			t.Errorf("usedMB=%.0f: got (%d,%v,%v), want (%d,%v,%v)",
				tc.usedMB, allowed, acc, prot, tc.wantAllow, tc.wantAcc, tc.wantProt)
		}
	}
}
