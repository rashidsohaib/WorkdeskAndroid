//! Android has no /etc/resolv.conf, so a static binary cannot resolve names by itself.
//! The app shell answers on 127.0.0.1:$WD_RESOLVER with Android's own resolver (follows VPN and Private DNS).
use std::{
    io::{BufRead, BufReader, Write},
    net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs},
    time::Duration,
};

fn lookup(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    if let Some(p) = std::env::var("WD_RESOLVER").ok().and_then(|p| p.parse::<u16>().ok()) {
        let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], p)), Duration::from_secs(5)).map_err(|e| e.to_string())?;
        let _ = s.set_read_timeout(Some(Duration::from_secs(20)));
        let token = std::env::var("WD_RESOLVER_TOKEN").unwrap_or_default();
        s.write_all(format!("{token} {host}\n").as_bytes()).map_err(|e| e.to_string())?;
        let mut line = String::new();
        BufReader::new(s).read_line(&mut line).map_err(|e| e.to_string())?;
        return Ok(line.split_whitespace().filter_map(|a| a.parse::<IpAddr>().ok()).map(|a| SocketAddr::new(a, port)).collect());
    }
    Ok((host, port).to_socket_addrs().map_err(|e| e.to_string())?.collect())
}

/// TCP connection to `host:port`, trying each address in turn.
pub fn tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let mut last = format!("Cannot find {host}. Check the internet connection.");
    for a in lookup(host, port)? {
        match TcpStream::connect_timeout(&a, Duration::from_secs(15)) {
            Ok(s) => return Ok(s),
            Err(e) => last = format!("Cannot connect to {host}: {e}"),
        }
    }
    Err(last)
}

/// First address of `host`, for libraries that open their own socket.
pub fn address(host: &str, port: u16) -> Result<String, String> {
    let s = tcp(host, port)?;
    Ok(s.peer_addr().map_err(|e| e.to_string())?.ip().to_string())
}
