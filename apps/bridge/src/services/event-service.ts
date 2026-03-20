import type { ArtifactKind, RunEvent, RunEventType } from "@codex-remote/shared";

import { EventBus } from "./event-bus.js";
import { Store } from "./store.js";

export class EventService {
  constructor(
    private readonly store: Store,
    private readonly bus: EventBus
  ) {}

  async publish(
    runId: string,
    type: RunEventType,
    payload: {
      title?: string | null;
      message?: string | null;
      data?: Record<string, unknown>;
    } = {}
  ): Promise<RunEvent> {
    const event = await this.store.appendEvent(runId, {
      runId,
      type,
      title: payload.title ?? null,
      message: payload.message ?? null,
      data: payload.data ?? {}
    });
    this.bus.publish(event);
    return event;
  }

  async list(runId: string, afterSequence = 0): Promise<RunEvent[]> {
    return this.store.listEvents(runId, afterSequence);
  }

  async putArtifact(runId: string, kind: ArtifactKind, content: string, metadata: Record<string, unknown> = {}): Promise<void> {
    await this.store.upsertArtifact(runId, kind, content, metadata);
    await this.publish(runId, "artifact.updated", {
      title: kind,
      message: `Artifact updated: ${kind}`,
      data: {
        kind
      }
    });
  }

  stream(runId: string): AsyncIterable<RunEvent> {
    return this.bus.toAsyncIterable(runId);
  }

  subscribe(runId: string, listener: (event: RunEvent) => void): () => void {
    return this.bus.subscribe(runId, listener);
  }
}
