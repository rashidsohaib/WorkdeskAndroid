# Build
No Android SDK/Gradle needed. Tools: Rust (nightly features via RUSTC_BOOTSTRAP=1), zig (linker), aapt, javac (--release 8) with android-23 android.jar, dalvik-exchange, zipalign, apksigner.

1. Engine: `cd backend; . ../zig-wrap/env.sh; RUSTC_BOOTSTRAP=1 cargo build --release --target aarch64-unknown-linux-musl -Zbuild-std=std,panic_unwind` (the `dist/` interface is embedded at compile time, so rebuild after any `dist/` change).
2. Copy `target/aarch64-unknown-linux-musl/release/workdesk-chrome` to `android/build/apk/lib/arm64-v8a/libworkdesk.so`.
3. `aapt package -m` (R.java), `javac`, `dalvik-exchange`, `aapt package` + `aapt add classes.dex lib/...`, `zipalign -f -p 4`, `apksigner sign --ks keys/workdesk-android.jks --ks-key-alias workdesk`.
4. Smoke test: `WORKDESK_SHELL=electron qemu-aarch64-static libworkdesk.so` prints `WD_READY {...}`.

Version lives in `android/AndroidManifest.xml` (versionCode/versionName) and `backend/Cargo.toml`.
