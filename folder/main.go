package main

import (
	"errors"
	"fmt"
	"os"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "--probe" || len(os.Args) == 5 && os.Args[1] == "--live" || len(os.Args) == 4 && os.Args[1] == "--detach" {
		if err := liveSession(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			if errors.Is(err, errUnsynced) {
				os.Exit(3)
			}
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 5 && os.Args[1] == "--usb" && (os.Args[4] == "ro" || os.Args[4] == "rw") {
		if err := usbSession(os.Args[2], os.Args[3], os.Args[4] == "ro"); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "--vnc" {
		serveVNC()
		return
	}
	os.Exit(2)
}
