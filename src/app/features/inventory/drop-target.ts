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

  constructor() {
    this.zone.runOutsideAngular(() => {
      this.el.addEventListener('dragover', this.onDragOver);
      this.el.addEventListener('dragleave', this.onDragLeave);
      this.el.addEventListener('drop', this.onDrop);
    });
  }

  ngOnDestroy(): void {
    this.el.removeEventListener('dragover', this.onDragOver);
    this.el.removeEventListener('dragleave', this.onDragLeave);
    this.el.removeEventListener('drop', this.onDrop);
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

  private readonly onDragLeave = (event: DragEvent): void => {
    // dragleave also fires when moving onto a child of the cell (tiles, labels).
    if (event.relatedTarget instanceof Node && this.el.contains(event.relatedTarget)) return;
    if (this.state.hover() === this.key()) this.zone.run(() => this.state.hover.set(null));
  };

  private readonly onDrop = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    event.stopPropagation();
    this.zone.run(() => this.dropped.emit());
  };
}
