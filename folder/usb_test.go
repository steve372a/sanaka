package main

import (
	"github.com/diskfs/go-diskfs/backend/file"
	"github.com/diskfs/go-diskfs/filesystem/fat32"
	"os"
	"testing"
)

func TestUSBFolderRoundTrip(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(root.Mkdir("资料", 0755))
	for _, p := range []string{"资料/文件.txt", "资料/文件2.txt", "empty", "remove.me", "conflict.txt"} {
		check(root.WriteFile(p, []byte("old"), 0600))
	}
	img, err := os.CreateTemp(t.TempDir(), "*.img")
	check(err)
	defer img.Close()
	before, err := prepareUSB(root, img)
	check(err)
	stat, err := img.Stat()
	check(err)
	vol, err := fat32.Read(file.New(img, false), stat.Size(), 0, 512)
	check(err)
	check(vol.Remove("/remove.me"))
	for _, p := range []string{"/资料/文件.txt", "/new file.txt", "/conflict.txt"} {
		f, err := vol.OpenFile(p, os.O_CREATE|os.O_RDWR)
		check(err)
		_, err = f.Write([]byte("from guest"))
		check(err)
		check(f.Close())
	}
	check(vol.Close())
	check(root.WriteFile("conflict.txt", []byte("host"), 0600))
	check(syncUSB(root, img, before))
	for p, want := range map[string]string{"资料/文件.txt": "from guest", "资料/文件2.txt": "old", "new file.txt": "from guest", "conflict.txt": "host"} {
		got, err := root.ReadFile(p)
		check(err)
		if string(got) != want {
			t.Fatalf("%s = %q", p, got)
		}
	}
	if _, err := root.Stat("remove.me"); !os.IsNotExist(err) {
		t.Fatal("not deleted")
	}
}
