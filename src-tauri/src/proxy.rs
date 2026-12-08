//! 系统代理发现：给一个地址，回去那里的请求该走的代理（[`for_url`]）。检查更新（update.rs）用它。
//!
//! - 环境变量（`HTTPS_PROXY` 等）里的代理优先，只配环境变量 `NO_PROXY` 里的排除项。
//! - 没有就用系统设置里的代理：Windows 读注册表，macOS 读 `scutil --proxy`，都只用 HTTPS 那一项；
//!   系统设置里的排除项（按系统的通配写法匹配）和环境变量 `NO_PROXY` 里的都照样直连。从访达或程序坞打开的
//!   Mac 应用拿不到终端里设的环境变量，所以 Mac 上实际靠的是系统设置这一步。
//! - Linux 只认环境变量。
//! - 读不出来或格式不认识，当作没有代理，请求照常直连。PAC 自动配置和 SOCKS 代理不管。
//! - ureq 不开 `win-system-proxy`：它把 Windows 系统设置里的排除项套到环境变量代理上，也读不懂按协议分开的代理写法
//!   （Cargo.toml 写着，测试守着）。

/// 去 `url` 的请求走哪个代理；空就直连。
pub fn for_url(url: &str) -> Option<ureq::Proxy> {
    pick_proxy(ureq::Proxy::try_from_env(), || {
        let no_proxy = std::env::var("NO_PROXY")
            .or_else(|_| std::env::var("no_proxy"))
            .ok();
        build_system_proxy(system_proxy()?, url, no_proxy.as_deref())
    })
}

/// 有环境变量里的代理就用它，不再读系统设置（macOS 上读一次要起一个子进程）。
fn pick_proxy(
    from_env: Option<ureq::Proxy>,
    system: impl FnOnce() -> Option<ureq::Proxy>,
) -> Option<ureq::Proxy> {
    from_env.or_else(system)
}

/// 系统设置里给 HTTPS 请求用的代理。
#[derive(Debug, PartialEq)]
struct SystemProxy {
    /// `主机:端口`，或带上连代理用的协议：`https://主机:端口`。
    address: String,
    /// 系统设置里不走代理的主机。
    exceptions: Vec<String>,
}

/// 用系统设置里的代理给去 `url` 的请求建 ureq 的代理；返回空就直连。
///
/// - `url` 的主机命中系统设置里的排除项（按 `bypass_matches` 的通配写法）就直连。
/// - 只认 http / https 代理，要有主机和非零端口，否则当作没有代理。地址里带的账号密码保留。
/// - `no_proxy` 是环境变量 `NO_PROXY` 的值，交给 ureq 按它自己的写法匹配。
fn build_system_proxy(
    found: SystemProxy,
    url: &str,
    no_proxy: Option<&str>,
) -> Option<ureq::Proxy> {
    let host = url
        .parse::<ureq::http::Uri>()
        .ok()?
        .host()?
        .to_ascii_lowercase();
    if found
        .exceptions
        .iter()
        .any(|pattern| bypass_matches(pattern, &host))
    {
        return None;
    }
    let address = if found.address.contains("://") {
        found.address
    } else {
        format!("http://{}", found.address)
    };
    let parsed = ureq::Proxy::new(&address).ok()?;
    let protocol = parsed.protocol();
    if !matches!(
        protocol,
        ureq::ProxyProtocol::Http | ureq::ProxyProtocol::Https
    ) || parsed.host().is_empty()
    {
        return None;
    }
    let port = parsed.uri().port_u16().filter(|port| *port != 0)?;
    let mut proxy = ureq::Proxy::builder(protocol)
        .host(parsed.host())
        .port(port);
    if let Some(username) = parsed.username() {
        proxy = proxy.username(username);
    }
    if let Some(password) = parsed.password() {
        proxy = proxy.password(password);
    }
    for exception in no_proxy.unwrap_or_default().split(',') {
        let exception = exception.trim();
        if !exception.is_empty() {
            proxy = proxy.no_proxy(exception);
        }
    }
    proxy.build().ok()
}

/// 系统设置里的一条排除项是否命中主机。两个系统都用同一种写法：`*` 代表任意一段字符
/// （可以在开头、中间、结尾，例如 `*.local`、`127.*`、`*github*`），不分大小写，整个主机名
/// 都要对上。前面写了 `http://` / `https://` 的照样认。`192.168.0.0/16` 这类网段写法
/// 对不上主机名，等于不生效（GitHub 是域名，用不上它）。
fn bypass_matches(pattern: &str, host: &str) -> bool {
    let pattern = pattern.trim().to_ascii_lowercase();
    let pattern = pattern
        .strip_prefix("https://")
        .or_else(|| pattern.strip_prefix("http://"))
        .unwrap_or(&pattern);
    if pattern.is_empty() {
        return false;
    }
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or_default();
    let Some(mut rest) = host.strip_prefix(first) else {
        return false;
    };
    let others: Vec<&str> = parts.collect();
    let Some((last, middle)) = others.split_last() else {
        return rest.is_empty();
    };
    for piece in middle {
        match rest.find(piece) {
            Some(at) => rest = &rest[at + piece.len()..],
            None => return false,
        }
    }
    rest.ends_with(last)
}

#[cfg(target_os = "macos")]
fn system_proxy() -> Option<SystemProxy> {
    let output = std::process::Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    proxy_from_scutil(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(windows)]
fn system_proxy() -> Option<SystemProxy> {
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    let settings = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            KEY_READ,
        )
        .ok()?;
    let enabled = settings
        .get_value::<u32, _>("ProxyEnable")
        .is_ok_and(|enable| enable == 1);
    let server: String = settings.get_value("ProxyServer").unwrap_or_default();
    let overrides: String = settings.get_value("ProxyOverride").unwrap_or_default();
    proxy_from_windows(enabled, &server, &overrides)
}

/// Linux 不读系统设置里的代理。
#[cfg(not(any(target_os = "macos", windows)))]
fn system_proxy() -> Option<SystemProxy> {
    None
}

/// 从 `scutil --proxy` 的输出里读 HTTPS 代理（系统设置里的「安全网页代理」）。
///
/// 检查更新只发 HTTPS 请求，系统对 HTTPS 请求也只用这一项，所以只开了 HTTP 代理时不用它。
/// 只看最外层的键：`__SCOPED__` 里是各网卡自己的设置，最外层才是正在生效的那份。
/// `ExceptionsList` 是系统设置里「忽略这些主机的代理设置」。
#[cfg(any(target_os = "macos", test))]
fn proxy_from_scutil(output: &str) -> Option<SystemProxy> {
    let mut depth = 0usize;
    let mut in_exceptions = false;
    let (mut enabled, mut host, mut port) = (false, None, None);
    let mut exceptions = Vec::new();
    for line in output.lines().map(str::trim) {
        if line == "}" {
            depth = depth.saturating_sub(1);
            in_exceptions = false;
            continue;
        }
        if let Some((key, value)) = line.split_once(" : ") {
            match (depth, key) {
                (1, "HTTPSEnable") => enabled = value == "1",
                (1, "HTTPSProxy") => host = Some(value),
                (1, "HTTPSPort") => port = Some(value),
                (1, "ExceptionsList") => in_exceptions = true,
                (2, _) if in_exceptions => exceptions.push(value.to_string()),
                _ => {}
            }
        }
        if line.ends_with('{') {
            depth += 1;
        }
    }
    if !enabled {
        return None;
    }
    let host = host.filter(|host| !host.is_empty())?;
    let port = port?.parse::<u16>().ok().filter(|port| *port != 0)?;
    Some(SystemProxy {
        address: format!("{host}:{port}"),
        exceptions,
    })
}

/// 从 Windows 注册表的三项读 HTTPS 代理：`ProxyEnable`、`ProxyServer`、`ProxyOverride`。
///
/// `ProxyServer` 有两种写法：所有协议共用一个（`主机:端口`），或按协议分开
/// （`http=主机:端口;https=主机:端口;socks=…`），后者只用 `https=` 那一项，没有就直连。
/// 每一项都可以带上连代理用的协议（`https://主机:端口`）；省略端口时用这个协议的默认端口
/// （http 80、https 443），和系统一样。`ProxyOverride` 用分号分隔，
/// `<local>` 指不带点的内网主机名，GitHub 用不上，跳过。系统代理关着时排除项也不用。
#[cfg(any(windows, test))]
fn proxy_from_windows(enabled: bool, server: &str, overrides: &str) -> Option<SystemProxy> {
    if !enabled {
        return None;
    }
    let server = server.trim();
    let address = if server.contains('=') {
        server.split(';').find_map(|entry| {
            let (protocol, address) = entry.split_once('=')?;
            protocol
                .trim()
                .eq_ignore_ascii_case("https")
                .then(|| address.trim())
        })?
    } else {
        server
    };
    if address.is_empty() {
        return None;
    }
    let (scheme, host_port) = address.split_once("://").unwrap_or(("http", address));
    let address = if host_port.contains(':') {
        address.to_string()
    } else {
        let port = if scheme.eq_ignore_ascii_case("https") {
            443
        } else {
            80
        };
        format!("{address}:{port}")
    };
    let exceptions = overrides
        .split(';')
        .map(str::trim)
        .filter(|entry| !entry.is_empty() && *entry != "<local>")
        .map(str::to_string)
        .collect();
    Some(SystemProxy {
        address,
        exceptions,
    })
}

#[cfg(test)]
mod tests;
