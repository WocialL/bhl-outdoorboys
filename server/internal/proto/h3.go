package proto

// H3 index helpers using bit arithmetic only (mirror of packages/core/src/h3bits.ts).

const (
	LeafRes    = 12
	DisplayRes = 11
)

func CellRes(c uint64) int { return int(c >> 52 & 0xf) }

// ValidCell reports whether c is a structurally valid H3 cell of the given resolution.
func ValidCell(c uint64, res int) bool {
	if c>>63 != 0 || c>>59&0xf != 1 || c>>56&0x7 != 0 || CellRes(c) != res || c>>45&0x7f > 121 {
		return false
	}
	for r := 1; r <= 15; r++ {
		d := c >> uint(3*(15-r)) & 7
		if r <= res {
			if d > 6 {
				return false
			}
		} else if d != 7 {
			return false
		}
	}
	return true
}

// ParentOf returns the ancestor of c at a coarser resolution.
func ParentOf(c uint64, res int) uint64 {
	c &^= 0xf << 52
	c |= uint64(res) << 52
	return c | (uint64(1)<<uint(3*(15-res)) - 1)
}
