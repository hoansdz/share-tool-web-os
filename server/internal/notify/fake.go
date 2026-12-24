package notify

// Fake validates OsNotify calls during deployment trials without storing or sending anything.
type Fake struct{}

func (Fake) Send(title, body, key string) (bool, error) {
	if _, _, _, err := ValidateMessage(title, body, key); err != nil {
		return false, err
	}
	return true, nil
}
