package main

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"github.com/diskfs/go-diskfs/backend/file"
	"github.com/diskfs/go-diskfs/filesystem/fat32"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

type listing map[string]string

const directoryHash = "dir"

func validLeaf(s string) bool {
	return s != "" && s != "." && s != ".." && filepath.IsLocal(s) && !strings.ContainsAny(s, `/\:*?"<>|`+"\x00") && strings.TrimRight(s, " .") == s
}
func transfer(dst io.Writer, src io.ReadCloser, length int64) (string, error) {
	defer src.Close()
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(src, length))
	if err != nil {
		return "", err
	}
	if n != length {
		return "", io.ErrUnexpectedEOF
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}
func prepareUSB(root *os.Root, img *os.File) (listing, error) {
	var names []string
	var total int64
	seen := map[string]bool{}
	err := fs.WalkDir(root.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == "." {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		key := strings.ToUpper(p)
		if !validLeaf(d.Name()) || seen[key] || (!info.IsDir() && !info.Mode().IsRegular()) || info.Size() >= 1<<32 || len(names) >= 50000 {
			return fmt.Errorf("incompatible FAT32 file %s", p)
		}
		seen[key] = true
		names = append(names, p)
		total += info.Size() + 32768
		return nil
	})
	if err != nil {
		return nil, err
	}
	size := ((total+total/20)>>20 + 512) << 20
	if err = img.Truncate(size); err != nil {
		return nil, err
	}
	vol, err := fat32.Create(file.New(img, false), size, 0, 512, "SANAKA", false)
	if err != nil {
		return nil, err
	}
	before := listing{}
	for _, p := range names {
		info, err := root.Lstat(p)
		if err != nil {
			return nil, err
		}
		if info.IsDir() {
			if err = vol.Mkdir("/" + p); err != nil {
				return nil, err
			}
			before[p] = directoryHash
			continue
		}
		if !info.Mode().IsRegular() {
			return nil, fs.ErrInvalid
		}
		dst, err := vol.OpenFile("/"+p, os.O_CREATE|os.O_RDWR)
		if err != nil {
			return nil, err
		}
		src, err := root.Open(p)
		if err != nil {
			dst.Close()
			return nil, err
		}
		before[p], err = transfer(dst, src, info.Size())
		if closeErr := dst.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			return nil, err
		}
	}
	if err = vol.Close(); err != nil {
		return nil, err
	}
	return before, img.Sync()
}

// Read the entire directory tree before modifying any host entries. Never follow guest names outside the selected root.
func scanUSB(vol *fat32.FileSystem, dir string, entries map[string]os.FileInfo) error {
	if len(dir) > 4096 || strings.Count(dir, "/") > 64 {
		return fs.ErrInvalid
	}
	files, err := vol.ReadDir(path.Clean(dir))
	if err != nil {
		return err
	}
	for _, f := range files {
		n := f.Name()
		if n == "." || n == ".." {
			continue
		}
		if !validLeaf(n) || len(entries) >= 100000 {
			return fmt.Errorf("invalid FAT name %q in %q", n, dir)
		}
		p := path.Join(dir, n)
		if entries[p] != nil {
			return fmt.Errorf("duplicate FAT name %q", p)
		}
		entries[p], err = f.Info()
		if err != nil {
			return err
		}
		if f.IsDir() {
			if err = scanUSB(vol, p, entries); err != nil {
				return err
			}
		}
	}
	return nil
}
func hostHash(root *os.Root, p string) (string, error) {
	info, err := root.Lstat(p)
	if os.IsNotExist(err) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return directoryHash, nil
	}
	if !info.Mode().IsRegular() {
		return "", fs.ErrInvalid
	}
	src, err := root.Open(p)
	if err != nil {
		return "", err
	}
	return transfer(io.Discard, src, info.Size())
}
func syncUSB(root *os.Root, img *os.File, before listing) error {
	stat, err := img.Stat()
	if err != nil {
		return err
	}
	vol, err := fat32.Read(file.New(img, true), stat.Size(), 0, 512)
	if err != nil {
		return err
	}
	defer vol.Close()
	if strings.TrimSpace(vol.Label()) != "SANAKA" {
		return fmt.Errorf("USB volume changed")
	}
	entries := map[string]os.FileInfo{}
	if err = scanUSB(vol, "", entries); err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for p := range entries {
		names = append(names, p)
	}
	sort.Strings(names)
	for _, p := range names {
		f := entries[p]
		if f.IsDir() {
			if before[p] == "" {
				if err = root.MkdirAll(p, 0755); err != nil {
					return err
				}
			}
			continue
		}
		src, err := vol.OpenFile("/"+p, os.O_RDONLY)
		if err != nil {
			return err
		}
		sum, err := transfer(io.Discard, src, f.Size())
		if err != nil {
			return err
		}
		if sum == before[p] {
			continue
		}
		cur, err := hostHash(root, p)
		if err != nil {
			return err
		}
		if cur == sum {
			continue
		}
		dest := p
		if cur != before[p] || cur == directoryHash {
			dest = p + ".Sanaka-" + rand.Text()[:8]
		}
		tmp := path.Join(path.Dir(p), ".sanaka-"+rand.Text())
		out, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		src, err = vol.OpenFile("/"+p, os.O_RDONLY)
		if err == nil {
			_, err = transfer(out, src, f.Size())
		}
		if err == nil {
			err = out.Sync()
		}
		if closeErr := out.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = root.Rename(tmp, dest)
		}
		if err != nil {
			root.Remove(tmp)
			return err
		}
	}
	var removed []string
	for p := range before {
		if entries[p] == nil {
			removed = append(removed, p)
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(removed)))
	for _, p := range removed {
		cur, err := hostHash(root, p)
		if err != nil {
			return err
		}
		if cur != before[p] {
			continue
		}
		if cur == directoryHash {
			items, e := fs.ReadDir(root.FS(), p)
			if e != nil {
				return e
			}
			if len(items) > 0 {
				continue
			}
		}
		if err = root.Remove(p); err != nil {
			return err
		}
	}
	return nil
}
func usbSession(dir, name string, ro bool) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	img, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	before, err := prepareUSB(root, img)
	img.Close()
	if err != nil {
		os.Remove(name)
		return err
	}
	fmt.Println("READY")
	command, err := bufio.NewReader(os.Stdin).ReadString('\n')
	// A crashed parent can leave QEMU running. Keep the writable disk for recovery.
	if !ro && (err != nil || (command != "sync\n" && command != "cancel\n")) {
		return fmt.Errorf("USB still attached: %s", name)
	}
	if !ro && command != "cancel\n" {
		img, err = os.Open(name)
		if err != nil {
			return err
		}
		err = syncUSB(root, img, before)
		img.Close()
		if err != nil {
			return err
		}
	}
	return os.Remove(name)
}
