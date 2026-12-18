// A session owns one virtio-scsi controller. Each transaction attaches two
// targets, 0 for the image and 1 for the exchange buffer (payload at 4 MiB).
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const payload = 4 << 20

type request struct {
	Op, Path, Name, NewName, Format, Table string
	Part, Start, Size, Bytes               int64
}
type entry struct {
	Name     string `json:"name"`
	Dir      bool   `json:"dir"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}
type volume struct {
	Number int64  `json:"number"`
	Start  int64  `json:"start"`
	Size   int64  `json:"size"`
	Format string `json:"format"`
	Label  string `json:"label"`
}

var exchange *os.File
var disk, sysDisk string
var serial *os.File

func progress(stage string, percent int) {
	fmt.Fprintf(serial, "SN %s %d\n", stage, percent)
}
func copyPayload(to io.Writer, from io.Reader) {
	last := -1
	for done := int64(0); done < r.Bytes; {
		n, e := io.CopyN(to, from, min(r.Bytes-done, 1<<20))
		check(e)
		done += n
		pct := int(done*46/r.Bytes) + 40
		if pct != last {
			progress("transfer", pct)
			last = pct
		}
	}
}

var r request
var result = map[string]any{}

func require(ok bool, msg string) {
	if !ok {
		panic(msg)
	}
}
func check(e error) {
	if e != nil {
		fmt.Println(e)
		panic("io")
	}
}
func run(stdin string, name string, args ...string) string {
	c := exec.Command(name, args...)
	c.Stdin = strings.NewReader(stdin)
	c.Stderr = os.Stderr
	b, e := c.Output()
	if e != nil {
		fmt.Println(name, args, string(b), e)
		panic("operation")
	}
	return strings.TrimSpace(string(b))
}
func num(n int64) string { return strconv.FormatInt(n, 10) }
func readnum(path string) int64 {
	d, e := os.ReadFile(path)
	check(e)
	n, e := strconv.ParseInt(strings.TrimSpace(string(d)), 10, 64)
	check(e)
	return n
}
func probe(dev, key string) string {
	b, _ := exec.Command("/sbin/blkid", "-p", "-s", key, "-o", "value", dev).Output()
	return strings.TrimSpace(string(b))
}
func volumes() []volume {
	paths, _ := filepath.Glob(sysDisk + "/" + filepath.Base(disk) + "*")
	items := []volume{}
	for _, p := range paths {
		dev := "/dev/" + filepath.Base(p)
		items = append(items, volume{readnum(p + "/partition"), readnum(p + "/start"), readnum(p + "/size"), probe(dev, "TYPE"), probe(dev, "LABEL")})
	}
	if len(items) == 0 {
		if f := probe(disk, "TYPE"); f != "" {
			items = append(items, volume{0, 0, readnum(sysDisk + "/size"), f, ""})
		}
	}
	return items
}
func inspect() {
	progress("table", 70)
	result["sectors"] = readnum(sysDisk + "/size")
	result["table"] = probe(disk, "PTTYPE")
	result["parts"] = volumes()
}
func mkfs(dev string) {
	progress("format", 55)
	switch r.Format {
	case "ntfs":
		run("", "mkntfs", "-Q", "-F", dev)
	case "ext4":
		run("", "mkfs.ext4", "-F", "-E", "lazy_itable_init=1,lazy_journal_init=1", dev)
	case "vfat":
		run("", "mkfs.fat", dev)
	default:
		panic("format")
	}
}
func transfer(dev, fs string) {
	if fs == "ntfs" {
		fs = "ntfs3"
	}
	require(fs == "ntfs3" || fs == "vfat" || fs == "ext4" || fs == "ext3" || fs == "ext2", "unsupported")
	flags := uintptr(syscall.MS_NODEV | syscall.MS_NOSUID | syscall.MS_NOEXEC)
	opt := ""
	if r.Op == "list" || r.Op == "export" {
		flags |= syscall.MS_RDONLY
		if strings.HasPrefix(fs, "ext") {
			opt = "noload"
		}
	}
	if fs == "vfat" {
		opt = "utf8=1"
	}
	if strings.HasPrefix(fs, "ext") {
		fs = "ext4"
	}
	progress("mount", 38)
	check(syscall.Mount(dev, "/mnt", fs, flags, opt))
	defer func() { check(syscall.Unmount("/mnt", 0)) }()
	dir := "/mnt"
	for _, p := range strings.Split(r.Path, "/") {
		if p == "" {
			continue
		}
		require(p != "." && p != "..", "path")
		dir = filepath.Join(dir, p)
		info, e := os.Lstat(dir)
		check(e)
		require(info.IsDir(), "path")
	}
	if r.Op == "list" {
		list, e := os.ReadDir(dir)
		check(e)
		files := []entry{}
		for index, f := range list {
			if index%128 == 0 {
				progress("directory", 45+index*40/len(list))
			}
			if f.Type().IsRegular() || f.IsDir() {
				i, e := f.Info()
				if e == nil {
					files = append(files, entry{f.Name(), i.IsDir(), i.Size(), i.ModTime().Unix()})
				}
			}
		}
		result["files"] = files
		return
	}
	require(r.Name != "" && r.Name != "." && r.Name != ".." && !strings.ContainsAny(r.Name, "/\\\x00"), "path")
	file := filepath.Join(dir, r.Name)
	switch r.Op {
	case "mkdir":
		check(os.Mkdir(file, 0755))
	case "rename":
		require(r.NewName != "" && r.NewName != "." && r.NewName != ".." && !strings.ContainsAny(r.NewName, "/\\\x00"), "path")
		dest := filepath.Join(dir, r.NewName)
		_, err := os.Lstat(dest)
		require(os.IsNotExist(err), "exists")
		check(os.Rename(file, dest))
	case "remove":
		check(os.Remove(file))
	case "import":
		require(r.Bytes >= 0, "size")
		f, e := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		check(e)
		defer f.Close()
		copyPayload(f, io.NewSectionReader(exchange, payload, r.Bytes))
		check(f.Sync())
	case "export":
		info, e := os.Lstat(file)
		check(e)
		require(info.Mode().IsRegular() && info.Size() == r.Bytes, "changed")
		f, e := os.Open(file)
		check(e)
		defer f.Close()
		_, e = exchange.Seek(payload, 0)
		check(e)
		copyPayload(exchange, f)
	default:
		panic("unsupported")
	}
}
func work() {
	if r.Op == "inspect" {
		inspect()
		return
	}
	parts := volumes()
	table := probe(disk, "PTTYPE")
	limit := readnum(sysDisk + "/size")
	if r.Op == "create" {
		require(r.Size >= 32768 && r.Start >= 2048 && r.Size <= limit-r.Start, "size")
		typ := "7"
		if r.Format == "vfat" {
			typ = "c"
		}
		if r.Format == "ext4" {
			typ = "83"
		}
		if table == "" {
			require(len(parts) == 0 && (r.Table == "dos" || r.Table == "gpt"), "table")
			table = r.Table
			run("label: "+table+"\n", "sfdisk", disk)
		}
		require(table == "dos" || table == "gpt", "table")
		if table == "gpt" {
			typ = "EBD0A0A2-B9E5-4433-87C0-68B6B72699C7"
			if r.Format == "ext4" {
				typ = "linux"
			}
		}
		for _, p := range parts {
			require(r.Start+r.Size <= p.Start || r.Start >= p.Start+p.Size, "overlap")
		}
		run(fmt.Sprintf("start=%d,size=%d,type=%s\n", r.Start, r.Size, typ), "sfdisk", "--append", "--wipe", "never", disk)
		for _, p := range volumes() {
			if p.Start == r.Start && p.Size == r.Size {
				mkfs(disk + num(p.Number))
				inspect()
				return
			}
		}
		panic("table")
	}
	for _, p := range parts {
		if p.Number != r.Part {
			continue
		}
		dev := disk
		if r.Part > 0 {
			dev += num(r.Part)
		}
		switch r.Op {
		case "format":
			mkfs(dev)
		case "delete":
			require(r.Part > 0, "table")
			run("", "sfdisk", "--delete", disk, num(r.Part))
		case "resize":
			require(r.Part > 0 && r.Size >= 32768 && r.Size <= limit-p.Start, "size")
			for _, b := range parts {
				if b.Start > p.Start {
					require(p.Start+r.Size <= b.Start, "overlap")
				}
			}
			resize := func() {
				progress("resize", 50)
				switch p.Format {
				case "ntfs":
					run("y\n", "ntfsresize", "-f", "-s", num(r.Size*512-65536), dev)
					run("", "ntfsfix", "-d", dev)
				case "ext2", "ext3", "ext4":
					run("", "e2fsck", "-fp", dev)
					run("", "resize2fs", dev, num(r.Size/2)+"K")
				default:
					panic("resize")
				}
			}
			if r.Size < p.Size {
				resize()
			}
			run(fmt.Sprintf("start=%d,size=%d\n", p.Start, r.Size), "sfdisk", "--no-reread", "--wipe", "never", "--wipe-partitions", "never", "-N", num(r.Part), disk)
			if r.Size > p.Size {
				resize()
			}
		default:
			transfer(dev, p.Format)
			return
		}
		inspect()
		return
	}
	panic("changed")
}
func target(id string) string {
	paths, _ := filepath.Glob("/sys/class/scsi_disk/*:0:" + id + ":0/device/block/*")
	if len(paths) != 1 {
		return ""
	}
	name := filepath.Base(paths[0])
	dev := "/dev/" + name
	if _, err := os.Stat(dev); err != nil {
		return ""
	}
	return dev
}
func transaction(buffer string) {
	r = request{}
	result = map[string]any{}
	var e error
	exchange, e = os.OpenFile(buffer, os.O_RDWR, 0)
	if e != nil {
		progress("failed", 0)
		return
	}
	defer exchange.Close()
	defer func() {
		if e := recover(); e != nil {
			result = map[string]any{"error": fmt.Sprint(e)}
		} else {
			result["ok"] = true
		}
		progress("sync", 89)
		b, _ := json.Marshal(result)
		if len(b) >= payload {
			b = []byte(`{"error":"tooMany"}`)
		}
		if _, e := exchange.WriteAt(append(b, '\n'), 0); e != nil || exchange.Sync() != nil {
			progress("failed", 0)
			return
		}
		syscall.Sync()
	}()
	b := make([]byte, 65536)
	_, e = exchange.ReadAt(b, 0)
	check(e)
	check(json.Unmarshal(bytes.TrimRight(b, "\x00"), &r))
	progress("probe", 32)
	work()
}
func main() {
	var e error
	for _, port := range []string{"/dev/ttyAMA0", "/dev/ttyS0"} {
		serial, e = os.OpenFile(port, os.O_WRONLY|syscall.O_NOCTTY, 0)
		if e == nil {
			break
		}
	}
	if e != nil {
		return
	}
	for {
		progress("ready", 22)
		for {
			disk = target("0")
			buf := target("1")
			if disk != "" && buf != "" {
				sysDisk = "/sys/block/" + filepath.Base(disk)
				transaction(buf)
				progress("done", 93)
				break
			}
			time.Sleep(25 * time.Millisecond)
		}
		for target("0") != "" || target("1") != "" {
			time.Sleep(15 * time.Millisecond)
		}
	}
}
