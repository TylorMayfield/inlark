//! Reverse ADB relay. Docker publishes only a random loopback port; the host's
//! authenticated ADB server never listens on the LAN or changes its configuration.
use crate::repository_checks::model::Result;
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, Shutdown, SocketAddr, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

pub(super) struct Bridge {
    stop: Arc<AtomicBool>,
    workers: Vec<JoinHandle<()>>,
}

fn endpoint(value: Option<&str>) -> Result<SocketAddr> {
    let value = value.unwrap_or("tcp:127.0.0.1:5037");
    let rest = value
        .strip_prefix("tcp:")
        .ok_or("Headless tests need a local TCP ADB server. Check ADB_SERVER_SOCKET.")?;
    let (host, port) = rest
        .rsplit_once(':')
        .ok_or("The local ADB server address is invalid.")?;
    if !matches!(host, "localhost" | "127.0.0.1") {
        return Err("Headless tests connect only to a local ADB server. Check ADB_SERVER_SOCKET.");
    }
    let port: u16 = port
        .parse()
        .ok()
        .filter(|port| *port > 0)
        .ok_or("The local ADB server port is invalid.")?;
    Ok(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
}

fn relay(mut from: TcpStream, mut to: TcpStream, stop: &AtomicBool) {
    let _ = from.set_read_timeout(Some(Duration::from_millis(200)));
    let _ = to.set_write_timeout(Some(Duration::from_secs(2)));
    let mut buffer = [0; 65536];
    while !stop.load(Ordering::Relaxed) {
        match from.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) if to.write_all(&buffer[..count]).is_err() => break,
            Ok(_) => {}
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                continue
            }
            Err(_) => break,
        }
    }
    let _ = to.shutdown(Shutdown::Write);
}

impl Bridge {
    pub(super) fn start(port: u16) -> Result<Self> {
        let server = endpoint(std::env::var("ADB_SERVER_SOCKET").ok().as_deref())?;
        Ok(Self::start_with_server(port, server))
    }
    fn start_with_server(port: u16, server: SocketAddr) -> Self {
        let ingress = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
        let stop = Arc::new(AtomicBool::new(false));
        let workers = (0..16)
            .map(|_| {
                let stop = stop.clone();
                thread::spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        let Ok(mut tunnel) =
                            TcpStream::connect_timeout(&ingress, Duration::from_millis(300))
                        else {
                            thread::sleep(Duration::from_millis(100));
                            continue;
                        };
                        let _ = tunnel.set_read_timeout(Some(Duration::from_millis(200)));
                        let mut ready = [0];
                        loop {
                            if stop.load(Ordering::Relaxed) {
                                return;
                            }
                            match tunnel.read(&mut ready) {
                                Ok(1) if ready == [1] => break,
                                Err(error)
                                    if matches!(
                                        error.kind(),
                                        std::io::ErrorKind::WouldBlock
                                            | std::io::ErrorKind::TimedOut
                                    ) =>
                                {
                                    continue
                                }
                                _ => return,
                            }
                        }
                        let Ok(adb) = TcpStream::connect_timeout(&server, Duration::from_secs(2))
                        else {
                            continue;
                        };
                        let (Ok(incoming), Ok(outgoing)) = (adb.try_clone(), tunnel.try_clone())
                        else {
                            continue;
                        };
                        let reverse_stop = stop.clone();
                        let reverse =
                            thread::spawn(move || relay(incoming, outgoing, &reverse_stop));
                        relay(tunnel, adb, &stop);
                        let _ = reverse.join();
                    }
                })
            })
            .collect();
        Self { stop, workers }
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_loopback_adb_and_preserves_custom_ports() {
        assert_eq!(endpoint(Some("tcp:localhost:5038")).unwrap().port(), 5038);
        assert_eq!(endpoint(None).unwrap().ip(), Ipv4Addr::LOCALHOST);
        for invalid in [
            "tcp:0.0.0.0:5037",
            "tcp:example.com:5037",
            "localfilesystem:/tmp/adb",
            "tcp:localhost:0",
        ] {
            assert!(endpoint(Some(invalid)).is_err());
        }
    }
    #[test]
    fn relays_bidirectional_binary_traffic_and_stops_idle_workers() {
        use std::net::TcpListener;
        let server = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let ingress = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let bridge = Bridge::start_with_server(
            ingress.local_addr().unwrap().port(),
            server.local_addr().unwrap(),
        );
        let (mut tunnel, _) = ingress.accept().unwrap();
        tunnel
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        tunnel.write_all(&[1]).unwrap();
        let (mut adb, _) = server.accept().unwrap();
        adb.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        tunnel.write_all(b"\0ADB\xff").unwrap();
        let mut request = [0; 5];
        adb.read_exact(&mut request).unwrap();
        assert_eq!(&request, b"\0ADB\xff");
        adb.write_all(b"OKAY").unwrap();
        let mut response = [0; 4];
        tunnel.read_exact(&mut response).unwrap();
        assert_eq!(&response, b"OKAY");
        let started = std::time::Instant::now();
        drop(bridge);
        assert!(started.elapsed() < Duration::from_secs(4));
    }
}
