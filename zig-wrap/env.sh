export RUSTC_BOOTSTRAP=1
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=/home/claude/zig-wrap/cc
export CC_aarch64_unknown_linux_musl=/home/claude/zig-wrap/cc
export AR_aarch64_unknown_linux_musl=/home/claude/zig-wrap/ar
export RANLIB_aarch64_unknown_linux_musl=/home/claude/zig-wrap/ranlib
export RUSTFLAGS="-C link-self-contained=no -C target-feature=+crt-static -C link-arg=-static -C link-arg=-lunwind -C link-arg=-Wl,-z,max-page-size=16384"
export CARGO_TARGET_DIR=/home/claude/target-android
