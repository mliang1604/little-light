import { Injectable, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { CustomListService } from './custom-list.service';
import { decideSync } from './drive-sync';

const GSI_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'little-light-custom-list.json';
const FILES_API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const CONNECT_FLAG = 'little-light:drive-sync';

class DriveAuthError extends Error {}

/**
 * Optional Google Drive appdata sync for the custom list. Browser-only:
 * the GIS token client (loaded on first connect) grants ~1h access tokens
 * that live in memory; nothing Google-related is persisted beyond a
 * "was connected" flag. Token requests only ever run inside a user click,
 * so popup blockers stay quiet — an expired session mid-run surfaces as
 * "click Sync now" instead of a surprise popup.
 */
@Injectable({ providedIn: 'root' })
export class GoogleDriveService {
  private readonly customList = inject(CustomListService);

  readonly isConfigured = environment.googleClientId !== '';
  readonly status = signal<'off' | 'connecting' | 'on' | 'error'>('off');
  readonly wasConnected = signal(localStorage.getItem(CONNECT_FLAG) === '1');
  readonly lastSyncedAt = signal<Date | null>(null);
  readonly error = signal<string | null>(null);

  private gsiLoad: Promise<void> | null = null;
  private tokenClient: google.accounts.oauth2.TokenClient | null = null;
  private tokenWaiter: ((response: google.accounts.oauth2.TokenResponse) => void) | null = null;
  private token: { readonly value: string; readonly expiresAt: number } | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private fileId: string | null = null;

  /** Connect (or reconnect) — must be called from a click. */
  async connect(): Promise<void> {
    if (!this.isConfigured) return;
    this.error.set(null);
    this.status.set('connecting');
    try {
      await this.requestToken();
      localStorage.setItem(CONNECT_FLAG, '1');
      this.wasConnected.set(true);
      await this.runSync();
      this.status.set('on');
    } catch (err) {
      this.status.set('error');
      this.error.set(err instanceof Error ? err.message : 'Could not connect to Google Drive.');
    }
  }

  disconnect(): void {
    localStorage.removeItem(CONNECT_FLAG);
    this.wasConnected.set(false);
    if (this.token && typeof google !== 'undefined') {
      google.accounts.oauth2.revoke(this.token.value);
    }
    this.token = null;
    this.fileId = null;
    this.lastSyncedAt.set(null);
    this.error.set(null);
    this.status.set('off');
  }

  /** Manual sync — from a click, so an expired token may re-prompt. */
  async syncNow(): Promise<void> {
    if (!this.isConfigured) return;
    this.error.set(null);
    try {
      if (!this.hasValidToken()) await this.requestToken();
      await this.runSync();
      this.status.set('on');
    } catch (err) {
      this.status.set('error');
      this.error.set(err instanceof Error ? err.message : 'Sync failed.');
    }
  }

  /** Debounced background sync after list mutations; never prompts. */
  scheduleSync(): void {
    if (this.status() !== 'on') return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      if (!this.hasValidToken()) {
        this.status.set('error');
        this.error.set('The Google session expired — click Sync now to push your latest changes.');
        return;
      }
      void this.runSync()
        .then(() => this.status.set('on'))
        .catch((err: unknown) => {
          this.status.set('error');
          this.error.set(err instanceof Error ? err.message : 'Sync failed.');
        });
    }, 2000);
  }

  private hasValidToken(): boolean {
    return this.token !== null && this.token.expiresAt > Date.now();
  }

  private async runSync(): Promise<void> {
    const remote = await this.download();
    const decision = decideSync(this.customList.document(), remote);
    if (decision.action === 'error') throw new Error(decision.message);
    if (decision.action === 'pull' && decision.doc) this.customList.replaceAll(decision.doc);
    if (decision.action === 'push') await this.upload();
    this.lastSyncedAt.set(new Date());
  }

  private loadGsi(): Promise<void> {
    this.gsiLoad ??= new Promise<void>((resolve, reject) => {
      if (typeof google !== 'undefined') {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = GSI_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        this.gsiLoad = null;
        reject(new Error('The Google sign-in script could not load (blocked?).'));
      };
      document.head.appendChild(script);
    });
    return this.gsiLoad;
  }

  private async requestToken(): Promise<void> {
    await this.loadGsi();
    this.tokenClient ??= google.accounts.oauth2.initTokenClient({
      client_id: environment.googleClientId,
      scope: SCOPE,
      callback: (response) => this.tokenWaiter?.(response),
      error_callback: (error) =>
        this.tokenWaiter?.({ error: error.type ?? 'popup', error_description: error.message }),
    });
    const response = await new Promise<google.accounts.oauth2.TokenResponse>((resolve) => {
      this.tokenWaiter = resolve;
      this.tokenClient!.requestAccessToken();
    });
    this.tokenWaiter = null;
    if (!response.access_token) {
      throw new DriveAuthError(
        response.error === 'popup_closed'
          ? 'The Google window was closed before finishing.'
          : (response.error_description ?? 'Google did not grant access.'),
      );
    }
    const lifetime = Math.max(60, (response.expires_in ?? 3600) - 60);
    this.token = { value: response.access_token, expiresAt: Date.now() + lifetime * 1000 };
  }

  private authHeaders(): Record<string, string> {
    if (!this.token) throw new DriveAuthError('Not connected to Google Drive.');
    return { Authorization: `Bearer ${this.token.value}` };
  }

  private async driveFetch(url: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(url, { ...init, headers: { ...this.authHeaders(), ...init?.headers } });
    if (response.status === 401 || response.status === 403) {
      this.token = null;
      throw new DriveAuthError('The Google session expired — click Sync now to reconnect.');
    }
    if (!response.ok) {
      throw new Error(`Google Drive request failed (${response.status}).`);
    }
    return response;
  }

  private async findFileId(): Promise<string | null> {
    if (this.fileId) return this.fileId;
    const query = encodeURIComponent(`name='${FILE_NAME}'`);
    const response = await this.driveFetch(
      `${FILES_API}?spaces=appDataFolder&q=${query}&fields=files(id)`,
    );
    const body = (await response.json()) as { files?: readonly { id: string }[] };
    this.fileId = body.files?.[0]?.id ?? null;
    return this.fileId;
  }

  private async download(): Promise<unknown> {
    const id = await this.findFileId();
    if (!id) return null;
    const response = await this.driveFetch(`${FILES_API}/${id}?alt=media`);
    return (await response.json()) as unknown;
  }

  private async upload(): Promise<void> {
    const content = JSON.stringify(this.customList.document());
    const id = await this.findFileId();
    if (id) {
      await this.driveFetch(`${UPLOAD_API}/${id}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: content,
      });
      return;
    }
    const boundary = 'little-light-sync';
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] })}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
    const response = await this.driveFetch(`${UPLOAD_API}?uploadType=multipart`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    const created = (await response.json()) as { id?: string };
    this.fileId = created.id ?? null;
  }
}
