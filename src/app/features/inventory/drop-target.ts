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
import { fitsCharacter } from '../../core/inventory';
import type { ItemView } from '../../core/inventory';

/** Drag state shared between the inventory page and its drop targets. */
@Injectable()
export class DragState {
  readonly dragging = signal<ItemView | null>(null);

  end(): void {
    this.dragging.set(null);
  }
}

/**
 * Wires a cell up as a drop target with natively-registered listeners instead
 * of template bindings. Template-bound listeners mark the view dirty on every
 * call, and dragover fires continuously with pointer movement — on a grid
 * this size that scheduled enough change-detection passes to stall the page.
 * With native listeners Angular only hears about a drop actually landing.
 */
@Directive({ selector: '[dropTarget]' })
export class DropTarget implements OnDestroy {
  readonly dropBucket = input.required<number>();
  /** The target character's class; omitted for the vault, which takes anything. */
  readonly dropClass = input<number | undefined>(undefined);
  readonly dropped = output<void>();

  private readonly state = inject(DragState);
  private readonly zone = inject(NgZone);
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;

  constructor() {
    this.zone.runOutsideAngular(() => {
      this.el.addEventListener('dragenter', this.onDragEnter);
      this.el.addEventListener('dragover', this.onDragOver);
      this.el.addEventListener('drop', this.onDrop);
    });
  }

  ngOnDestroy(): void {
    this.el.removeEventListener('dragenter', this.onDragEnter);
    this.el.removeEventListener('dragover', this.onDragOver);
    this.el.removeEventListener('drop', this.onDrop);
  }

  private eligible(): boolean {
    const item = this.state.dragging();
    if (item?.bucket !== this.dropBucket()) return false;
    // Class-locked armor can't go to another Guardian, so don't accept the
    // drop — the cursor stays "no drop" instead of Bungie rejecting it later.
    const classType = this.dropClass();
    return classType == null || fitsCharacter(item, classType);
  }

  // The browser picks the drag cursor at target entry from dragenter: left
  // uncancelled, it shows "no drop" until the next dragover dispatch (next
  // pointer move, or a several-hundred-ms timer while the pointer is still).
  private readonly onDragEnter = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  };

  private readonly onDragOver = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  };

  private readonly onDrop = (event: DragEvent): void => {
    if (!this.eligible()) return;
    event.preventDefault();
    // The equip slot nests inside the character cell; keep the cell's drop
    // handler from also claiming this drop.
    event.stopPropagation();
    this.zone.run(() => this.dropped.emit());
  };
}
