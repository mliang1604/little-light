import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';
import { BungieApiService } from './bungie-api.service';
import { ManifestService } from './manifest.service';
import { toItemView } from './inventory';
import { normalizeName } from './rolls';
import { BungieApiError } from './bungie';
import type { DestinyItemComponent, UserInfoCard } from './bungie';
import type { ItemView } from './inventory';

/** Every owned copy of an item, keyed by normalized display name. */
export type OwnedIndex = ReadonlyMap<string, readonly ItemView[]>;

/**
 * Loads the signed-in player's full inventory once per selected membership
 * and indexes it by weapon name, for ownership/satisfied analysis on the
 * shopping and My List pages.
 */
@Injectable({ providedIn: 'root' })
export class OwnershipService {
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountService);
  private readonly manifest = inject(ManifestService);
  private readonly api = inject(BungieApiService);

  readonly ownedIndex = signal<OwnedIndex | null>(null);
  readonly error = signal<string | null>(null);
  private loadedId: string | null = null;

  constructor() {
    effect(() => {
      if (!this.auth.isSignedIn()) {
        this.ownedIndex.set(null);
        this.loadedId = null;
        return;
      }
      const membership = this.account.selected();
      if (!membership) return;
      if (membership.membershipId === this.loadedId) return;
      this.loadedId = membership.membershipId;
      untracked(() => void this.load(membership));
    });
  }

  private async load(membership: UserInfoCard): Promise<void> {
    this.error.set(null);
    try {
      const [defs, profile] = await Promise.all([
        this.manifest.load(),
        this.api.getFullProfile(membership.membershipType, membership.membershipId),
      ]);
      const context = {
        sockets: profile.itemComponents.sockets?.data,
        reusable: profile.itemComponents.reusablePlugs?.data,
      };
      const instances = profile.itemComponents.instances.data ?? {};
      const index = new Map<string, ItemView[]>();
      const add = (item: DestinyItemComponent) => {
        const view = toItemView(item, defs.items, instances, context);
        const key = normalizeName(view.name);
        const list = index.get(key) ?? [];
        list.push(view);
        index.set(key, list);
      };
      for (const item of profile.profileInventory.data?.items ?? []) add(item);
      for (const list of Object.values(profile.characterInventories.data ?? {})) {
        for (const item of list.items) add(item);
      }
      for (const list of Object.values(profile.characterEquipment.data ?? {})) {
        for (const item of list.items) add(item);
      }
      this.ownedIndex.set(index);
    } catch (err) {
      if (err instanceof BungieApiError && err.status === 401) {
        this.auth.signOut();
        this.error.set('Your Bungie.net session expired — please sign in again.');
      } else {
        this.error.set(err instanceof Error ? err.message : 'Failed to check your inventory.');
      }
    }
  }
}
