fn main() {
    #[cfg(target_os = "macos")]
    compile_macos_capture_helper();
    tauri_build::build();
}

#[cfg(target_os = "macos")]
fn compile_macos_capture_helper() {
    use std::{env, path::PathBuf, process::Command};

    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let source = manifest.join("macos/capture.swift");
    let info_plist = manifest.join("macos/helper-Info.plist");
    let output =
        PathBuf::from(env::var("OUT_DIR").expect("cargo output dir")).join("savia-capture-macos");
    println!("cargo:rerun-if-changed={}", source.display());
    println!("cargo:rerun-if-changed={}", info_plist.display());
    println!("cargo:rerun-if-changed=tauri.conf.json");

    // Swift otherwise targets the build host, which can differ from the app.
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => panic!("Unsupported macOS capture architecture"),
    };
    let config: serde_json::Value =
        serde_json::from_str(include_str!("tauri.conf.json")).expect("Invalid Tauri configuration");
    let minimum = config["bundle"]["macOS"]["minimumSystemVersion"]
        .as_str()
        .expect("Missing minimum macOS version");
    let target = format!("{arch}-apple-macosx{minimum}");

    let result = Command::new("xcrun")
        .args([
            "swiftc",
            "-target",
            &target,
            "-O",
            "-framework",
            "CoreAudio",
            "-framework",
            "AVFoundation",
        ])
        .args([
            "-Xlinker",
            "-sectcreate",
            "-Xlinker",
            "__TEXT",
            "-Xlinker",
            "__info_plist",
            "-Xlinker",
        ])
        .arg(&info_plist)
        .arg("-o")
        .arg(&output)
        .arg(&source)
        .status()
        .expect("xcrun swiftc is required to build the macOS capture adapter");
    assert!(
        result.success(),
        "failed to compile the Core Audio capture helper"
    );
    println!("cargo:rustc-env=SAVIA_CAPTURE_HELPER={}", output.display());
}
