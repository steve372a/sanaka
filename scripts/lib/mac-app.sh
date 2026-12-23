# Match electron-builder's native architecture output, even if other builds exist.
sanaka_mac_app() {
  local arch
  arch="$(node -p 'process.arch')" || return 1
  case "$arch" in
    arm64) printf '%s\n' "$1/mac-arm64/Sanaka.app" ;;
    x64) printf '%s\n' "$1/mac/Sanaka.app" ;;
    *) echo "Unsupported macOS architecture: $arch" >&2; return 1 ;;
  esac
}
