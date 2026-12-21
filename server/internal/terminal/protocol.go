package terminal

// ControlMessage defines JSON metadata frames exchanged over the terminal WebSocket.
// Raw PTY stdin/stdout bytes are always sent as WebSocket binary frames.
type ControlMessage struct {
	Type    string `json:"type"`
	Cols    int    `json:"cols,omitempty"`
	Rows    int    `json:"rows,omitempty"`
	Code    int    `json:"code,omitempty"`
	Status  string `json:"status,omitempty"`
	Message string `json:"message,omitempty"`
	Cwd     string `json:"cwd,omitempty"`
}

const (
	ControlResize = "resize"
	ControlExit   = "exit"
	ControlStatus = "status"
	ControlPing   = "ping"
	ControlPong   = "pong"
	ControlError  = "error"
)
