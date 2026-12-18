package main

import (
	"bufio"
	"bytes"
	"crypto/des"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"math/bits"
	"net"
	"os"
	"regexp"
	"strconv"
	"time"
)

type display struct {
	Password, Socket string
	Port, Target     int
	LAN, Anonymous   bool
}

// RFC 6143 Appendix A: 3.3 and 3.7 omit SecurityResult for None.
func (d display) negotiate(c net.Conn) (sendResult, ok bool) {
	security := byte(2)
	if d.Anonymous {
		security = 1
	}
	const banner = "RFB 003.008\n"
	var version [12]byte
	if _, err := io.WriteString(c, banner); err != nil {
		return false, false
	}
	if _, err := io.ReadFull(c, version[:]); err != nil {
		return false, false
	}
	protocol := string(version[:])
	switch protocol {
	case banner, "RFB 003.007\n":
		if _, err := c.Write([]byte{1, security}); err != nil {
			return false, false
		}
		if _, err := io.ReadFull(c, version[:1]); err != nil || version[0] != security {
			return false, false
		}
	case "RFB 003.003\n":
		if _, err := c.Write([]byte{0, 0, 0, security}); err != nil {
			return false, false
		}
	default:
		return false, false
	}
	if d.Anonymous {
		return protocol == banner, true
	}
	return true, authenticate(c, d.Password, protocol == banner)
}

func authenticate(c net.Conn, password string, sendReason bool) bool {
	var challenge, response [16]byte
	rand.Read(challenge[:])
	if _, err := c.Write(challenge[:]); err != nil {
		return false
	}
	if _, err := io.ReadFull(c, response[:]); err != nil {
		return false
	}
	key := make([]byte, 8)
	copy(key, password)
	for i := range key {
		key[i] = bits.Reverse8(key[i])
	}
	cipher, err := des.NewCipher(key)
	if err != nil {
		return false
	}
	for _, block := range [][]byte{challenge[:8], challenge[8:]} {
		cipher.Encrypt(block, block)
	}
	if subtle.ConstantTimeCompare(challenge[:], response[:]) != 1 {
		c.Write([]byte{0, 0, 0, 1})
		if sendReason {
			c.Write([]byte{0, 0, 0, 6, 'D', 'e', 'n', 'i', 'e', 'd'})
		}
		return false
	}
	return true
}

// Negotiate the configured security mode before opening a shared QEMU session.
func (d display) proxy(c net.Conn) {
	defer c.Close()
	deadline := time.Now().Add(10 * time.Second)
	c.SetDeadline(deadline)
	sendResult, ok := d.negotiate(c)
	if !ok {
		return
	}
	network, addr := "tcp4", "127.0.0.1:"+strconv.Itoa(d.Target)
	if d.Socket != "" {
		network, addr = "unix", d.Socket
	}
	q, err := net.DialTimeout(network, addr, 3*time.Second)
	if err != nil {
		return
	}
	defer q.Close()
	q.SetDeadline(deadline)
	var buf [256]byte
	read := func(n int) bool { _, err := io.ReadFull(q, buf[:n]); return err == nil }
	if !read(12) || string(buf[:12]) != "RFB 003.008\n" {
		return
	}
	if _, err = q.Write(buf[:12]); err != nil || !read(1) {
		return
	}
	n := int(buf[0])
	if !read(n) || bytes.IndexByte(buf[:n], 1) < 0 {
		return
	}
	if _, err = q.Write([]byte{1}); err != nil || !read(4) || !bytes.Equal(buf[:4], []byte{0, 0, 0, 0}) {
		return
	}
	if sendResult {
		if _, err = c.Write(buf[:4]); err != nil {
			return
		}
	}
	if _, err = io.ReadFull(c, buf[:1]); err != nil {
		return
	}
	if _, err = q.Write([]byte{1}); err != nil {
		return
	}
	q.SetDeadline(time.Time{})
	c.SetDeadline(time.Time{})
	go func() { io.Copy(q, c); q.Close() }()
	io.Copy(c, q)
}

func serveVNC() {
	input := bufio.NewReader(os.Stdin)
	line, err := input.ReadSlice('\n')
	var d display
	if err != nil || json.Unmarshal(line, &d) != nil || d.Port < 1024 || d.Port > 65535 {
		return
	}
	if d.Anonymous != (d.Password == "") || (!d.Anonymous && !regexp.MustCompile(`^[!-~]{1,8}$`).MatchString(d.Password)) {
		return
	}
	host := "127.0.0.1"
	if d.LAN {
		host = "0.0.0.0"
	}
	l, err := net.Listen("tcp4", net.JoinHostPort(host, strconv.Itoa(d.Port)))
	if err != nil {
		return
	}
	defer l.Close()
	fmt.Println("READY")
	go func() { io.Copy(io.Discard, input); l.Close() }()
	slots := make(chan struct{}, 8)
	attempts := map[string][]time.Time{}
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}
		host, _, _ := net.SplitHostPort(c.RemoteAddr().String())
		now := time.Now()
		for h, times := range attempts {
			for len(times) > 0 && now.Sub(times[0]) > time.Minute {
				times = times[1:]
			}
			if len(times) == 0 {
				delete(attempts, h)
			} else {
				attempts[h] = times
			}
		}
		if len(attempts[host]) >= 10 || len(attempts) >= 1024 {
			c.Close()
			continue
		}
		attempts[host] = append(attempts[host], now)
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); d.proxy(c) }()
		default:
			c.Close()
		}
	}
}
