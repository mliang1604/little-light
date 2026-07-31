import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { AccountService } from '../../core/account.service';
import { assessArmorSet } from '../../core/armor-sets';
import type { ArmorSetAssessment } from '../../core/armor-sets';
import { AuthService } from '../../core/auth.service';
import { BungieApiService } from '../../core/bungie-api.service';
import { ManifestService } from '../../core/manifest.service';
import { RollsService } from '../../core/rolls.service';
import type { RollsState } from '../../core/rolls.service';
import {
  ENGRAM_CAPACITY,
  POSTMASTER_CAPACITY,
  VAULT_CAPACITY,
  applyEquip,
  applyLockState,
  applyMove,
  buildInventoryView,
  buildItemDetail,
  fitsCharacter,
  locateItem,
} from '../../core/inventory';
import type { MoveTarget } from '../../core/inventory';
import { BREAKER_NAMES, BUNGIE_ROOT, BungieApiError, CLASS_NAMES } from '../../core/bungie';
import type {
  DestinyCharacter,
  DestinyFullProfile,
  SocketCategoryInfo,
  UserInfoCard,
} from '../../core/bungie';
import type { InventoryView, ItemDetailView, ItemView } from '../../core/inventory';
import type { BreakerDef, LoadedDefs } from '../../core/manifest.service';
import type { RollAssessment } from '../../core/rolls';
import { DragState, DropTarget } from './drop-target';
import { CHARACTER_BUCKET_SPACE, DEFAULT_GUARDS, bucketsFor, guardsFor, planKondoDeal } from './kondo';
import type { KondoCandidate, KondoGuards, KondoMode } from './kondo';
import { ItemDetail } from './item-detail';
import { ItemTile } from './item-tile';
import type { ItemSelection } from './item-tile';
import { EMPTY_FILTERS, InventoryFilters, isEmptyFilter, matchesFilters } from './inventory-filters';
import type { FilterFacets, InventoryFilterState } from './inventory-filters';

const TIER_ORDER = ['S', 'A', 'B', 'C', 'D', 'E', 'F'];

interface FilteredInventory {
  readonly view: InventoryView;
  readonly shown: number;
  readonly total: number;
  readonly active: boolean;
}

@Component({
  selector: 'app-inventory-page',
  imports: [ItemTile, ItemDetail, InventoryFilters, DropTarget],
  providers: [DragState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!auth.isSignedIn()) {
      <section class="signin-card">
        <h2>Inventory</h2>
        <p>Sign in with Bungie.net to browse your characters and vault.</p>
        @if (auth.isConfigured) {
          <button type="button" (click)="auth.beginLogin()">Sign in with Bungie.net</button>
        } @else {
          <p class="error">
            OAuth is not configured — set <code>bungieClientId</code> in
            <code>src/environments/</code>.
          </p>
        }
      </section>
    } @else {
      @switch (manifest.state().kind) {
        @case ('checking') {
          <p class="lede">Checking the item database…</p>
        }
        @case ('downloading') {
          <p class="lede">
            Downloading the item database — {{ downloadedMb() }} MB so far (one-time per game
            update)…
          </p>
        }
        @case ('processing') {
          <p class="lede">Processing the item database…</p>
        }
      }
      @if (busy() && manifest.state().kind !== 'downloading') {
        <p class="lede">Loading your inventory…</p>
      }
      @if (displayError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
      @if (actionError(); as message) {
        <p class="error action-error" role="alert">
          {{ message }}
          <button type="button" class="link-button" (click)="actionError.set(null)">✕</button>
        </p>
      }
      @if (filtered(); as f) {
        <app-inventory-filters
          [(state)]="filters"
          [facets]="facets()"
          [shown]="f.shown"
          [total]="f.total"
        />
        <div class="inv-workspace">
          <div class="inv-grid" [style.--char-count]="f.view.characters.length || 1">
            @for (c of f.view.characters; track c.characterId) {
              <header
                class="inv-char-header"
                [class.char-active]="c.characterId === activeCharacterId()"
                [style.background-image]="emblemUrl(c.character)"
                [title]="c.characterId === activeCharacterId() ? 'Playing now' : ''"
              >
                <span class="inv-char-class">{{ classNames[c.character.classType] ?? '?' }}</span>
                <span class="inv-char-light">✦ {{ c.character.light }}</span>
              </header>
            }
            <header class="inv-vault-header" [class.big-vault]="bigVault()">
              <h2>Vault</h2>
              <span class="inv-vault-count">{{ f.view.vaultTotal }} / {{ vaultDenominator() }}</span>
              <span class="vault-modes">
                <button
                  type="button"
                  class="chip-button"
                  [disabled]="busy() || kondoBusy() !== null"
                  title="Reload characters and vault from Bungie."
                  (click)="refreshInventory()"
                >
                  ⟳ Refresh
                </button>
                <button
                  type="button"
                  class="chip-button"
                  [class.chip-on]="bigVault()"
                  [attr.aria-pressed]="bigVault()"
                  title="Makes the vault heading 300% bigger. That's it. That's the feature."
                  (click)="bigVault.set(!bigVault())"
                >
                  Big Vault Mode
                </button>
                <button
                  type="button"
                  class="chip-button"
                  [class.chip-on]="infiniteVault()"
                  [attr.aria-pressed]="infiniteVault()"
                  title="Unlimited vault space, achieved through the power of display formatting."
                  (click)="infiniteVault.set(!infiniteVault())"
                >
                  More Vault Space
                </button>
                <button
                  type="button"
                  class="chip-button"
                  [class.chip-on]="kondoMode()"
                  [disabled]="!activeCharacterId()"
                  [attr.aria-pressed]="kondoMode()"
                  [title]="
                    activeCharacterId()
                      ? 'A guided loop for clearing vault junk.'
                      : 'Needs a character in game — log in, then refresh.'
                  "
                  (click)="kondoMode.set(!kondoMode())"
                >
                  Marie Kondo Mode
                </button>
              </span>
            </header>

            @for (pm of f.view.postmaster; track $index) {
              <div class="inv-cell">
                <h3 class="inv-label">
                  Postmaster
                  <span class="inv-count">{{ pm.lostItems.length }}/{{ postmasterCapacity }}</span>
                </h3>
                <div class="engram-row">
                  @for (slot of engramSlots; track slot) {
                    @if (pm.engrams[slot]; as engram) {
                      <span
                        class="engram"
                        [title]="engram.name"
                        [style.background-image]="
                          engram.icon ? 'url(' + root + engram.icon + ')' : ''
                        "
                      ></span>
                    } @else {
                      <span class="engram engram-empty"></span>
                    }
                  }
                </div>
                <div class="postmaster-grid">
                  @for (lost of pm.lostItems; track lost.instanceId ?? $index) {
                    <app-item-tile
                      [item]="lost"
                      [roll]="rollOf(lost)"
                      [armorSet]="setOf(lost)"
                      (selected)="openDetail($event)"
                    />
                  }
                </div>
              </div>
            }
            <div class="inv-cell inv-vault-cell">
              @if (kondoMode() && activeCharacterId()) {
                <section class="kondo-panel">
                  <h3 class="kondo-title">
                    Marie Kondo Mode
                    <span class="kondo-motto">keep what sparks joy — shard the rest</span>
                    <span class="kondo-gear-toggle">
                      <button
                        type="button"
                        [class.kondo-gear-on]="kondoGear() === 'weapons'"
                        [attr.aria-pressed]="kondoGear() === 'weapons'"
                        (click)="kondoGear.set('weapons')"
                      >
                        Weapons
                      </button>
                      <button
                        type="button"
                        [class.kondo-gear-on]="kondoGear() === 'armor'"
                        [attr.aria-pressed]="kondoGear() === 'armor'"
                        (click)="kondoGear.set('armor')"
                      >
                        Armor
                      </button>
                    </span>
                  </h3>
                  @if (kondoPage() === 'safeguards') {
                    <p class="kondo-note">
                      Safeguards keep these classes out of the shard pile even when the filter
                      matches them. Switch one off only if you mean it — whatever you unprotect,
                      the dealer will happily send to be sharded.
                    </p>
                    <ul class="kondo-guards">
                      @for (g of visibleGuards(); track g.key) {
                        <li>
                          <label class="chip-option">
                            <input
                              type="checkbox"
                              [checked]="kondoGuards()[g.key]"
                              (change)="toggleGuard(g.key)"
                            />
                            <span>
                              <strong>{{ g.label }}</strong> — {{ g.description }}
                            </span>
                          </label>
                        </li>
                      }
                    </ul>
                    <button
                      type="button"
                      class="link-button kondo-page-link"
                      (click)="kondoPage.set('steps')"
                    >
                      ‹ Back to the steps
                    </button>
                  } @else {
                  <p class="kondo-note">
                    Your <strong>current filter</strong> picks the shard pile from the vault, so
                    filter for junk (say, sheet tiers D–F) — never for your keepers.
                    @if (!filterActive()) {
                      <strong>No filter is set: the whole vault is fair game, worst first.</strong>
                    }
                    @if (kondoGear() === 'armor') {
                      Only {{ activeClassName() }} armor is dealt — class-locked pieces can't go to
                      another Guardian.
                    }
                    As a safety net, {{ protectionSentence() }} {{ kondoNoun() }}s are never dealt
                    no matter what the filter matches.
                    @if (guardsOffCount() > 0) {
                      <strong>
                        {{ guardsOffCount() }}
                        {{ guardsOffCount() === 1 ? 'safeguard is' : 'safeguards are' }} switched
                        off.
                      </strong>
                    }
                    @if (kondoPlan().protectedCount > 0) {
                      ({{ kondoPlan().protectedCount }} protected
                      {{ kondoPlan().protectedCount === 1 ? 'match' : 'matches' }} skipped.)
                    }
                  </p>
                  <ol class="kondo-steps">
                    <li>
                      <button
                        type="button"
                        (click)="kondoClear()"
                        [disabled]="kondoBusy() !== null || kondoClearItems().length === 0"
                      >
                        Clear {{ kondoClearItems().length }} to vault
                      </button>
                      <span>
                        Send every unequipped {{ kondoNoun() }} on your {{ activeClassName() }} to
                        the vault.
                      </span>
                    </li>
                    <li>
                      <button
                        type="button"
                        (click)="kondoDeal()"
                        [disabled]="kondoBusy() !== null || kondoPlan().moves.length === 0"
                      >
                        Deal {{ kondoPlan().moves.length }} junk
                      </button>
                      <span>
                        Fill the freed slots with the least-wanted filtered {{ kondoNoun() }}s —
                        @if (kondoGear() === 'armor') {
                          pieces with no set bonus first, then worst set tier upward.
                        } @else {
                          sheet-unrated first, then worst-rated upward.
                        }
                      </span>
                    </li>
                    <li>
                      <button
                        type="button"
                        (click)="refreshInventory()"
                        [disabled]="kondoBusy() !== null"
                      >
                        Dismantled — refresh
                      </button>
                      <span>
                        In game, dismantle what doesn't spark joy and lock what does. Refresh
                        here, Clear sends the locked keepers home, and the next deal begins.
                      </span>
                    </li>
                  </ol>
                  <div class="kondo-lock-row">
                    <button
                      type="button"
                      (click)="kondoSetLockAll(true)"
                      [disabled]="kondoBusy() !== null || unlockedWeapons().length === 0"
                    >
                      Lock all {{ unlockedWeapons().length }}
                    </button>
                    <button
                      type="button"
                      (click)="kondoSetLockAll(false)"
                      [disabled]="kondoBusy() !== null || lockedWeapons().length === 0"
                    >
                      Unlock all {{ lockedWeapons().length }}
                    </button>
                    <span>
                      Every {{ kondoNoun() }} you own — characters and vault, equipped included.
                      One call per item, so a big vault takes a few minutes.
                    </span>
                  </div>
                  <button
                    type="button"
                    class="link-button kondo-page-link"
                    (click)="kondoPage.set('safeguards')"
                  >
                    Safeguards ({{ visibleGuards().length - guardsOffCount() }}/{{
                      visibleGuards().length
                    }}
                    on) ›
                  </button>
                  }
                  @if (kondoBusy(); as progress) {
                    <p class="kondo-progress" role="status">
                      {{ progress }}
                      <button type="button" class="link-button" (click)="kondoRequestCancel()">
                        Cancel
                      </button>
                    </p>
                  }
                </section>
              }
            </div>

            @for (row of f.view.rows; track row.hash) {
              @for (cell of row.perCharacter; track $index; let charIndex = $index) {
                <div
                  class="inv-cell"
                  dropTarget
                  [dropBucket]="row.hash"
                  [dropClass]="classOf(charIndex)"
                  [class.drop-ok]="dropOk(row.hash, charIndex)"
                  (dropped)="onDropToCharacter(row.hash, charIndex)"
                >
                  <h3 class="inv-label">{{ row.label }}</h3>
                  <div class="inv-bucket-row">
                    <div
                      class="inv-equipped"
                      dropTarget
                      [dropBucket]="row.hash"
                      [dropClass]="classOf(charIndex)"
                      [class.drop-ok]="dropOk(row.hash, charIndex)"
                      (dropped)="onDropToEquip(row.hash, charIndex)"
                    >
                      @if (cell.equipped; as equipped) {
                        <app-item-tile
                          [item]="equipped"
                          [roll]="rollOf(equipped)"
                          [armorSet]="setOf(equipped)"
                          (selected)="openDetail($event)"
                        />
                      } @else {
                        <div class="tile tile-empty"></div>
                      }
                    </div>
                    <div class="inv-stored">
                      @for (stored of cell.stored; track stored.instanceId ?? $index) {
                        <app-item-tile
                          [item]="stored"
                          [roll]="rollOf(stored)"
                          [armorSet]="setOf(stored)"
                          [movable]="true"
                          [busy]="isPending(stored.instanceId)"
                          (selected)="openDetail($event)"
                          (dragStarted)="drag.dragging.set($event)"
                          (dragEnded)="endDrag()"
                        />
                      }
                    </div>
                  </div>
                </div>
              }
              <div
                class="inv-cell inv-vault-cell"
                dropTarget
                [dropBucket]="row.hash"
                [class.drop-ok]="dropOk(row.hash)"
                (dropped)="onDropToVault(row.hash)"
              >
                @if (row.vault.length > 0 || !f.active) {
                  <h3 class="inv-label">
                    {{ row.label }} <span class="inv-count">{{ row.vault.length }}</span>
                  </h3>
                  <div class="vault-grid">
                    @for (stored of row.vault; track stored.instanceId ?? $index) {
                      <app-item-tile
                        [item]="stored"
                        [roll]="rollOf(stored)"
                        [armorSet]="setOf(stored)"
                        [movable]="true"
                        [busy]="isPending(stored.instanceId)"
                        (selected)="openDetail($event)"
                        (dragStarted)="drag.dragging.set($event)"
                        (dragEnded)="endDrag()"
                      />
                    }
                  </div>
                }
              </div>
            }

            @if (f.view.otherVault.length > 0) {
              @for (c of f.view.characters; track c.characterId) {
                <div class="inv-cell"></div>
              }
              <div class="inv-cell inv-vault-cell">
                <h3 class="inv-label">
                  Other <span class="inv-count">{{ f.view.otherVault.length }}</span>
                </h3>
                <div class="vault-grid">
                  @for (stored of f.view.otherVault; track stored.instanceId ?? $index) {
                    <app-item-tile
                      [item]="stored"
                      [roll]="rollOf(stored)"
                      [armorSet]="setOf(stored)"
                      (selected)="openDetail($event)"
                    />
                  }
                </div>
              </div>
            }
          </div>
        </div>
      }
      @if (selected(); as s) {
        <app-item-detail
          [detail]="s.detail"
          [anchor]="s.anchorEl"
          [roll]="s.roll"
          [armorSet]="s.armorSet"
          [breakers]="s.breakers"
          (closed)="selected.set(null)"
          (lockToggled)="toggleLock($event)"
        />
      }
    }
  `,
})
export class InventoryPage {
  protected readonly auth = inject(AuthService);
  protected readonly account = inject(AccountService);
  protected readonly manifest = inject(ManifestService);
  private readonly api = inject(BungieApiService);
  private readonly rolls = inject(RollsService);
  protected readonly drag = inject(DragState);

  protected readonly classNames = CLASS_NAMES;
  protected readonly root = BUNGIE_ROOT;
  protected readonly postmasterCapacity = POSTMASTER_CAPACITY;
  protected readonly engramSlots = Array.from({ length: ENGRAM_CAPACITY }, (_, i) => i);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly view = signal<InventoryView | null>(null);
  protected readonly filters = signal<InventoryFilterState>(EMPTY_FILTERS);
  protected readonly pending = signal<ReadonlySet<string>>(new Set());
  protected readonly activeCharacterId = signal<string | null>(null);
  protected readonly kondoMode = signal(false);
  protected readonly kondoBusy = signal<string | null>(null);
  protected readonly kondoPage = signal<'steps' | 'safeguards'>('steps');
  protected readonly kondoGuards = signal<KondoGuards>(DEFAULT_GUARDS);
  /** Which gear the Kondo loop works over. */
  protected readonly kondoGear = signal<KondoMode>('weapons');
  private kondoCancelRequested = false;
  protected readonly bigVault = signal(false);
  protected readonly infiniteVault = signal(false);
  protected readonly vaultDenominator = computed(() =>
    this.infiniteVault() ? '∞' : String(VAULT_CAPACITY),
  );
  protected readonly selected = signal<{
    detail: ItemDetailView;
    anchorEl: HTMLElement;
    roll: RollAssessment | null;
    armorSet: ArmorSetAssessment | null;
    breakers: readonly BreakerDef[];
  } | null>(null);

  private defs: LoadedDefs | null = null;
  private readonly setCache = new Map<number, ArmorSetAssessment | null>();
  private setCacheState: RollsState | null = null;
  private profileData: DestinyFullProfile | null = null;
  private loadedId: string | null = null;

  protected readonly busy = computed(() => this.loading() || this.account.loading());
  protected readonly displayError = computed(() => this.error() ?? this.account.error());

  protected readonly downloadedMb = computed(() => {
    const state = this.manifest.state();
    return state.kind === 'downloading' ? state.receivedMb.toFixed(0) : '';
  });

  protected readonly facets = computed<FilterFacets>(() => {
    this.rolls.state();
    const analysis = this.rolls.analysis;
    if (!analysis) return { tiers: [], types: [], sources: [] };
    const tiers = TIER_ORDER.filter((tier) => analysis.weapons.some((w) => w.tier === tier));
    const types = [...new Set(analysis.weapons.map((w) => w.type))];
    const sources = [
      ...new Set(analysis.weapons.map((w) => w.source).filter((s): s is string => !!s)),
    ].sort((a, b) => a.localeCompare(b));
    return { tiers, types, sources };
  });

  protected readonly filtered = computed<FilteredInventory | null>(() => {
    const view = this.view();
    if (!view) return null;
    this.rolls.state();
    const state = this.filters();
    const active = !isEmptyFilter(state);
    let total = 0;
    let shown = 0;
    const keep = (item: ItemView): boolean => {
      total++;
      const ok = !active || matchesFilters(item, this.rolls.assess(item), state);
      if (ok) shown++;
      return ok;
    };
    const rows = view.rows.map((row) => ({
      ...row,
      perCharacter: row.perCharacter.map((cell) => ({
        equipped: cell.equipped && keep(cell.equipped) ? cell.equipped : undefined,
        stored: cell.stored.filter(keep),
      })),
      vault: row.vault.filter(keep),
    }));
    const postmaster = view.postmaster.map((pm) => ({
      engrams: pm.engrams,
      lostItems: pm.lostItems.filter(keep),
    }));
    const otherVault = view.otherVault.filter(keep);
    return { view: { ...view, rows, postmaster, otherVault }, shown, total, active };
  });

  private readonly activeCharIndex = computed(() => {
    const id = this.activeCharacterId();
    if (!id) return -1;
    return (this.view()?.characters ?? []).findIndex((c) => c.characterId === id);
  });

  protected readonly activeClassName = computed(() => {
    const character = this.view()?.characters[this.activeCharIndex()]?.character;
    return character ? (CLASS_NAMES[character.classType] ?? 'your character') : 'your character';
  });

  protected readonly filterActive = computed(() => !isEmptyFilter(this.filters()));

  /** The buckets the current gear mode works over. */
  private readonly kondoBuckets = computed(() => bucketsFor(this.kondoGear()));

  /** "weapon" / "armor piece", for copy that reads naturally in both modes. */
  protected readonly kondoNoun = computed(() =>
    this.kondoGear() === 'armor' ? 'armor piece' : 'weapon',
  );

  /** Every unequipped piece on the active character — locked included: a
   *  lock means "never shard", not "never move", and clearing is how locked
   *  keepers get home to the vault between rounds. */
  protected readonly kondoClearItems = computed<readonly ItemView[]>(() => {
    const idx = this.activeCharIndex();
    const view = this.view();
    if (!view || idx < 0) return [];
    const buckets = this.kondoBuckets();
    return view.rows
      .filter((row) => buckets.has(row.hash))
      .flatMap((row) => row.perCharacter[idx]?.stored ?? []);
  });

  private readonly kondoSpace = computed<ReadonlyMap<number, number>>(() => {
    const idx = this.activeCharIndex();
    const view = this.view();
    const space = new Map<number, number>();
    if (!view || idx < 0) return space;
    const buckets = this.kondoBuckets();
    for (const row of view.rows) {
      if (!buckets.has(row.hash)) continue;
      const stored = row.perCharacter[idx]?.stored.length ?? 0;
      space.set(row.hash, Math.max(0, CHARACTER_BUCKET_SPACE - stored));
    }
    return space;
  });

  /**
   * Vault gear matching the current filter — the pile the dealer draws from.
   * Weapons carry their roll; armor carries its set tier and must fit the
   * active character's class, since class-locked armor cannot be transferred
   * to them at all.
   */
  private readonly kondoCandidates = computed<readonly KondoCandidate[]>(() => {
    const f = this.filtered();
    if (!f) return [];
    this.rolls.state();
    const armor = this.kondoGear() === 'armor';
    const buckets = this.kondoBuckets();
    const classType = this.view()?.characters[this.activeCharIndex()]?.character.classType;
    return f.view.rows
      .filter((row) => buckets.has(row.hash))
      .flatMap((row) => row.vault)
      .filter((item) => !armor || (classType != null && fitsCharacter(item, classType)))
      .map((item) =>
        armor ? { item, set: this.setOf(item) } : { item, roll: this.rolls.assess(item) },
      );
  });

  protected readonly kondoPlan = computed(() =>
    planKondoDeal(this.kondoCandidates(), this.kondoSpace(), this.kondoGuards()),
  );

  /** Only the guards that apply to the current mode are shown or counted. */
  protected readonly visibleGuards = computed(() => guardsFor(this.kondoGear()));

  protected readonly guardsOffCount = computed(
    () => this.visibleGuards().filter((g) => !this.kondoGuards()[g.key]).length,
  );

  /** "equipped, locked, exotic and crafted" — the active safeguards, as prose. */
  protected readonly protectionSentence = computed(() => {
    const guards = this.kondoGuards();
    const names = [
      'equipped',
      ...this.visibleGuards()
        .filter((g) => guards[g.key])
        .map((g) => g.label.toLowerCase()),
    ];
    return names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  });

  /** Every owned piece of the current kind — equipped, stored, and vaulted —
   *  for the bulk lock buttons. */
  private readonly allGear = computed<readonly ItemView[]>(() => {
    const view = this.view();
    if (!view) return [];
    const buckets = this.kondoBuckets();
    return view.rows
      .filter((row) => buckets.has(row.hash))
      .flatMap((row) => [
        ...row.perCharacter.flatMap((cell) =>
          cell.equipped ? [cell.equipped, ...cell.stored] : cell.stored,
        ),
        ...row.vault,
      ])
      .filter((item) => item.instanceId != null);
  });

  protected readonly lockedWeapons = computed(() =>
    this.allGear().filter((item) => item.locked === true),
  );

  protected readonly unlockedWeapons = computed(() =>
    this.allGear().filter((item) => item.locked !== true),
  );

  constructor() {
    effect(() => {
      if (!this.auth.isSignedIn()) return;
      const membership = this.account.selected();
      if (!membership) {
        this.loadedId = null;
        return;
      }
      if (membership.membershipId === this.loadedId) return;
      this.loadedId = membership.membershipId;
      untracked(() => void this.load(membership));
    });
  }

  protected rollOf(item: ItemView): RollAssessment | null {
    this.rolls.state();
    return this.rolls.assess(item);
  }

  /**
   * Set-bonus rating for an armor piece, memoized per item hash — this runs
   * per tile on every render pass, and the grid holds hundreds of them.
   */
  protected setOf(item: ItemView): ArmorSetAssessment | null {
    const state = this.rolls.state();
    if (state !== this.setCacheState) {
      this.setCache.clear();
      this.setCacheState = state;
    }
    const cached = this.setCache.get(item.itemHash);
    if (cached !== undefined) return cached;
    const set = this.defs?.armorSets.get(item.itemHash);
    const assessment = set
      ? assessArmorSet(set, (perk) => this.rolls.lookupSetBonus(perk))
      : null;
    this.setCache.set(item.itemHash, assessment);
    return assessment;
  }

  protected isPending(instanceId: string | undefined): boolean {
    return instanceId != null && this.pending().has(instanceId);
  }

  /**
   * Whether a cell will accept the drag. Character cells also have to fit the
   * item's class, so class-locked armor never lights up — or errors — on a
   * Guardian who could not hold it. The vault takes anything.
   */
  protected dropOk(bucketHash: number, charIndex?: number): boolean {
    const item = this.drag.dragging();
    if (item?.bucket !== bucketHash) return false;
    if (charIndex == null) return true;
    const classType = this.classOf(charIndex);
    return classType == null || fitsCharacter(item, classType);
  }

  protected classOf(charIndex: number): number | undefined {
    return this.view()?.characters[charIndex]?.character.classType;
  }

  protected endDrag(): void {
    this.drag.end();
  }

  protected kondoClear(): void {
    void this.kondoRun('Clearing', this.kondoClearItems(), () => ({ kind: 'vault' }));
  }

  protected kondoDeal(): void {
    const characterId = this.activeCharacterId();
    if (!characterId) return;
    void this.kondoRun('Dealing', this.kondoPlan().moves, () => ({
      kind: 'character',
      characterId,
    }));
  }

  protected refreshInventory(): void {
    const membership = this.account.selected();
    if (membership) void this.load(membership);
  }

  protected kondoSetLockAll(locked: boolean): void {
    void this.kondoLockRun(locked);
  }

  protected kondoRequestCancel(): void {
    this.kondoCancelRequested = true;
    this.kondoBusy.set('Stopping after the current weapon…');
  }

  protected toggleGuard(key: keyof KondoGuards): void {
    this.kondoGuards.update((guards) => ({ ...guards, [key]: !guards[key] }));
  }

  protected async toggleLock(locked: boolean): Promise<void> {
    const selected = this.selected();
    if (!selected) return;
    if (await this.setLockOne(selected.detail.item, locked)) {
      this.selected.update((current) =>
        current === selected
          ? {
              ...current,
              detail: {
                ...current.detail,
                item: { ...current.detail.item, locked: locked || undefined },
              },
            }
          : current,
      );
    }
  }

  /** One SetLockState call with the holding character as context — any
   *  character works for vault items, but another character's item is
   *  "not found". Updates the view on success. */
  private async setLockOne(item: ItemView, locked: boolean): Promise<boolean> {
    const membership = this.account.selected();
    const view = this.view();
    const instanceId = item.instanceId;
    const fallbackId = this.activeCharacterId() ?? view?.characters[0]?.characterId;
    if (!membership || !view || !instanceId || !fallbackId) return false;
    const source = locateItem(view, instanceId);
    if (!source) return false;
    const characterId = source.kind === 'character' ? source.characterId : fallbackId;
    try {
      await this.api.setLockState({
        membershipType: membership.membershipType,
        characterId,
        instanceId,
        locked,
      });
      const current = this.view();
      if (current) this.view.set(applyLockState(current, instanceId, locked));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The lock change failed.';
      this.actionError.set(`${item.name}: ${message}`);
      return false;
    }
  }

  private async kondoLockRun(locked: boolean): Promise<void> {
    const items = locked ? this.unlockedWeapons() : this.lockedWeapons();
    const verb = locked ? 'Locking' : 'Unlocking';
    this.actionError.set(null);
    this.kondoCancelRequested = false;
    let done = 0;
    for (const item of items) {
      if (this.kondoCancelRequested) break;
      this.kondoBusy.set(`${verb} ${done + 1} / ${items.length} — ${item.name}…`);
      if (!(await this.setLockOne(item, locked))) break;
      done++;
    }
    this.kondoBusy.set(null);
  }

  private async kondoRun(
    label: string,
    items: readonly ItemView[],
    target: () => MoveTarget,
  ): Promise<void> {
    this.kondoCancelRequested = false;
    let done = 0;
    for (const item of items) {
      if (this.kondoCancelRequested) break;
      this.kondoBusy.set(`${label} ${done + 1} / ${items.length} — ${item.name}…`);
      await this.moveItem(item, target());
      // moveItem reports failures through actionError; stop before the next
      // move would clear the message.
      if (this.actionError()) break;
      done++;
    }
    this.kondoBusy.set(null);
  }

  protected onDropToVault(bucketHash: number): void {
    const item = this.takeDragged(bucketHash);
    if (item) void this.moveItem(item, { kind: 'vault' });
  }

  protected onDropToCharacter(bucketHash: number, charIndex: number): void {
    const characterId = this.view()?.characters[charIndex]?.characterId;
    const item = this.takeDragged(bucketHash);
    if (item && characterId) void this.moveItem(item, { kind: 'character', characterId });
  }

  protected onDropToEquip(bucketHash: number, charIndex: number): void {
    const characterId = this.view()?.characters[charIndex]?.characterId;
    const item = this.takeDragged(bucketHash);
    if (item && characterId) void this.moveItem(item, { kind: 'character', characterId }, true);
  }

  private takeDragged(bucketHash: number): ItemView | null {
    const item = this.drag.dragging();
    this.drag.end();
    return item && item.bucket === bucketHash ? item : null;
  }

  private async moveItem(item: ItemView, target: MoveTarget, equip = false): Promise<void> {
    const membership = this.account.selected();
    const view = this.view();
    const instanceId = item.instanceId;
    if (!membership || !view || !instanceId) return;
    const source = locateItem(view, instanceId);
    if (!source || (source.kind === 'character' && source.equipped)) return;

    // Last line of defence for class-locked armor: say so plainly rather than
    // letting Bungie reject the transfer. The drop targets already refuse it.
    if (target.kind === 'character') {
      const targetClass = view.characters.find((c) => c.characterId === target.characterId)
        ?.character.classType;
      if (targetClass != null && !fitsCharacter(item, targetClass)) {
        const owner = item.classType != null ? (CLASS_NAMES[item.classType] ?? 'another class') : '';
        this.actionError.set(`${item.name} is ${owner} gear — only a ${owner} can hold it.`);
        return;
      }
    }

    const alreadyThere =
      (source.kind === 'vault' && target.kind === 'vault') ||
      (source.kind === 'character' &&
        target.kind === 'character' &&
        source.characterId === target.characterId);
    if (alreadyThere && !equip) return;

    const membershipType = membership.membershipType;
    const transfer = (characterId: string, toVault: boolean) =>
      this.api.transferItem({
        membershipType,
        characterId,
        itemHash: item.itemHash,
        instanceId,
        toVault,
      });

    this.pending.update((set) => new Set(set).add(instanceId));
    this.actionError.set(null);
    try {
      if (target.kind === 'vault') {
        if (source.kind === 'character') await transfer(source.characterId, true);
      } else {
        if (source.kind === 'vault') {
          await transfer(target.characterId, false);
        } else if (source.characterId !== target.characterId) {
          await transfer(source.characterId, true);
          await transfer(target.characterId, false);
        }
        if (equip) {
          await this.api.equipItem({ membershipType, characterId: target.characterId, instanceId });
        }
      }

      let next = this.view() ?? view;
      if (!alreadyThere) next = applyMove(next, instanceId, target);
      if (equip && target.kind === 'character') {
        next = applyEquip(next, instanceId, target.characterId);
      }
      this.view.set(next);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The transfer failed.';
      const scopeHint = /auth|privilege|permission|scope/i.test(message)
        ? ' — enable the "Move or equip Destiny gear" scope on your Bungie app, then sign out and back in.'
        : '';
      this.actionError.set(`${item.name}: ${message}${scopeHint}`);
    } finally {
      this.pending.update((set) => {
        const next = new Set(set);
        next.delete(instanceId);
        return next;
      });
    }
  }

  protected async openDetail(selection: ItemSelection): Promise<void> {
    const defs = this.defs;
    const profileData = this.profileData;
    if (!defs || !profileData) return;
    const { item, anchorEl } = selection;
    let categories: readonly SocketCategoryInfo[] = [];
    if (item.instanceId) {
      try {
        categories = (await this.api.getItemExtras(item.itemHash)).socketCategories;
      } catch {
        // Without the socket layout, every plug falls back to the mods list.
      }
    }
    const breakers = (item.breakerTypes ?? []).map(
      (type) => defs.breakers.get(type) ?? { name: BREAKER_NAMES[type] ?? 'Champion Breaker' },
    );
    this.selected.set({
      detail: buildItemDetail(
        item,
        profileData,
        defs.items,
        defs.statNames,
        categories,
        defs.socketCategoryNames,
      ),
      anchorEl,
      roll: this.rolls.assess(item),
      armorSet: this.setOf(item),
      breakers,
    });
  }

  protected emblemUrl(character: DestinyCharacter): string {
    return `url(${BUNGIE_ROOT}${character.emblemBackgroundPath})`;
  }

  private async load(membership: UserInfoCard): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.view.set(null);
    this.selected.set(null);
    void this.rolls.load().catch(() => {
      // Sheet data is an enhancement; the inventory still works without it.
    });
    try {
      const [defs, full] = await Promise.all([
        this.manifest.load(),
        this.api.getFullProfile(membership.membershipType, membership.membershipId),
      ]);
      this.defs = defs;
      this.profileData = full;
      const activities = full.characterActivities?.data ?? {};
      const active = Object.entries(activities).find(([, a]) => a.currentActivityHash !== 0);
      this.activeCharacterId.set(active?.[0] ?? null);
      this.view.set(buildInventoryView(full, defs.items, defs.breakerPerks));
    } catch (err) {
      if (err instanceof BungieApiError && err.status === 401) {
        this.auth.signOut();
        this.error.set('Your Bungie.net session expired — please sign in again.');
      } else if (this.manifest.state().kind !== 'error') {
        this.error.set(err instanceof Error ? err.message : 'Something went wrong.');
      } else {
        this.error.set(this.manifestErrorMessage());
      }
    } finally {
      this.loading.set(false);
    }
  }

  private manifestErrorMessage(): string {
    const state = this.manifest.state();
    return state.kind === 'error' ? state.message : 'Failed to load the item database.';
  }
}
