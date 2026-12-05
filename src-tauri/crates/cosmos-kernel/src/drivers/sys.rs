use crate::error::{KernelError, Result};
use crate::uapi::{
    ComponentInfo, CpuCore, CpuInfo, DiskInfo, MemoryInfo, NetInterface, ProcessInfo, SysSnapshot,
};
use std::collections::BTreeMap;
use std::fs;
use std::sync::Mutex;
use std::time::Duration;
use sysinfo::{Components, Disks, ProcessesToUpdate, System};

pub struct SysDriver {
    system: Mutex<System>,
    started: std::time::Instant,
}

impl SysDriver {
    pub fn new() -> Result<Self> {
        let mut system = System::new_all().map_err(|error| KernelError::Internal(error.to_string()))?;
        system.refresh_cpu_all();
        system.refresh_memory();
        Ok(Self {
            system: Mutex::new(system),
            started: std::time::Instant::now(),
        })
    }

    pub fn snapshot(&self) -> Result<SysSnapshot> {
        let mut system = self
            .system
            .lock()
            .map_err(|_| KernelError::Internal("system driver lock poisoned".into()))?;
        system.refresh_memory();
        system.refresh_cpu_all();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::everything(),
        );

        let cpu_usage = system.global_cpu_usage();
        let cores: Vec<CpuCore> = system
            .cpus()
            .iter()
            .enumerate()
            .map(|(id, cpu)| CpuCore {
                id,
                name: cpu.name().to_string(),
                usage: cpu.usage(),
                frequency_mhz: cpu.frequency(),
            })
            .collect();
        let brand = cores
            .first()
            .map(|core| core.name.clone())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "Unknown CPU".into());
        let frequency = cores.iter().map(|core| core.frequency_mhz).max().unwrap_or(0);

        let total_memory = system.total_memory();
        let used_memory = system.used_memory();
        let memory = MemoryInfo {
            total: total_memory,
            used: used_memory,
            free: system.free_memory(),
            available: system.available_memory(),
            percent: percent(used_memory, total_memory),
        };
        let total_swap = system.total_swap();
        let used_swap = system.used_swap();
        let swap = MemoryInfo {
            total: total_swap,
            used: used_swap,
            free: total_swap.saturating_sub(used_swap),
            available: total_swap.saturating_sub(used_swap),
            percent: percent(used_swap, total_swap),
        };

        let mut processes: Vec<ProcessInfo> = system
            .processes()
            .iter()
            .map(|(pid, process)| ProcessInfo {
                pid: pid.as_u32(),
                name: process.name().to_string_lossy().to_string(),
                cpu: process.cpu_usage(),
                memory: process.memory(),
                status: format!("{:?}", process.status()),
                run_time: process.run_time(),
            })
            .collect();
        processes.sort_by(|a, b| {
            b.cpu
                .partial_cmp(&a.cpu)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.memory.cmp(&a.memory))
        });
        let process_count = processes.len();
        processes.truncate(48);

        let disks = Disks::new_with_refreshed_list()
            .map(|disks| {
                disks
                    .iter()
                    .map(|disk| {
                        let total = disk.total_space();
                        let available = disk.available_space();
                        DiskInfo {
                            name: disk.name().to_string_lossy().to_string(),
                            mount: disk.mount_point().display().to_string(),
                            file_system: disk.file_system().to_string_lossy().to_string(),
                            total,
                            available,
                            used: total.saturating_sub(available),
                            percent: percent(total.saturating_sub(available), total),
                            removable: disk.is_removable(),
                            kind: format!("{:?}", disk.kind()),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        let components = Components::new_with_refreshed_list()
            .map(|components| {
                components
                    .iter()
                    .map(|component| ComponentInfo {
                        label: component.label().to_string(),
                        temperature: component.temperature(),
                        max: component.max(),
                        critical: component.critical(),
                    })
                    .collect()
            })
            .unwrap_or_default();

        let load = System::load_average().map(|value| [value.one, value.five, value.fifteen]).unwrap_or([0.0, 0.0, 0.0]);
        let uptime_secs = System::uptime().unwrap_or(0);

        Ok(SysSnapshot {
            hostname: System::host_name().unwrap_or_else(|_| "cosmos".into()),
            os: System::name().unwrap_or_else(|_| "Linux".into()),
            os_version: System::long_os_version().unwrap_or_else(|_| "Unknown".into()),
            kernel: System::kernel_version().unwrap_or_else(|_| "Unknown".into()),
            arch: std::env::consts::ARCH.to_string(),
            uptime_secs,
            boot_time: System::boot_time().unwrap_or(0),
            cpu: CpuInfo {
                brand,
                count: cores.len(),
                physical: System::physical_core_count().unwrap_or(cores.len()),
                usage: cpu_usage,
                frequency_mhz: frequency,
                cores,
            },
            memory,
            swap,
            disks,
            components,
            processes,
            process_count,
            load,
            network: network_interfaces(),
        })
    }

    pub fn probe_interval(&self) -> Duration {
        sysinfo::MINIMUM_CPU_UPDATE_INTERVAL
    }

    pub fn driver_uptime(&self) -> u64 {
        self.started.elapsed().as_secs()
    }
}

fn percent(used: u64, total: u64) -> f32 {
    if total == 0 {
        0.0
    } else {
        (used as f64 / total as f64 * 100.0) as f32
    }
}

pub fn network_interfaces() -> Vec<NetInterface> {
    let mut grouped: BTreeMap<String, NetInterface> = BTreeMap::new();
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            let entry = grouped
                .entry(interface.name.clone())
                .or_insert_with(|| NetInterface {
                    name: interface.name.clone(),
                    mac: read_trim(&format!(
                        "/sys/class/net/{}/address",
                        interface.name
                    )),
                    ipv4: Vec::new(),
                    ipv6: Vec::new(),
                    rx_bytes: read_u64(&format!(
                        "/sys/class/net/{}/statistics/rx_bytes",
                        interface.name
                    )),
                    tx_bytes: read_u64(&format!(
                        "/sys/class/net/{}/statistics/tx_bytes",
                        interface.name
                    )),
                    state: read_trim(&format!("/sys/class/net/{}/operstate", interface.name))
                        .unwrap_or_else(|| {
                            if interface.is_oper_up() {
                                "up".into()
                            } else {
                                "down".into()
                            }
                        }),
                });
            match interface.addr {
                if_addrs::IfAddr::V4(address) => {
                    let value = address.ip.to_string();
                    if !entry.ipv4.contains(&value) {
                        entry.ipv4.push(value);
                    }
                }
                if_addrs::IfAddr::V6(address) => {
                    let value = address.ip.to_string();
                    if !entry.ipv6.contains(&value) {
                        entry.ipv6.push(value);
                    }
                }
            }
        }
    }
    let mut result: Vec<_> = grouped.into_values().collect();
    result.sort_by(|a, b| {
        let loop_a = a.name == "lo";
        let loop_b = b.name == "lo";
        loop_a.cmp(&loop_b).then_with(|| a.name.cmp(&b.name))
    });
    result
}

fn read_trim(path: &str) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn read_u64(path: &str) -> u64 {
    read_trim(path)
        .and_then(|value| value.parse().ok())
        .unwrap_or(0)
}
