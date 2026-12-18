# Pinned source for the desktop builds. No recursive firmware submodule checkout.
checkout() {
    local dest=$1 project=$2 revision=$3
    if [[ ! -e $dest ]]; then
        git init -q "$dest"
        git -C "$dest" config core.autocrlf false
        git -C "$dest" fetch --depth 1 "https://github.com/$project.git" "$revision"
        git -C "$dest" checkout --detach FETCH_HEAD
    fi
    [[ $(git -C "$dest" rev-parse HEAD) == "$revision" ]] || { echo "Unexpected revision in $dest" >&2; return 1; }
}

sanaka_qemu_source() {
    local dest=$1 name sub="$1/subprojects"
    checkout "$dest" qemu/qemu c3d48b7d1e89604920e5b81b91140c2ad39a1943
    for name in keycodemapdb berkeley-softfloat-3 berkeley-testfloat-3; do
        checkout "$sub/$name" "qemu/$name" "$(sed -n 's/^revision = //p' "$sub/$name.wrap")"
        if [[ -d $sub/packagefiles/$name ]]; then cp -R "$sub/packagefiles/$name/." "$sub/$name/"; fi
    done
}
