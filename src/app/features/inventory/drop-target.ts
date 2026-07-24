import {
  Directive,
  ElementRef,
  Injectable,
  NgZone,
  OnDestroy,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { ItemView } from '../../core/inventory';

/** The three kinds of drop target a bucket row offers. */
export type DropKind = 'store' | 'equip' | 'vault';

export function dropKey(kind: DropKind, bucketHash: number, charIndex?: number): string {
  return `${kind}:${bucketHash}:${charIndex ?? ''}`;
}

/** Drag state shared between the inventory page and its drop targets. */
@Injectable()
export class DragState {
  readonly dragging = signal<ItemView | null>(null);
  readonly hover = signal<string | null>(null);

  end(): void {
    this.dragging.set(null);
    this.hover.set(null);
  }
}

/**
 * Wires a cell up as a drop target with natively-registered listeners instead
 * of template bindings. Template-bound listeners mark the view dirty on every
 * call, and dragover fires continuously with pointer movement — on a grid
 * this size that scheduled enough change-detection passes to lag the hover
 * highlight by seconds. Here Angular only hears about actual transitions:
 * the hover signal changing cell, or a drop landing.
 */
@Directive({ selector: '[dropTarget]' })
export class DropTarget implements OnDestroy {
  readonly dropKind = input.required<DropKind>({ alias: 'dropTarget' });
  readonly dropBucket = input.required<number>();
  readonly dropChar = input<number | undefined>(undefined);
  readonly dropped = output<void>();

  private readonly state = inject(DragState);
  private readonly zone = inject(NgZone);
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;

  /**
   * Nesting depth of the current drag inside this cell. dragenter fires for a
   * child before dragleave fires for its sibling, so while the pointer stays
   * anywhere in the cell the count never reaches zero. This is the reliable
   * way to detect "actually left" — dragleave's relatedTarget can be null
   * during native drags, and trusting it re-triggers the hover per tile.
   */
  private depth = 0;

  constructor() {
    this.zone.runOutsideAngular(() => {
      this.el.addEventListener('dragenter', this.onDragEnter);
      this.el.addEventListener('dragover', this.onDragOver);
      this.el.addEventListener('dragleave', this.onDragLeave);
      this.el.addEventListener('drop', this.onDrop);
      // A drag can end anywhere (drop elsewhere, Esc); dragend is the one
      // event guaranteed to close it out, so it resets the depth count.
      document.addEventListener('dragend', this.onDragEnd, true);
    });
  }

  ngOnDestroy(): void {
    this.el.removeEventListener('dragenter', this.onDragEnter);
    this.el.removeEventListener('dragover', this.onDragOver);
    this.el.removeEventListener('dragleave', this.onDragLeave);
    this.el.removeEventListener('drop', this.onDrop);
    document.removeEventListener('dragend', this.onDragEnd, true);
  }

  private eligible(): boolean {
    return this.state.dragging()?.bucket === this.dropBucket();
  }

  private key(): string {
    return dropKey(this.dropKind(), this.dropBucket(), this.dropChar());
  }

  private readonly onDragOver = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    // The equip slot nests inside the character cell; keep the outer cell
    // from claiming the same event as its own hover.
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const key = this.key();
    if (this.state.hover() !== key) this.zone.run(() => this.state.hover.set(key));
  };

  private readonly onDragEnter = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    this.depth++;
  };

  private readonly onDragLeave = (): void => {
    if (this.depth > 0) this.depth--;
    if (this.depth === 0 && this.state.hover() === this.key()) {
      this.zone.run(() => this.state.hover.set(null));
    }
  };

  private readonly onDrop = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    event.stopPropagation();
    this.depth = 0;
    this.zone.run(() => this.dropped.emit());
  };

  private readonly onDragEnd = (): void => {
    this.depth = 0;
  };
}
