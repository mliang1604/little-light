import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BUNGIE_ROOT } from '../../core/bungie';
import { normalizeName } from '../../core/rolls';
import type { ItemDefLite } from '../../core/manifest.service';
import type { DefIndex } from './def-indexes';

export interface ShopCardColumn {
  readonly label: string;
  readonly perks: readonly string[];
}

/** Neutral card model fed by both the sheet list and the custom list. */
export interface ShopCardView {
  readonly name: string;
  readonly subtitle: string;
  readonly source: string;
  readonly owned: boolean;
  readonly satisfied: boolean;
  readonly perfect?: boolean;
  readonly tier?: string;
  readonly rank?: number;
  readonly notes?: string;
  readonly columns: readonly ShopCardColumn[];
  readonly alternatives: readonly string[];
  readonly ownedAlternatives: readonly string[];
}

@Component({
  selector: 'app-shop-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'shop-card', '[class.shop-row-owned]': 'view().owned' },
  template: `
    <header
      [class]="'detail-header shop-card-header tier-h-' + (weaponDef(view().name)?.tier ?? 0)"
    >
      <span [class]="'tile shop-thumb tier-' + (weaponDef(view().name)?.tier ?? 0)">
        @if (weaponDef(view().name); as def) {
          @if (def.icon; as icon) {
            <img class="tile-icon" [src]="root + icon" [alt]="view().name" loading="lazy" />
          }
          @if (def.watermark; as watermark) {
            <img class="tile-watermark" [src]="root + watermark" alt="" loading="lazy" />
          }
        }
      </span>
      <div class="detail-title">
        <h2 class="shop-name">
          {{ view().name }}
          @if (view().perfect) {
            <span class="shop-star" title="A perfect roll (barrel and mag included) is in your inventory"
              >★★</span
            >
          } @else if (view().satisfied) {
            <span class="shop-star" title="You already own a roll with the wanted perks">★</span>
          } @else if (view().owned) {
            <span class="shop-check" title="Owned">✔</span>
          }
        </h2>
        @if (view().subtitle) {
          <p>{{ view().subtitle }}</p>
        }
      </div>
      <span class="shop-card-actions"><ng-content select="[card-actions]" /></span>
    </header>
    <div class="shop-card-body">
      @if (view().source) {
        <div class="shop-source">{{ view().source }}</div>
      }
      @if (view().tier || view().rank || view().notes) {
        <div class="shop-analysis">
          @if (view().tier; as tier) {
            <strong [class]="'sheet-tier-' + tier">{{ tier }}-tier</strong>
          }
          @if (view().rank) {
            <span class="shop-rank">#{{ view().rank }}</span>
          }
          @if (view().notes; as notes) {
            <span class="shop-notes">{{ notes }}</span>
          }
        </div>
      }
      @for (col of view().columns; track col.label) {
        @if (col.perks.length > 0) {
          <div class="shop-col">
            <em>{{ col.label }}</em>
            @for (perk of col.perks; track perk) {
              <span class="shop-perk" [title]="perk">
                @if (plugDef(perk)?.icon; as icon) {
                  <img [src]="root + icon" alt="" loading="lazy" />
                }
                {{ perk }}
              </span>
            }
          </div>
        }
      }
      @if (view().alternatives.length > 0) {
        <div class="shop-alts">
          <em>Alternatives</em>
          @for (alt of view().alternatives; track alt) {
            <span
              class="shop-alt"
              [class.shop-alt-owned]="view().ownedAlternatives.includes(alt)"
              [title]="alt"
            >
              @if (weaponDef(alt)?.icon; as icon) {
                <img class="shop-alt-icon" [src]="root + icon" alt="" loading="lazy" />
              }
              {{ alt }}@if (view().ownedAlternatives.includes(alt)) {
                <span> ✔</span>
              }
            </span>
          }
        </div>
      }
    </div>
  `,
})
export class ShopCard {
  readonly view = input.required<ShopCardView>();
  readonly weaponIndex = input.required<DefIndex>();
  readonly plugIndex = input.required<DefIndex>();

  protected readonly root = BUNGIE_ROOT;

  protected weaponDef(name: string): ItemDefLite | undefined {
    return this.weaponIndex().get(normalizeName(name));
  }

  protected plugDef(name: string): ItemDefLite | undefined {
    return this.plugIndex().get(normalizeName(name));
  }
}
