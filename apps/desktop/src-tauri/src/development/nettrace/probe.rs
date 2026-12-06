//! Zero-admin native ICMP traceroute prober using Windows `IcmpSendEcho2` (iphlpapi.dll).

use super::types::{HopSample, ReplyKind};
use std::io;
use std::net::Ipv4Addr;
use std::time::Duration;

pub const MAX_TTL: u8 = 30;

#[derive(Debug, Clone)]
pub struct RoundSpec {
    pub dst: Ipv4Addr,
    pub max_ttl: u8,
    pub timeout: Duration,
    pub payload: u16,
    pub send_gap: Duration,
}

pub trait Prober: Send {
    fn round(&mut self, spec: &RoundSpec) -> io::Result<Vec<HopSample>>;
}

pub fn new_prober() -> io::Result<Box<dyn Prober>> {
    #[cfg(windows)]
    {
        Ok(Box::new(win::WinIcmpProber::open()?))
    }
    #[cfg(not(windows))]
    {
        Ok(Box::new(StubProber))
    }
}

#[cfg(not(windows))]
struct StubProber;

#[cfg(not(windows))]
impl Prober for StubProber {
    fn round(&mut self, spec: &RoundSpec) -> io::Result<Vec<HopSample>> {
        let max_ttl = spec.max_ttl.clamp(1, MAX_TTL);
        Ok((1..=max_ttl)
            .map(|ttl| HopSample::lost(ttl, ReplyKind::Error))
            .collect())
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::net::IpAddr;
    use std::ptr::{null, null_mut};
    use std::time::Instant;

    type Handle = *mut c_void;

    const INVALID_HANDLE: Handle = -1isize as Handle;
    const ERROR_IO_PENDING: u32 = 997;
    const WAIT_OBJECT_0: u32 = 0;
    const WAIT_TIMEOUT: u32 = 0x0000_0102;
    const INFINITE: u32 = 0xFFFF_FFFF;

    const IP_SUCCESS: u32 = 0;
    const IP_DEST_NET_UNREACHABLE: u32 = 11002;
    const IP_DEST_HOST_UNREACHABLE: u32 = 11003;
    const IP_DEST_PROT_UNREACHABLE: u32 = 11004;
    const IP_DEST_PORT_UNREACHABLE: u32 = 11005;
    const IP_REQ_TIMED_OUT: u32 = 11010;
    const IP_TTL_EXPIRED_TRANSIT: u32 = 11013;
    const IP_TTL_EXPIRED_REASSEM: u32 = 11014;

    #[repr(C)]
    struct IpOptionInformation {
        ttl: u8,
        tos: u8,
        flags: u8,
        options_size: u8,
        options_data: *mut u8,
    }

    #[repr(C)]
    struct IcmpEchoReply {
        address: u32,
        status: u32,
        round_trip_time: u32,
        data_size: u16,
        reserved: u16,
        data: *mut c_void,
        options: IpOptionInformation,
    }

    #[link(name = "iphlpapi")]
    extern "system" {
        fn IcmpCreateFile() -> Handle;
        fn IcmpCloseHandle(handle: Handle) -> i32;
        fn IcmpSendEcho2(
            icmp_handle: Handle,
            event: Handle,
            apc_routine: *const c_void,
            apc_context: *const c_void,
            destination_address: u32,
            request_data: *const c_void,
            request_size: u16,
            request_options: *const IpOptionInformation,
            reply_buffer: *mut c_void,
            reply_size: u32,
            timeout: u32,
        ) -> u32;
        fn IcmpParseReplies(reply_buffer: *mut c_void, reply_size: u32) -> u32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateEventW(
            attrs: *const c_void,
            manual_reset: i32,
            initial_state: i32,
            name: *const u16,
        ) -> Handle;
        fn WaitForMultipleObjects(
            count: u32,
            handles: *const Handle,
            wait_all: i32,
            millis: u32,
        ) -> u32;
        fn CloseHandle(handle: Handle) -> i32;
        fn GetLastError() -> u32;
    }

    struct Event(Handle);
    impl Event {
        fn new() -> io::Result<Self> {
            let h = unsafe { CreateEventW(null(), 1, 0, null()) };
            if h.is_null() {
                Err(io::Error::last_os_error())
            } else {
                Ok(Self(h))
            }
        }
    }
    impl Drop for Event {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    struct Pending {
        ttl: u8,
        sent_at: Instant,
        event: Event,
        reply: Vec<u8>,
        done: bool,
    }

    /// Never free reply buffers while the Windows kernel may still write into them.
    impl Drop for Pending {
        fn drop(&mut self) {
            if !self.done {
                let h = self.event.0;
                unsafe {
                    WaitForMultipleObjects(1, &h, 1, INFINITE);
                }
            }
        }
    }

    pub struct WinIcmpProber {
        handle: Handle,
    }

    unsafe impl Send for WinIcmpProber {}

    impl WinIcmpProber {
        pub fn open() -> io::Result<Self> {
            let handle = unsafe { IcmpCreateFile() };
            if handle == INVALID_HANDLE || handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            Ok(Self { handle })
        }
    }

    impl Drop for WinIcmpProber {
        fn drop(&mut self) {
            unsafe {
                IcmpCloseHandle(self.handle);
            }
        }
    }

    impl Prober for WinIcmpProber {
        fn round(&mut self, spec: &RoundSpec) -> io::Result<Vec<HopSample>> {
            let max_ttl = spec.max_ttl.clamp(1, MAX_TTL);
            let dst_u32 = u32::from_ne_bytes(spec.dst.octets());
            let timeout_ms = spec.timeout.as_millis().clamp(50, 60_000) as u32;
            let payload_len = spec.payload.clamp(8, 1400);
            let payload = vec![0x57u8; usize::from(payload_len)];
            let reply_size = (size_of::<IcmpEchoReply>() + usize::from(payload_len) + 32) as u32;

            let mut results: Vec<HopSample> = (1..=max_ttl)
                .map(|ttl| HopSample::lost(ttl, ReplyKind::Timeout))
                .collect();
            let mut pending: Vec<Pending> = Vec::with_capacity(usize::from(max_ttl));

            for ttl in 1..=max_ttl {
                if ttl > 1 && !spec.send_gap.is_zero() {
                    std::thread::sleep(spec.send_gap);
                }
                let event = Event::new()?;
                let mut reply = vec![0u8; reply_size as usize];
                let opts = IpOptionInformation {
                    ttl,
                    tos: 0,
                    flags: 0,
                    options_size: 0,
                    options_data: null_mut(),
                };
                let sent_at = Instant::now();
                let count = unsafe {
                    IcmpSendEcho2(
                        self.handle,
                        event.0,
                        null(),
                        null(),
                        dst_u32,
                        payload.as_ptr().cast(),
                        payload_len,
                        &opts,
                        reply.as_mut_ptr().cast(),
                        reply_size,
                        timeout_ms,
                    )
                };
                if count > 0 {
                    let elapsed = sent_at.elapsed();
                    results[usize::from(ttl - 1)] = parse_reply(ttl, &reply, elapsed);
                } else {
                    let err = unsafe { GetLastError() };
                    if err == ERROR_IO_PENDING {
                        pending.push(Pending {
                            ttl,
                            sent_at,
                            event,
                            reply,
                            done: false,
                        });
                    } else {
                        results[usize::from(ttl - 1)] = HopSample::lost(ttl, ReplyKind::Error);
                    }
                }
            }

            let deadline = Instant::now() + spec.timeout + Duration::from_millis(500);
            while pending.iter().any(|p| !p.done) {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    break;
                }
                let active_idx: Vec<usize> = pending
                    .iter()
                    .enumerate()
                    .filter_map(|(i, p)| (!p.done).then_some(i))
                    .collect();
                let handles: Vec<Handle> = active_idx.iter().map(|&i| pending[i].event.0).collect();
                let wait_ms = remaining.as_millis().min(2000) as u32;
                let w = unsafe {
                    WaitForMultipleObjects(handles.len() as u32, handles.as_ptr(), 0, wait_ms)
                };
                if w == WAIT_TIMEOUT {
                    continue;
                }
                if w < WAIT_OBJECT_0 || (w - WAIT_OBJECT_0) as usize >= active_idx.len() {
                    break;
                }
                let p_idx = active_idx[(w - WAIT_OBJECT_0) as usize];
                let p = &mut pending[p_idx];
                p.done = true;
                let elapsed = p.sent_at.elapsed();
                let parsed = unsafe {
                    IcmpParseReplies(p.reply.as_mut_ptr().cast(), p.reply.len() as u32)
                };
                if parsed > 0 {
                    results[usize::from(p.ttl - 1)] = parse_reply(p.ttl, &p.reply, elapsed);
                } else {
                    results[usize::from(p.ttl - 1)] = HopSample::lost(p.ttl, ReplyKind::Timeout);
                }
            }

            // Wait for any stragglers briefly on drop (already bounded by kernel timeout).
            Ok(results)
        }
    }

    fn parse_reply(ttl: u8, buf: &[u8], elapsed: Duration) -> HopSample {
        if buf.len() < size_of::<IcmpEchoReply>() {
            return HopSample::lost(ttl, ReplyKind::Error);
        }
        let rec = unsafe { &*(buf.as_ptr() as *const IcmpEchoReply) };
        let ip = IpAddr::V4(Ipv4Addr::from(rec.address.to_ne_bytes()));
        let rtt_us = elapsed.as_micros().min(u128::from(u32::MAX)) as u32;
        let rtt_us = if rtt_us == 0 {
            rec.round_trip_time.saturating_mul(1000)
        } else {
            rtt_us
        };

        match rec.status {
            IP_SUCCESS => HopSample {
                ttl,
                addr: Some(ip),
                rtt_us: Some(rtt_us),
                kind: ReplyKind::Echo,
            },
            IP_TTL_EXPIRED_TRANSIT | IP_TTL_EXPIRED_REASSEM => HopSample {
                ttl,
                addr: Some(ip),
                rtt_us: Some(rtt_us),
                kind: ReplyKind::TimeExceeded,
            },
            IP_DEST_NET_UNREACHABLE
            | IP_DEST_HOST_UNREACHABLE
            | IP_DEST_PROT_UNREACHABLE
            | IP_DEST_PORT_UNREACHABLE => HopSample {
                ttl,
                addr: Some(ip),
                rtt_us: None,
                kind: ReplyKind::Unreachable,
            },
            IP_REQ_TIMED_OUT => HopSample::lost(ttl, ReplyKind::Timeout),
            _ => HopSample::lost(ttl, ReplyKind::Error),
        }
    }
}
