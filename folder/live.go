package main

import (
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"io/fs"
	"maps"
	"net"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// An absent entry is represented by "" internally, "-" on the wire. Each side
// owns its timestamps. Never infer deletion from a failed or partial enumeration.
type versions map[string]string
type mirror struct {
	conn                   net.Conn
	root                   *os.Root
	ro                     bool
	syncing                bool
	tracked, frozen, final bool
	drive                  string
	stop                   <-chan struct{}
	until                  time.Time
	host, guest, remote    versions
}

var errAgain = errors.New("file in use or changed")
var errClosing = errors.New("stop requested")
var tagPattern = regexp.MustCompile(`^TRACKED\t(\{[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\})$`)

func (m *mirror) stopping() bool {
	select {
	case <-m.stop:
		return true
	default:
		return false
	}
}
func (m *mirror) checkpoint() {
	if !m.final && m.stopping() {
		panic(errClosing)
	}
	if !m.until.IsZero() && time.Now().After(m.until) {
		panic(os.ErrDeadlineExceeded)
	}
}
func (m *mirror) freeze() {
	if m.until.IsZero() {
		m.until = time.Now().Add(8 * time.Second)
	}
	if m.tracked && !m.frozen {
		require(m.ask("FREEZE") == "FROZEN\t"+m.drive)
		m.frozen = true
		fmt.Println("UNMOUNTED")
	}
}

var errUnsynced = errors.New("detached with unsynced files")

func (m *mirror) call(body string, timeout time.Duration) (string, error) {
	deadline := time.Now().Add(timeout)
	if !m.until.IsZero() && m.until.Before(deadline) {
		deadline = m.until
	}
	m.conn.SetDeadline(deadline)
	var header [12]byte
	copy(header[:], "SNL1")
	binary.LittleEndian.PutUint32(header[4:], uint32(len(body)))
	binary.LittleEndian.PutUint32(header[8:], crc32.ChecksumIEEE([]byte(body)))
	if _, err := m.conn.Write(append(header[:], body...)); err != nil {
		return "", err
	}
	if _, err := io.ReadFull(m.conn, header[:]); err != nil {
		return "", err
	}
	n := binary.LittleEndian.Uint32(header[4:])
	if string(header[:4]) != "SNL1" || n > (8<<20)+1 || n == 0 {
		return "", fs.ErrInvalid
	}
	b := make([]byte, n)
	if _, err := io.ReadFull(m.conn, b); err != nil {
		return "", err
	}
	if crc32.ChecksumIEEE(b) != binary.LittleEndian.Uint32(header[8:]) {
		return "", fs.ErrInvalid
	}
	if string(b) == "!" {
		return "", errAgain
	}
	return string(b), nil
}
func (m *mirror) ask(body string) string {
	reply, err := m.call(body, 10*time.Second)
	if err != nil {
		panic(err)
	}
	return reply
}
func require(ok bool) {
	if !ok {
		panic(fs.ErrInvalid)
	}
}
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func version(info fs.FileInfo) string {
	if info.IsDir() {
		return "d"
	}
	require(info.Mode().IsRegular())
	return fmt.Sprintf("%d:%d", info.Size(), info.ModTime().UnixNano())
}
func (m *mirror) local(p string) string {
	info, e := m.root.Lstat(p)
	if errors.Is(e, fs.ErrNotExist) {
		return ""
	}
	must(e)
	return version(info)
}
func addEntry(v versions, seen map[string]bool, p, s string) {
	key := strings.ToUpper(p)
	require(fs.ValidPath(p) && p != "." && utf8.ValidString(p) && len(p) < 1024 && len(v) < 50000 && !seen[key])
	for _, part := range strings.Split(p, "/") {
		require(validLeaf(part) && !strings.HasPrefix(part, ".sanaka-part-") && strings.IndexFunc(part, func(c rune) bool { return c < 32 }) < 0)
	}
	if s != "d" {
		a, b, ok := strings.Cut(s, ":")
		require(ok)
		size, e := strconv.ParseInt(a, 10, 64)
		require(size >= 0 && e == nil)
		_, e = strconv.ParseInt(b, 10, 64)
		require(e == nil)
	}
	seen[key] = true
	v[p] = s
}
func (m *mirror) scanHost() versions {
	host := versions{}
	seen := map[string]bool{}
	must(fs.WalkDir(m.root.FS(), ".", func(p string, d fs.DirEntry, e error) error {
		m.checkpoint()
		if e != nil || p == "." {
			return e
		}
		if !d.IsDir() && strings.HasPrefix(d.Name(), ".sanaka-part-") {
			return nil
		}
		info, e := d.Info()
		if e != nil {
			return e
		}
		addEntry(host, seen, p, version(info))
		return nil
	}))
	return host
}
func (m *mirror) scan(final bool) (versions, versions) {
	var host versions
	cmd := "LIST"
	if final {
		// Never send new host data during shutdown. pull revalidates each
		// actual destination against this baseline before committing it.
		host = maps.Clone(m.host)
		cmd = "FINAL"
		if m.tracked {
			cmd = "CHANGES"
		}
	} else {
		host = m.scanHost()
	}
	m.checkpoint()
	reply := m.ask(cmd)
	if cmd == "CHANGES" {
		require(reply != "=")
	}
	if reply != "=" {
		require(reply[0] == '+')
		guest := versions{}
		if cmd == "CHANGES" {
			guest = maps.Clone(m.guest)
		}
		seen := map[string]bool{}
		for _, line := range strings.Split(reply[1:], "\n") {
			if line == "" {
				continue
			}
			s, p, ok := strings.Cut(line, "\t")
			require(ok)
			if cmd == "CHANGES" && s == "-" {
				require(m.guest[p] != "" && !seen[p])
				seen[p] = true
				delete(guest, p)
				continue
			}
			addEntry(guest, seen, p, s)
		}
		seen = map[string]bool{}
		for p := range guest {
			key := strings.ToUpper(p)
			require(!seen[key])
			seen[key] = true
			if dir := path.Dir(p); dir != "." {
				require(guest[dir] == "d")
			}
		}
		m.remote = guest
	}
	return host, m.remote
}
func command(op, p, expected string) string {
	if expected == "" {
		expected = "-"
	}
	return op + "\t" + expected + "\t" + p
}
func (m *mirror) push(p, h, g string) string {
	if m.local(p) != h {
		panic(errAgain)
	}
	switch h {
	case "":
		require(m.ask(command("DEL", p, g)) == "-")
		return ""
	case "d":
		require(g == "" && m.ask(command("DIR", p, g)) == "d")
		return "d"
	}
	require(g != "d")
	f, e := m.root.Open(p)
	must(e)
	defer f.Close()
	require(m.ask(command("PUT", p, g)) == "OK")
	var buf [8192]byte
	for {
		m.checkpoint()
		n, e := f.Read(buf[:])
		if n > 0 {
			require(m.ask("W"+string(buf[:n])) == "OK")
		}
		if e == io.EOF {
			break
		}
		must(e)
	}
	if m.local(p) != h {
		panic(errAgain)
	}
	m.checkpoint()
	result := m.ask("END")
	require(strings.SplitN(result, ":", 2)[0] == strings.SplitN(h, ":", 2)[0])
	return result
}
func (m *mirror) pull(p, h, g string) string {
	require(!m.ro)
	if m.local(p) != h {
		panic(errAgain)
	}
	switch g {
	case "":
		must(m.root.Remove(p))
		return ""
	case "d":
		require(h == "")
		must(m.root.Mkdir(p, 0755))
		return "d"
	}
	require(h != "d")
	require(m.ask(command("GET", p, g)) == "OK")
	tmp := path.Join(path.Dir(p), ".sanaka-part-"+rand.Text())
	f, e := m.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	must(e)
	defer func() {
		f.Close()
		if tmp != "" {
			m.root.Remove(tmp)
		}
	}()
	size, e := strconv.ParseInt(strings.SplitN(g, ":", 2)[0], 10, 64)
	must(e)
	for {
		// Keep an in-flight guest read open across unmount so large files
		// do not have to restart at byte zero.
		if m.stopping() && !m.final {
			m.freeze()
		}
		b := m.ask("NEXT")
		if b == "END" {
			break
		}
		require(b[0] == 'B' && len(b) > 1)
		size -= int64(len(b) - 1)
		require(size >= 0)
		_, e = f.WriteString(b[1:])
		must(e)
	}
	require(size == 0)
	must(f.Sync())
	must(f.Close())
	if m.local(p) != h {
		panic(errAgain)
	}
	must(m.root.Rename(tmp, p))
	tmp = ""
	return m.local(p)
}
func remember(v versions, p, s string) {
	if s == "" {
		delete(v, p)
	} else {
		v[p] = s
	}
}

// Copy new entries before retiring old names, and retire children before parents.
func (m *mirror) round(final bool) (err error) {
	defer func() {
		if v := recover(); v != nil {
			var ok bool
			err, ok = v.(error)
			if !ok {
				panic(v)
			}
		}
	}()
	m.final = final
	if final {
		m.freeze()
	}
	host, guest := m.scan(final)
	var writes, removals []string
	paths := map[string]bool{}
	for _, tree := range []versions{host, guest, m.host, m.guest} {
		for p := range tree {
			paths[p] = true
		}
	}
	for p := range paths {
		m.checkpoint()
		h, g := host[p], guest[p]
		hc, gc := h != m.host[p], g != m.guest[p]
		if !hc && !gc {
			continue
		}
		if h == "" && g == "" {
			delete(m.host, p)
			delete(m.guest, p)
			continue
		}
		// Never discard guest-created data, even on a read-only host share.
		if gc && (m.ro || hc) {
			return fmt.Errorf("both changed: %s", p)
		}
		if (hc && h == "") || (gc && g == "") {
			removals = append(removals, p)
			continue
		}
		writes = append(writes, p)
	}
	sort.Strings(writes)
	sort.Sort(sort.Reverse(sort.StringSlice(removals)))
	if len(writes)+len(removals) > 0 {
		fmt.Println("BUSY")
		m.syncing = true
	}
	for _, p := range append(writes, removals...) {
		m.checkpoint()
		h, g := host[p], guest[p]
		if m.ro || h != m.host[p] {
			require(!final)
			g = m.push(p, h, g)
		} else {
			h = m.pull(p, h, g)
			if m.tracked {
				ack, e := m.call(command("ACK", p, g), 5*time.Second)
				if e != nil || ack != "OK" {
					return fmt.Errorf("unconfirmed version: %s", p)
				}
			}
		}
		remember(m.host, p, h)
		remember(m.guest, p, g)
		// m.remote must stay equal to the guest's last LIST, including when
		// the user undoes this write before the next poll.
	}
	if final {
		if m.tracked {
			require(m.ask("CLEAN") == "OK")
			return nil
		}
		// Legacy Tools can only retire files one by one. Bound the wait
		// and leave unconfirmed copies in the guest if time runs out.
		limit := time.Now().Add(1500 * time.Millisecond)
		// A clean disconnect removes only individually acknowledged, unchanged copies.
		var names []string
		for p := range m.guest {
			names = append(names, p)
		}
		sort.Sort(sort.Reverse(sort.StringSlice(names)))
		for _, p := range names {
			if time.Now().After(limit) {
				return os.ErrDeadlineExceeded
			}
			require(m.ask(command("DEL", p, m.guest[p])) == "-")
		}
	}
	return nil
}
func (m *mirror) detach(drive string) error {
	if len(drive) != 2 || drive[0] < 'D' || drive[0] > 'Z' || drive[1] != ':' {
		return fs.ErrInvalid
	}
	reply, err := m.call("DETACH\t"+drive, 5*time.Second)
	if err != nil {
		return err
	}
	if reply != "DETACHED\t"+drive {
		return fs.ErrInvalid
	}
	return nil
}
func liveSession(args []string) (result error) {
	network, address := "unix", args[0]
	if !filepath.IsAbs(address) {
		p, e := strconv.Atoi(address)
		if e != nil || p < 1 || p > 65535 {
			return fs.ErrInvalid
		}
		network = "tcp4"
		address = "127.0.0.1:" + address
	}
	conn, e := net.DialTimeout(network, address, time.Second)
	if e != nil {
		return e
	}
	defer conn.Close()
	m := mirror{conn: conn, host: versions{}, guest: versions{}, remote: versions{}}
	if len(args) == 2 {
		return m.detach(args[1])
	}
	ping := "PING\t2\t" + rand.Text()
	reply, e := m.call(ping, 2500*time.Millisecond)
	if reply == ping {
		fmt.Println("UPDATE")
		return fs.ErrInvalid
	}
	if e != nil || reply != "V2\t"+ping {
		return fmt.Errorf("guest unavailable: %v", e)
	}
	if len(args) == 1 {
		fmt.Println("READY")
		return nil
	}
	if args[2] != "rw" && args[2] != "ro" {
		return fs.ErrInvalid
	}
	m.ro = args[2] == "ro"
	m.root, e = os.OpenRoot(args[1])
	if e != nil {
		return e
	}
	defer m.root.Close()
	drive, e := m.call("START\t"+args[2], 3*time.Second)
	if e != nil || len(drive) != 2 || drive[0] < 'D' || drive[0] > 'Z' || drive[1] != ':' {
		return fmt.Errorf("cannot map drive: %v", e)
	}
	// Even a locked file or a failed last scan must not leave the drive mounted.
	// Preserve the sync error separately so the UI can warn about retained files.
	defer func() {
		m.until = time.Time{}
		if err := m.detach(drive); err != nil {
			if m.frozen {
				result = fmt.Errorf("%w: %v", errUnsynced, err)
				return
			}
			result = fmt.Errorf("detach: %w", err)
		} else if result != nil {
			result = fmt.Errorf("%w: %v", errUnsynced, result)
		}
	}()
	m.drive = drive
	tag, e := m.call("TRACK", 3*time.Second)
	if e != errAgain {
		match := tagPattern.FindStringSubmatch(tag)
		if e != nil || match == nil {
			return fs.ErrInvalid
		}
		m.tracked = true
	}
	fmt.Println("READY " + drive)
	if m.tracked {
		fmt.Println("RECOVERY " + tag[8:])
	}
	stop := make(chan struct{})
	m.stop = stop
	var clean bool
	go func() {
		var s string
		fmt.Fscanln(os.Stdin, &s)
		clean = s == "sync"
		close(stop)
		// Includes any request already in progress when the user clicked.
		time.AfterFunc(12*time.Second, func() { conn.Close() })
	}()
	idle := false
	for {
		e = m.round(false)
		if e == errClosing || e == errAgain && m.stopping() {
			// The stop channel is closed. Skip the poll delay.
		} else if e == errAgain {
			fmt.Println("BUSY")
			idle = false
		} else if e != nil {
			return e
		} else if !idle || m.syncing {
			fmt.Println("IDLE")
			m.syncing = false
			idle = true
		}
		select {
		case <-stop:
			if clean {
				return m.round(true)
			}
			return nil
		case <-time.After(550 * time.Millisecond):
		}
	}
}
