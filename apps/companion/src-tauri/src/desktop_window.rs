use tauri::{AppHandle, LogicalSize, Manager};

const INITIAL_WIDTH: u32 = 820;
const INITIAL_HEIGHT: u32 = 680;
const MIN_WIDTH: u32 = 320;
const MIN_HEIGHT: u32 = 460;

// Leave room for the window decorations and the system's screen edges.
fn fitted_size(work_width: u32, work_height: u32, scale: f64) -> (u32, u32) {
    let width = (f64::from(work_width) / scale).floor() as u32;
    let height = (f64::from(work_height) / scale).floor() as u32;
    (
        width.saturating_sub(32).clamp(MIN_WIDTH, INITIAL_WIDTH),
        height.saturating_sub(72).clamp(MIN_HEIGHT, INITIAL_HEIGHT),
    )
}

pub fn fit_initial_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area().size;
        let (width, height) = fitted_size(area.width, area.height, monitor.scale_factor());
        if width != INITIAL_WIDTH || height != INITIAL_HEIGHT {
            let _ = window.set_size(LogicalSize::new(f64::from(width), f64::from(height)));
            let _ = window.center();
        }
    }
}

#[cfg(target_os = "macos")]
pub fn install_menu_bar_icon(app: &AppHandle) {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let Some(icon) = app.default_window_icon().cloned() else {
        return;
    };
    let _ = TrayIconBuilder::with_id("companion")
        .icon(icon)
        .icon_as_template(true)
        .tooltip("Show Savia Companion")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                restore_main_window(tray.app_handle());
            }
        })
        .build(app);
}

#[cfg(target_os = "macos")]
pub fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_size_fits_available_logical_pixels() {
        assert_eq!(fitted_size(2880, 1800, 2.0), (820, 680));
        assert_eq!(fitted_size(1400, 1100, 2.0), (668, 478));
        assert_eq!(fitted_size(300, 400, 1.0), (320, 460));
    }

    #[test]
    fn configured_window_matches_initial_and_minimum_sizes() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &config["app"]["windows"][0];
        assert_eq!(window["width"], INITIAL_WIDTH);
        assert_eq!(window["height"], INITIAL_HEIGHT);
        assert_eq!(window["minWidth"], MIN_WIDTH);
        assert_eq!(window["minHeight"], MIN_HEIGHT);
        assert_eq!(window["skipTaskbar"], false);
    }
}
