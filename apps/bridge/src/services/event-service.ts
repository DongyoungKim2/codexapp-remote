import type { ThreadEvent, ThreadEventType } from "@codex-remote/shared";

import { EventBus } from "./event-bus.js";
import { Store } from "./store.js";

export class EventService {
  constructor(
    private readonly store: Store,
    private readonly bus: EventBus
  ) {}

  async publish(
    threadId: string,
    type: ThreadEventType,
    payload: {
      title?: string | null;
      message?: string | null;
      data?: Record<string, unknown>;
    } = {}
  ): Promise<ThreadEvent> {
    const event = await this.store.appendEvent(threadId, {
      threadId,
      type,
      title: payload.title ?? null,
      message: payload.message ?? null,
      data: payload.data ?? {}
    });
    this.bus.publish(event);
    return event;
  }

  async list(threadId: string, afterSequence = 0): Promise<ThreadEvent[]> {
    return this.store.listEvents(threadId, afterSequence);
  }

  subscribe(threadId: string, listener: (event: ThreadEvent) => void): () => void {
    return this.bus.subscribe(threadId, listener);
  }
}
