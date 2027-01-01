//! Roughly where this Mac is, for the weather. macOS asks first, and only a rounded place leaves
//! this file.
use serde::Serialize;

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Place {
    /// macOS was told not to share the location, or Location Services are off.
    Denied,
    Found {
        latitude: f64,
        longitude: f64,
    },
}

#[cfg(target_os = "macos")]
const FAILED: &str = "Couldn’t find your location.";

#[cfg(target_os = "macos")]
mod mac {
    use super::Place;
    use crate::weather::coarse;
    use objc2::{
        define_class, msg_send,
        rc::Retained,
        runtime::{NSObject, NSObjectProtocol, ProtocolObject},
        AnyThread, DefinedClass,
    };
    use objc2_core_location::{
        kCLLocationAccuracyThreeKilometers, CLAuthorizationStatus, CLError, CLLocation,
        CLLocationManager, CLLocationManagerDelegate,
    };
    use objc2_foundation::{NSArray, NSError};
    use std::{cell::RefCell, sync::mpsc::Sender};

    pub type Answer = Result<Place, &'static str>;

    pub struct Asked {
        answer: Sender<Answer>,
    }

    define_class!(
        // SAFETY: NSObject has no rules for its subclasses, and this has no Drop of its own.
        #[unsafe(super(NSObject))]
        #[name = "InlarkLocationDelegate"]
        #[ivars = Asked]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl CLLocationManagerDelegate for Delegate {
            #[unsafe(method(locationManagerDidChangeAuthorization:))]
            fn authorization_changed(&self, manager: &CLLocationManager) {
                match unsafe { manager.authorizationStatus() } {
                    // macOS is still asking, and calls this again with the answer.
                    CLAuthorizationStatus::NotDetermined => {}
                    CLAuthorizationStatus::Denied | CLAuthorizationStatus::Restricted => {
                        self.answer(Ok(Place::Denied))
                    }
                    _ => unsafe { manager.requestLocation() },
                }
            }

            #[unsafe(method(locationManager:didUpdateLocations:))]
            fn found(&self, _manager: &CLLocationManager, places: &NSArray<CLLocation>) {
                if let Some(place) = places.lastObject() {
                    let at = unsafe { place.coordinate() };
                    self.answer(Ok(Place::Found {
                        latitude: coarse(at.latitude),
                        longitude: coarse(at.longitude),
                    }));
                }
            }

            #[unsafe(method(locationManager:didFailWithError:))]
            fn failed(&self, _manager: &CLLocationManager, error: &NSError) {
                self.answer(if error.code() == CLError::Denied.0 {
                    Ok(Place::Denied)
                } else {
                    Err(super::FAILED)
                });
            }
        }
    );

    impl Delegate {
        fn new(answer: Sender<Answer>) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Asked { answer });
            unsafe { msg_send![super(this), init] }
        }
        fn answer(&self, answer: Answer) {
            // Nobody is listening any more after the first answer.
            let _ = self.ivars().answer.send(answer);
        }
    }

    thread_local! {
        // The manager only points at its delegate, so both are kept until the next question.
        static ASKING: RefCell<Option<(Retained<CLLocationManager>, Retained<Delegate>)>> =
            const { RefCell::new(None) };
    }

    /// Has to run on the main thread, which is where the answers arrive.
    pub fn ask(answer: Sender<Answer>) {
        let delegate = Delegate::new(answer);
        unsafe {
            let manager = CLLocationManager::new();
            manager.setDesiredAccuracy(kCLLocationAccuracyThreeKilometers);
            // Setting the delegate reports the current permission, which starts the rest.
            manager.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            if manager.authorizationStatus() == CLAuthorizationStatus::NotDetermined {
                manager.requestWhenInUseAuthorization();
            }
            ASKING.with(|asking| asking.replace(Some((manager, delegate))));
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn passes_on_an_answer() {
            // Asks macOS for nothing; only checks that its callbacks have somewhere to arrive.
            let (answer, answered) = std::sync::mpsc::channel();
            Delegate::new(answer).answer(Ok(Place::Denied));
            assert!(matches!(answered.recv().unwrap(), Ok(Place::Denied)));
        }
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn location_find(app: tauri::AppHandle) -> Result<Place, &'static str> {
    use std::{sync::mpsc, time::Duration};
    let (answer, answered) = mpsc::channel();
    app.run_on_main_thread(move || mac::ask(answer))
        .map_err(|_| FAILED)?;
    // The first use waits here while macOS asks.
    tauri::async_runtime::spawn_blocking(move || answered.recv_timeout(Duration::from_secs(60)))
        .await
        .map_err(|_| FAILED)?
        .map_err(|_| FAILED)?
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn location_find() -> Result<Place, &'static str> {
    Err("Search for your town instead.")
}

/// Opens the setting that lets inlark use this Mac's location.
#[tauri::command]
pub async fn location_permissions() -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    return open::that_detached(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices",
    )
    .map_err(|_| "Could not open System Settings.");
    #[cfg(not(target_os = "macos"))]
    Err("Only a Mac has this setting.")
}
