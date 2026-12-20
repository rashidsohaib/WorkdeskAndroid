#!/bin/bash
# Rebuild: needs rust + zig (pip install ziglang) + aapt apksigner zipalign dalvik-exchange android-sdk-platform-23. See android/ and README.
echo "See the commands in the project history: cargo build --release --target aarch64-unknown-linux-musl -Zbuild-std=std,panic_unwind (env in zig-wrap/), then aapt/javac/dalvik-exchange/zipalign/apksigner in android/."
