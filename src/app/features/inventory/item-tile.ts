import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { BUNGIE_ROOT } from '../../core/bungie';
import type { ArmorSetAssessment } from '../../core/armor-sets';
import type { ItemView } from '../../core/inventory';
import type { RollAssessment } from '../../core/rolls';

/** A clicked item plus its tile element, so the detail popover can anchor and follow it. */
export interface ItemSelection {
  readonly item: ItemView;
  readonly anchorEl: HTMLElement;
}

const MAX_GEAR_TIER = 5;

@Component({
  selector: 'app-item-tile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.perfect-roll]': 'perfect()', '[class.tile-busy]': 'busy()' },
  template: `
    <div
      [class]="'tile tier-' + item().tier"
      [title]="tooltip()"
      role="button"
      tabindex="0"
      [attr.draggable]="movable() ? true : null"
      (click)="onSelect($event)"
      (keydown.enter)="onSelect($event)"
      (dragstart)="onDragStart($event)"
      (dragend)="dragEnded.emit()"
    >
      @if (item().icon; as icon) {
        <!-- draggable=false keeps the tile div as the drag source; an image drag
             carries the icon URL, which Edge answers with its split-screen panel. -->
        <img class="tile-icon" [src]="root + icon" [alt]="item().name" loading="lazy" draggable="false" />
      }
      @if (item().watermark; as watermark) {
        <img class="tile-watermark" [src]="root + watermark" alt="" loading="lazy" draggable="false" />
      }
      @if (pips().length > 0) {
        <span class="tile-tiers" aria-hidden="true">
          @for (pip of pips(); track $index) {
            <i class="tile-pip"></i>
          }
        </span>
      }
      @if (sheetTier() || roll()?.isGodRoll) {
        <span class="tile-flags" aria-hidden="true">
          @if (sheetTier(); as tier) {
            <span [class]="'tile-sheet-tier sheet-tier-' + tier">{{ tier }}</span>
          }
          @if (roll()?.isGodRoll) {
            <span class="tile-god">★</span>
          }
        </span>
      }
      @if (item().crafted) {
        <!-- The in-game shaped mark; path from DIM (MIT). -->
        <svg class="tile-crafted" viewBox="0 0 32 32" aria-hidden="true">
          <path
            fill="currentColor"
            d="m0 17.616h6.517c5.314 0 5.486 5.073 5.486 7.192l-.003 3.288h2.53v3.904h-14.53zm31.997 0h-6.517c-5.314 0-5.486 5.073-5.486 7.192l.003 3.288h-2.53v3.904h14.53zm-31.994-3.232h6.517c5.314 0 5.486-5.073 5.486-7.192l-.003-3.288h2.53v-3.904h-14.53zm31.997 0h-6.517c-5.314 0-5.486-5.073-5.486-7.192l.003-3.288h-2.53v-3.904h14.53z"
          />
        </svg>
      }
      @if (item().power; as power) {
        <span class="tile-badge">{{ power }}</span>
      } @else if (item().quantity > 1) {
        <span class="tile-badge">x{{ item().quantity }}</span>
      }
    </div>
  `,
})
export class ItemTile {
  readonly item = input.required<ItemView>();
  readonly roll = input<RollAssessment | null>(null);
  /** Set-bonus rating for armor, the counterpart of `roll` for weapons. */
  readonly armorSet = input<ArmorSetAssessment | null>(null);
  readonly movable = input(false);
  readonly busy = input(false);
  readonly selected = output<ItemSelection>();
  readonly dragStarted = output<ItemView>();
  readonly dragEnded = output<void>();

  protected readonly root = BUNGIE_ROOT;

  protected onSelect(event: Event): void {
    this.selected.emit({ item: this.item(), anchorEl: event.currentTarget as HTMLElement });
  }

  protected onDragStart(event: DragEvent): void {
    if (!this.movable()) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', this.item().instanceId ?? '');
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragStarted.emit(this.item());
  }

  protected readonly perfect = computed(() => this.roll()?.isPerfectRoll ?? false);

  /** A weapon's own sheet tier, or the set tier for armor. */
  protected readonly sheetTier = computed(
    () => this.roll()?.weapon.tier ?? this.armorSet()?.bestTier,
  );

  protected readonly pips = computed(() => {
    const gearTier = this.item().gearTier ?? 0;
    return Array.from({ length: Math.min(gearTier, MAX_GEAR_TIER) }, (_, i) => i);
  });

  protected readonly tooltip = computed(() => {
    const item = this.item();
    const power = item.power != null ? ` · ${item.power}` : '';
    const crafted = item.crafted ? ' · crafted' : '';
    const gearTier = item.gearTier != null ? ` · Tier ${item.gearTier}` : '';
    const roll = this.roll();
    const rollNote = roll?.isPerfectRoll ? ' · perfect roll' : roll?.isGodRoll ? ' · god roll' : '';
    const sheet = roll?.weapon.tier
      ? ` · Sheet ${roll.weapon.tier}${roll.weapon.rank ? ' #' + roll.weapon.rank : ''}${rollNote}`
      : '';
    const set = this.armorSet();
    const setNote = set
      ? ` · ${set.setName} set${set.bestTier ? ` · Sheet ${set.bestTier}` : ''}`
      : '';
    return `${item.name} · ${item.itemType}${power}${crafted}${gearTier}${sheet}${setNote}`;
  });
}
