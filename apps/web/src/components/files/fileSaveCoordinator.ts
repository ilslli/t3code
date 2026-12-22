import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";

export interface FileSaveCoordinatorOptions<A, E> {
  readonly debounceMs: number;
  /** Writes only when `save` is called: no debounce, flush, dispose or retry writes the draft. */
  readonly manual?: boolean;
  readonly canPersist?: () => boolean;
  readonly persist: (contents: string) => Promise<AtomCommandResult<A, E>>;
  readonly onPendingChange: (pending: boolean) => void;
  /** Return false when another editor has newer unsaved contents. */
  readonly onConfirmed: (contents: string) => boolean | void;
  /** Called for every write that does not succeed; the draft stays pending. */
  readonly onFailed?: (result: AtomCommandResult<A, E>) => void;
  /** Called when a write pass ends with nothing further scheduled. */
  readonly onSettled?: () => void;
}

export class FileSaveCoordinator<A = unknown, E = unknown> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latestContents = "";
  private latestRevision = 0;
  private confirmedRevision = 0;
  private lastChangeAt = 0;
  private saving = false;
  private readonly writeEndListeners: Array<() => void> = [];
  private disposed = false;
  private flushing = false;
  /** Set when the editor flushes or closes during a write, so a failed write of the newest draft is retried once. */
  private retryFailedWrite = false;

  constructor(private readonly options: FileSaveCoordinatorOptions<A, E>) {}

  change(contents: string): void {
    if (this.disposed) return;
    this.flushing = false;
    this.retryFailedWrite = false;
    this.latestContents = contents;
    this.latestRevision += 1;
    this.lastChangeAt = Date.now();
    this.options.onPendingChange(true);
    if (!this.options.manual) this.schedule(this.options.debounceMs);
  }

  /**
   * Writes the draft as it is now, after any write that is already running. Resolves with whether
   * everything is on disk: false after a failure, or when edits were made while the write ran.
   */
  async save(): Promise<boolean> {
    while (this.saving) await this.writeEnd();
    await this.persistLatest();
    return this.unconfirmedContents === null;
  }

  /** Forgets the draft. Wait for `writeEnd` first while `isSaving`. */
  discard(): void {
    this.clearTimer();
    this.confirmedRevision = this.latestRevision;
    this.options.onPendingChange(false);
  }

  get isSaving(): boolean {
    return this.saving;
  }

  /** Resolves when the write that is running now has succeeded or failed. */
  writeEnd(): Promise<void> {
    return new Promise((resolve) => this.writeEndListeners.push(resolve));
  }

  /** The newest contents not yet written, which is the last write this coordinator will make. */
  get unconfirmedContents(): string | null {
    return this.latestRevision === this.confirmedRevision ? null : this.latestContents;
  }

  /** Writes the newest draft now instead of after the debounce, then any draft queued behind it. */
  flush(): void {
    if (this.options.manual) {
      if (!this.saving) this.settle();
      return;
    }
    this.clearTimer();
    this.flushing = true;
    this.retryFailedWrite = this.saving;
    void this.persistLatest();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    if (this.options.manual) return;
    this.retryFailedWrite = this.saving;
    if (this.latestRevision > 0) void this.persistLatest();
  }

  private schedule(delay: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.persistLatest();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private async persistLatest(): Promise<void> {
    if (this.saving) return;
    if (this.latestRevision === this.confirmedRevision || this.options.canPersist?.() === false) {
      this.settle();
      return;
    }

    this.saving = true;
    const contents = this.latestContents;
    const revision = this.latestRevision;
    const result = await this.options.persist(contents);
    const succeeded = result._tag === "Success";
    let confirmed = false;
    if (succeeded) {
      if (!this.options.manual) this.confirmedRevision = revision;
      confirmed = this.options.onConfirmed(contents) !== false;
      // Only a confirmed manual save counts, or the next one would find nothing to write.
      if (this.options.manual && confirmed) this.confirmedRevision = this.latestRevision;
    } else {
      this.options.onFailed?.(result);
    }

    this.saving = false;
    for (const resolve of this.writeEndListeners.splice(0)) resolve();
    if (this.options.manual) {
      if (confirmed) this.options.onPendingChange(false);
      this.settle();
      return;
    }
    const wroteLatest = revision === this.latestRevision;
    const retry = this.retryFailedWrite && !succeeded && wroteLatest;
    // Keep the retry for the newest draft when an older write finished first.
    if (wroteLatest) this.retryFailedWrite = false;
    if (wroteLatest && !retry) {
      if (confirmed) this.options.onPendingChange(false);
      this.settle();
      return;
    }

    const remainingDebounce = Math.max(
      0,
      this.options.debounceMs - (Date.now() - this.lastChangeAt),
    );
    if (this.disposed || this.flushing) {
      void this.persistLatest();
    } else {
      this.schedule(remainingDebounce);
    }
  }

  private settle(): void {
    this.flushing = false;
    this.retryFailedWrite = false;
    this.options.onSettled?.();
  }
}
