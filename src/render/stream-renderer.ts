import type {
  AgentEvent,
  MessageHandle,
  PlatformConnector,
  ThreadRef,
} from '../core/types.js';
import { EditThrottle } from './throttle.js';
import { splitMarkdown } from './markdown.js';

const CURSOR = '▍';
const PLACEHOLDER = `${CURSOR} working…`;
/** Formatted output can be longer than the raw markdown (HTML tags, entities). */
const SPLIT_MARGIN = 600;

function footer(ev: Extract<AgentEvent, { type: 'result' }>): string {
  const secs = Math.max(1, Math.round(ev.durationMs / 1000));
  if (ev.ok) {
    const cost = ev.costUsd !== undefined ? ` · $${ev.costUsd.toFixed(2)}` : '';
    return `\n\n✓ ${secs}s${cost}`;
  }
  return `\n\n✗ ${ev.error ?? 'failed'} · ${secs}s`;
}

/**
 * Renders one agent turn into a thread: posts a placeholder, folds text deltas
 * and tool-activity lines into a buffer, live-edits through a trailing-edge
 * throttle, and splits into continuation messages near the platform's size cap.
 */
export class StreamRenderer {
  private buffer = '';
  private lastToolLine = '';
  private handle: MessageHandle | null = null;
  private throttle: EditThrottle;
  private done = false;

  constructor(
    private readonly connector: PlatformConnector,
    private readonly ref: ThreadRef,
    private readonly onError: (err: Error) => void = () => {},
    /** Agent name shown as a bold header when several agents share a thread. */
    private readonly label?: string,
  ) {
    if (label) this.buffer = `**${label}**\n\n`;
    this.throttle = new EditThrottle(
      connector.limits.minEditIntervalMs,
      async (text) => {
        if (this.handle) await this.connector.edit(this.handle, text);
      },
      onError,
    );
  }

  async start(): Promise<void> {
    const placeholder = this.label
      ? this.connector.format(`**${this.label}**`) + ` ${PLACEHOLDER}`
      : PLACEHOLDER;
    this.handle = await this.connector.post(this.ref, placeholder);
  }

  async onEvent(ev: AgentEvent): Promise<void> {
    switch (ev.type) {
      case 'session':
        return;
      case 'text': {
        if (this.lastToolLine) {
          // Text after a tool line starts a fresh paragraph.
          if (!this.buffer.endsWith('\n\n')) this.buffer += '\n\n';
          this.lastToolLine = '';
        }
        this.buffer += ev.delta;
        await this.render(false);
        return;
      }
      case 'tool': {
        const line = `⚙︎ ${ev.summary}`;
        if (line === this.lastToolLine) return; // dedupe consecutive repeats
        if (this.buffer && !this.buffer.endsWith('\n'))
          this.buffer += this.lastToolLine ? '\n' : '\n\n';
        else if (this.buffer && !this.buffer.endsWith('\n\n') && !this.lastToolLine)
          this.buffer += '\n';
        this.buffer += line;
        this.lastToolLine = line;
        await this.render(false);
        return;
      }
      case 'result': {
        this.done = true;
        this.buffer += footer(ev);
        await this.render(true);
        this.throttle.close();
        return;
      }
    }
  }

  /** Called when the daemon shuts down mid-turn. */
  async interrupt(note = '⚠ interrupted'): Promise<void> {
    if (this.done) return;
    this.done = true;
    this.buffer += `\n\n${note}`;
    try {
      await this.render(true);
    } finally {
      this.throttle.close();
    }
  }

  private rawCap(): number {
    return Math.max(500, this.connector.limits.maxMessageChars - SPLIT_MARGIN);
  }

  private async render(final: boolean): Promise<void> {
    // Overflow: finalize the current message and continue in a new one.
    while (this.buffer.length > this.rawCap()) {
      const [head, rest] = splitMarkdown(this.buffer, this.rawCap());
      if (!rest) break;
      await this.throttle.flush(this.connector.format(head));
      this.buffer = rest;
      this.handle = await this.connector.post(
        this.ref,
        this.connector.format(rest) + (final ? '' : ` ${CURSOR}`),
      );
    }

    const text = this.connector.format(this.buffer) + (final ? '' : ` ${CURSOR}`);
    if (final) {
      await this.throttle.flush(text);
    } else {
      this.throttle.schedule(text);
    }
  }
}
