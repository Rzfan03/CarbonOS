use crate::uapi::{KernelEvent, LogEvent};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::broadcast;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<KernelEvent>,
}

impl EventBus {
    pub fn new(capacity: usize) -> Self {
        let (tx, _) = broadcast::channel(capacity);
        Self { tx }
    }

    pub fn publish(&self, event: KernelEvent) {
        // A send error simply means nobody is subscribed yet.
        let _ = self.tx.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<KernelEvent> {
        self.tx.subscribe()
    }

    pub fn log(&self, level: &str, scope: &str, message: impl Into<String>) {
        self.publish(KernelEvent::Log(LogEvent {
            level: level.to_string(),
            scope: scope.to_string(),
            message: message.into(),
            at: now_ms(),
        }));
    }
}
