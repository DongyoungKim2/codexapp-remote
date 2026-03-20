import type { ThreadEvent } from "@codex-remote/shared";

type Listener = (event: ThreadEvent) => void;

export class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  publish(event: ThreadEvent): void {
    const listeners = this.listeners.get(event.threadId);
    if (!listeners) {
      return;
    }

    for (const listener of listeners) {
      listener(event);
    }
  }

  subscribe(threadId: string, listener: Listener): () => void {
    const listeners = this.listeners.get(threadId) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(threadId, listeners);

    return () => {
      const current = this.listeners.get(threadId);
      if (!current) {
        return;
      }

      current.delete(listener);
      if (!current.size) {
        this.listeners.delete(threadId);
      }
    };
  }
}
