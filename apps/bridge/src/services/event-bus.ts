import type { RunEvent } from "@codex-remote/shared";

type Listener = (event: RunEvent) => void;

export class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  publish(event: RunEvent): void {
    const listeners = this.listeners.get(event.runId);
    if (!listeners) {
      return;
    }

    for (const listener of listeners) {
      listener(event);
    }
  }

  subscribe(runId: string, listener: Listener): () => void {
    const listeners = this.listeners.get(runId) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(runId, listeners);

    return () => {
      const current = this.listeners.get(runId);
      if (!current) {
        return;
      }

      current.delete(listener);
      if (!current.size) {
        this.listeners.delete(runId);
      }
    };
  }

  toAsyncIterable(runId: string): AsyncIterable<RunEvent> {
    const queue: RunEvent[] = [];
    let resolvePending: ((value: IteratorResult<RunEvent>) => void) | null = null;

    const unsubscribe = this.subscribe(runId, (event) => {
      if (resolvePending) {
        resolvePending({ done: false, value: event });
        resolvePending = null;
        return;
      }

      queue.push(event);
    });

    return {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (queue.length) {
              const event = queue.shift();
              return Promise.resolve({
                done: false,
                value: event!
              });
            }

            return new Promise<IteratorResult<RunEvent>>((resolve) => {
              resolvePending = resolve;
            });
          },
          return() {
            unsubscribe();
            return Promise.resolve({ done: true, value: undefined });
          }
        };
      }
    };
  }
}

