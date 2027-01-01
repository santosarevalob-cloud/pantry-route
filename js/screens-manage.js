import { APP_VERSION, DATA_VERSION } from './version.js';
import { formatLocalDateTime, getBackupReminderStatus } from './dates.js';
import {
  addNote,
  buildCategoryMap,
  clearActionHistory,
  deleteNote,
  formatLocationTitle,
  generateId,
  isItemEnabledOnLocation,
  recordActionHistory,
  toggleNoteDone,
  undoHistoryEntry,
  updateNoteText,
} from './logic.js';
import {
  BRING_TIMINGS,
  DEFAULT_LEVEL_LOW,
  DEFAULT_LEVEL_TARGET,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
  SNACK_ITEM_IDS,
  createLocation,
} from './seed-data.js';
import {
  clearRestoreSafetyCopy,
  loadRestoreSafetyCopy,
  saveRestoreSafetyCopy,
  shareOrDownloadBackup,
  validateBackupPayload,
} from './storage.js';
import { confirmAction, escapeHtml, ICONS, openModal, showToast } from './ui-helpers.js';

function sanitizeTelHref(phone) {
  return String(phone || '').replace(/[^0-9+*#,;]/g, '');
}

function moveArrayItem(arr, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= arr.length) return false;
  const [removed] = arr.splice(index, 1);
  arr.splice(target, 0, removed);
  return true;
}

let activeNotesFilter = 'all';

/**
 * Notes Screen: General notes + floor-tagged notes (added here or via chat box "note ...").
 */
export function renderNotesScreen({ state, now, navigate, commit, rerender }) {
  if (!Array.isArray(state.notes)) state.notes = [];
  const locMap = new Map((state.locations || []).map((l) => [l.id, l]));

  const allNotes = state.notes;
  const openNotes = allNotes.filter((n) => !n.done);
  const doneNotes = allNotes.filter((n) => n.done);
  const generalOpen = openNotes.filter((n) => !n.locationId);
  const floorOpen = openNotes.filter((n) => Boolean(n.locationId));

  let visible = openNotes;
  if (activeNotesFilter === 'general') visible = generalOpen;
  else if (activeNotesFilter === 'floor') visible = floorOpen;
  else if (activeNotesFilter === 'done') visible = doneNotes;

  const floorsWithNotes = (state.locations || []).filter((l) => typeof l.notes === 'string' && l.notes.trim());

  const openNoteModal = (existing = null) => {
    const optionsHtml = [
      `<option value=""${!existing?.locationId ? ' selected' : ''}>General note (no floor)</option>`,
      ...(state.locations || []).map(
        (loc) =>
          `<option value="${escapeHtml(loc.id)}"${existing?.locationId === loc.id ? ' selected' : ''}>${escapeHtml(formatLocationTitle(loc))}</option>`
      ),
    ].join('');

    openModal({
      title: existing ? 'Edit Note' : 'Add Note',
      bodyHtml: `
        <form id="note-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="note-text-input">Note</label>
            <textarea id="note-text-input" class="textarea" required placeholder="Write a note...">${escapeHtml(existing?.text || '')}</textarea>
          </div>
          <div class="field">
            <label class="field-label" for="note-floor-select">Floor (optional)</label>
            <select id="note-floor-select" class="select">${optionsHtml}</select>
          </div>
          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Note' : 'Add Note'}</button>
        </form>
      `,
      onMount(modalRoot, close) {
        modalRoot.querySelector('#note-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const textVal = modalRoot.querySelector('#note-text-input').value.trim();
          const locId = modalRoot.querySelector('#note-floor-select').value || null;
          if (!textVal) return;

          if (existing) {
            updateNoteText(state, existing.id, textVal, new Date());
            existing.locationId = locId;
            showToast('Note updated');
          } else {
            const added = addNote(state, textVal, { locationId: locId }, new Date());
            if (added) {
              recordActionHistory(
                state,
                `Added note: ${added.text.slice(0, 40)}`,
                { kind: 'note_add', noteId: added.id },
                new Date()
              );
            }
            showToast('Note saved');
          }
          await commit();
          close();
          rerender();
        });
      },
    });
  };

  const pillBtn = (id, label, count) => `
    <button type="button" class="alert-filter-pill${activeNotesFilter === id ? ' is-active' : ''}" data-notes-filter="${id}">
      ${escapeHtml(label)} (${count})
    </button>
  `;

  const notesListHtml = visible.length
    ? visible
        .map((n) => {
          const loc = n.locationId ? locMap.get(n.locationId) : null;
          const timeText = formatLocalDateTime(n.updatedAt || n.createdAt, now);
          return `
            <div class="note-row${n.done ? ' is-done' : ''}" data-note-id="${escapeHtml(n.id)}">
              <button type="button" class="supply-check-tap" data-toggle-note="${escapeHtml(n.id)}" aria-label="${n.done ? 'Reopen note' : 'Mark note done'}">
                <span class="supply-circle" style="${n.done ? 'background:var(--green);border-color:var(--green);color:var(--accent-text)' : ''}">${n.done ? '✓' : ''}</span>
              </button>
              <button type="button" class="note-main-btn" data-edit-note="${escapeHtml(n.id)}">
                <span class="note-text">${escapeHtml(n.text)}</span>
                <span class="small muted">
                  ${loc ? `<strong style="color:var(--text)">${escapeHtml(formatLocationTitle(loc))}</strong> • ` : 'General • '}${escapeHtml(timeText)}
                </span>
              </button>
              <button type="button" class="date-del-x" data-del-note="${escapeHtml(n.id)}" aria-label="Delete note">×</button>
            </div>
          `;
        })
        .join('')
    : `
      <div class="card card-stack">
        <div style="font-weight:700">${
          activeNotesFilter === 'done' ? 'No done notes yet' : 'No notes yet'
        }</div>
        <div class="small muted">Tap <strong>+ Add Note</strong> above, or type <strong>note ...</strong> in the chat box anytime (with or without a floor number).</div>
      </div>
    `;

  const floorNotesCardHtml =
    activeNotesFilter !== 'done' && floorsWithNotes.length
      ? `
        <section class="card card-stack">
          <h3 class="section-heading" style="margin:0">Saved Floor Info Notes</h3>
          ${floorsWithNotes
            .map(
              (loc) => `
                <button type="button" class="list-row-btn" data-jump-floor-note="${escapeHtml(loc.id)}">
                  <div class="list-row-main">
                    <div class="list-row-title">${escapeHtml(formatLocationTitle(loc))}</div>
                    <div class="small muted">${escapeHtml(loc.notes.trim())}</div>
                  </div>
                  <span aria-hidden="true" style="font-size:1.25rem;color:var(--text-muted)">›</span>
                </button>
              `
            )
            .join('')}
        </section>
      `
      : '';

  return {
    title: 'Notes',
    subtitle: `${openNotes.length} open${doneNotes.length ? ` • ${doneNotes.length} done` : ''}`,
    html: `
      <button type="button" class="btn btn-primary btn-block" id="btn-add-note">+ Add Note</button>
      <div class="alert-filter-pills" role="tablist" aria-label="Filter notes">
        ${pillBtn('all', 'Open', openNotes.length)}
        ${pillBtn('general', 'General', generalOpen.length)}
        ${pillBtn('floor', 'Floors', floorOpen.length)}
        ${pillBtn('done', 'Done', doneNotes.length)}
      </div>
      <div class="card-stack" data-testid="notes-list">${notesListHtml}</div>
      ${floorNotesCardHtml}
    `,
    bind(root) {
      root.querySelector('#btn-add-note').addEventListener('click', () => openNoteModal(null));
      root.querySelectorAll('[data-notes-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeNotesFilter = btn.dataset.notesFilter;
          rerender();
        });
      });
      root.querySelectorAll('[data-toggle-note]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const note = state.notes.find((n) => n.id === btn.dataset.toggleNote);
          if (!note) return;
          const prevDone = Boolean(note.done);
          const prevDoneAt = note.doneAt || null;
          toggleNoteDone(state, note.id, new Date());
          recordActionHistory(
            state,
            `${note.done ? 'Completed' : 'Reopened'} note: ${note.text.slice(0, 36)}`,
            { kind: 'note_toggle', noteId: note.id, prevDone, prevDoneAt },
            new Date()
          );
          await commit();
          rerender();
        });
      });
      root.querySelectorAll('[data-edit-note]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const note = state.notes.find((n) => n.id === btn.dataset.editNote);
          if (note) openNoteModal(note);
        });
      });
      root.querySelectorAll('[data-del-note]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const note = state.notes.find((n) => n.id === btn.dataset.delNote);
          if (!note) return;
          const ok = await confirmAction({
            title: 'Delete note?',
            message: `Remove "${note.text}"?`,
            confirmLabel: 'Delete Note',
          });
          if (!ok) return;
          const snapshot = { kind: 'note_delete', note: { ...note } };
          deleteNote(state, note.id);
          recordActionHistory(state, `Deleted note: ${note.text.slice(0, 36)}`, snapshot, new Date());
          await commit();
          showToast('Note deleted');
          rerender();
        });
      });
      root.querySelectorAll('[data-jump-floor-note]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloorNote}`));
      });
    },
  };
}

/**
 * More Tab Hub (Notes, Contacts & Settings)
 */
export function renderMoreScreen({ state, now, navigate, commit, applyThemeMode }) {
  const lastBackupText = state.lastBackupAt
    ? formatLocalDateTime(state.lastBackupAt, now)
    : 'Never';
  const backupStatus = getBackupReminderStatus(state.lastBackupAt, state.createdAt, now, 7);
  const openNoteCount = (state.notes || []).filter((n) => !n.done).length;
  const curTheme = state.settings?.themeMode || 'dark';
  const isLight = curTheme === 'light';

  return {
    title: 'More',
    subtitle: `Pantry Route v${APP_VERSION}`,
    html: `
      <div class="card-stack">
        <button type="button" class="list-row-btn" id="more-go-notes">
          <div class="list-row-main">
            <div class="list-row-title">Notes</div>
            <div class="small muted">${
              openNoteCount
                ? `${openNoteCount} open ${openNoteCount === 1 ? 'note' : 'notes'}`
                : 'General & floor notes (also from chat box)'
            }</div>
          </div>
          <span aria-hidden="true" style="font-size:1.3rem;font-weight:700;color:var(--text-muted)">›</span>
        </button>

        <button type="button" class="list-row-btn" id="more-go-contacts">
          <div class="list-row-main">
            <div class="list-row-title">Contacts</div>
            <div class="small muted">${
              state.contacts.length
                ? `${state.contacts.length} tech phone ${state.contacts.length === 1 ? 'number' : 'numbers'}`
                : 'Tech & support phone numbers'
            }</div>
          </div>
          <span aria-hidden="true" style="font-size:1.3rem;font-weight:700;color:var(--text-muted)">›</span>
        </button>

        <button type="button" class="list-row-btn" id="more-go-settings">
          <div class="list-row-main">
            <div class="list-row-title">Settings</div>
            <div class="small muted">Appearance, floors, items, backup &amp; version${backupStatus.overdue ? ' • Backup reminder' : ''}</div>
          </div>
          <span aria-hidden="true" style="font-size:1.3rem;font-weight:700;color:var(--text-muted)">›</span>
        </button>

        <button type="button" class="list-row-btn" id="more-toggle-theme">
          <div class="list-row-main">
            <div class="list-row-title">Switch to ${isLight ? 'Dark' : 'Light'} Mode</div>
            <div class="small muted">Currently ${escapeHtml(curTheme === 'auto' ? 'Auto (matches iPhone)' : isLight ? 'Light' : 'Dark (default)')}</div>
          </div>
          <span aria-hidden="true" style="display:flex;color:var(--accent)">${isLight ? ICONS.moon : ICONS.sun}</span>
        </button>
      </div>

      <div class="card card-stack">
        <div class="small">App version: <strong>${escapeHtml(APP_VERSION)}</strong></div>
        <div class="small muted">Last backup: ${escapeHtml(lastBackupText)}</div>
      </div>
    `,
    bind(root) {
      root.querySelector('#more-go-notes').addEventListener('click', () => navigate('notes'));
      root.querySelector('#more-go-contacts').addEventListener('click', () => navigate('contacts'));
      root.querySelector('#more-go-settings').addEventListener('click', () => navigate('settings'));
      root.querySelector('#more-toggle-theme').addEventListener('click', async () => {
        const nextMode = isLight ? 'dark' : 'light';
        state.settings.themeMode = nextMode;
        if (typeof applyThemeMode === 'function') applyThemeMode(nextMode);
        await commit();
        showToast(nextMode === 'dark' ? 'Dark Mode on' : 'Light Mode on');
      });
    },
  };
}

/**
 * Screen 7: Contacts
 */
export function renderContactsScreen({ state, commit, rerender }) {
  const openContactModal = (existing = null) => {
    openModal({
      title: existing ? 'Edit Contact' : 'Add Tech Contact',
      bodyHtml: `
        <form id="contact-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="contact-name">Name</label>
            <input id="contact-name" type="text" class="input" required value="${escapeHtml(existing?.name || '')}" placeholder="For example: Alex Rivera">
          </div>
          <div class="field">
            <label class="field-label" for="contact-role">Role (optional)</label>
            <input id="contact-role" type="text" class="input" value="${escapeHtml(existing?.role || '')}" placeholder="For example: Espresso tech">
          </div>
          <div class="field">
            <label class="field-label" for="contact-phone">Phone number</label>
            <input id="contact-phone" type="tel" class="input" required value="${escapeHtml(existing?.phone || '')}" placeholder="For example: 555-234-5678">
          </div>
          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Contact' : 'Add Contact'}</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        modalRoot.querySelector('#contact-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#contact-name').value.trim();
          const role = modalRoot.querySelector('#contact-role').value.trim();
          const phone = modalRoot.querySelector('#contact-phone').value.trim();
          if (!name || !phone) return;

          if (existing) {
            existing.name = name;
            existing.role = role;
            existing.phone = phone;
            showToast('Contact updated');
          } else {
            state.contacts.push({
              id: generateId('contact'),
              name,
              role,
              phone,
            });
            showToast('Contact added');
          }
          await commit();
          close();
          rerender();
        });
      },
    });
  };

  const listHtml = state.contacts.length
    ? state.contacts
        .map((c) => {
          const tel = sanitizeTelHref(c.phone);
          return `
            <div class="card card-stack">
              <div>
                <div class="list-row-title">${escapeHtml(c.name)}</div>
                ${c.role ? `<div class="small muted">${escapeHtml(c.role)}</div>` : ''}
              </div>
              <a class="call-btn" href="tel:${escapeHtml(tel)}">
                ${ICONS.phone} Call ${escapeHtml(c.phone)}
              </a>
              <div class="btn-row">
                <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-contact="${escapeHtml(c.id)}">Edit</button>
                <button type="button" class="btn btn-danger btn-compact" style="flex:1" data-del-contact="${escapeHtml(c.id)}">Delete</button>
              </div>
            </div>
          `;
        })
        .join('')
    : `
      <div class="card card-stack">
        <div style="font-weight:700">No tech contacts saved yet</div>
        <div class="small muted">Add repair techs or support phone numbers here. Tapping a phone number calls it directly.</div>
      </div>
    `;

  return {
    title: 'Contacts',
    subtitle: 'Tech & support phone numbers',
    backTo: 'more',
    html: `
      <button type="button" class="btn btn-primary btn-block" id="btn-add-contact">+ Add Contact</button>
      <div class="card-stack">${listHtml}</div>
    `,
    bind(root) {
      root.querySelector('#btn-add-contact').addEventListener('click', () => openContactModal(null));

      root.querySelectorAll('[data-edit-contact]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const contact = state.contacts.find((c) => c.id === btn.dataset.editContact);
          if (contact) openContactModal(contact);
        });
      });

      root.querySelectorAll('[data-del-contact]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const contact = state.contacts.find((c) => c.id === btn.dataset.delContact);
          if (!contact) return;
          const ok = await confirmAction({
            title: 'Delete contact?',
            message: `Remove ${contact.name} (${contact.phone}) from Contacts?`,
            confirmLabel: 'Delete Contact',
          });
          if (!ok) return;
          state.contacts = state.contacts.filter((c) => c.id !== contact.id);
          await commit();
          showToast('Contact deleted');
          rerender();
        });
      });
    },
  };
}

/**
 * Screen 8: Settings
 */
export function renderSettingsScreen({
  state,
  now,
  navigate,
  commit,
  replaceState,
  rerender,
  runtimeStatus,
  safetyCopy,
  refreshSafetyCopy,
  checkForUpdates,
  applyThemeMode,
}) {
  const lastBackupText = state.lastBackupAt
    ? formatLocalDateTime(state.lastBackupAt, now)
    : 'Never';

  const offlineText = runtimeStatus?.swReady
    ? 'Ready (works without signal)'
    : runtimeStatus?.swSupported
    ? 'Preparing offline copy...'
    : 'Not supported in this preview';

  const storageText = runtimeStatus?.persisted
    ? 'Protected (phone asked not to clear data)'
    : 'Standard phone storage';

  const undoRestoreHtml = safetyCopy
    ? `
      <div class="banner banner-info">
        <div class="banner-title">Safety copy available</div>
        <div class="small">Saved right before your last restore (${escapeHtml(formatLocalDateTime(safetyCopy.savedAt, now))}).</div>
        <button type="button" class="btn btn-secondary btn-block" id="btn-undo-restore">Undo Last Restore</button>
      </div>
    `
    : '';

  const backupStatus = getBackupReminderStatus(state.lastBackupAt, state.createdAt, now, 7);
  const historyList = Array.isArray(state.actionHistory) ? state.actionHistory : [];
  const activeHistoryCount = historyList.filter((h) => !h.undone).length;
  const renderHistoryRowHtml = (h) => `
    <div class="history-row${h.undone ? ' is-undone' : ''}" data-history-id="${escapeHtml(h.id)}">
      <div class="history-row-main">
        <div class="history-row-label">${escapeHtml(h.label)}</div>
        <div class="small muted">${escapeHtml(formatLocalDateTime(h.createdAt, now))}</div>
      </div>
      ${
        h.undone
          ? `<span class="pill pill-gray">Undone</span>`
          : `<button type="button" class="btn btn-secondary btn-compact" data-undo-history="${escapeHtml(h.id)}">Undo</button>`
      }
    </div>
  `;
  const historyPreviewHtml = historyList.length
    ? `
      <div class="history-list">
        ${historyList.slice(0, 5).map(renderHistoryRowHtml).join('')}
      </div>
      <div class="btn-row">
        ${
          historyList.length > 5
            ? `<button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="btn-view-all-history">View all (${historyList.length})</button>`
            : ''
        }
        <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="btn-clear-history">Clear History</button>
      </div>
    `
    : `<div class="small muted">No recent changes recorded yet. From now on, every alert, count, pod, snack, date, and Quick Log change you make will appear here so you can undo it anytime.</div>`;

  const backupAlertHtml = backupStatus.overdue
    ? `
      <div class="banner banner-orange" data-testid="backup-reminder">
        <div class="banner-title">Backup reminder</div>
        <div class="small">${
          backupStatus.neverBackedUp
            ? 'Save a backup file to protect your pantry data (more than 7 days since setup).'
            : `Last backup was ${backupStatus.daysAgo} days ago (${escapeHtml(formatLocalDateTime(state.lastBackupAt, now))}).`
        }</div>
        <button type="button" class="btn btn-secondary btn-compact" id="btn-backup-banner">Save Backup Now</button>
      </div>
    `
    : '';

  return {
    title: 'Settings',
    subtitle: `Version ${APP_VERSION}`,
    backTo: 'more',
    html: `
      ${backupAlertHtml}

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Setup & Lists</h3>
        <button type="button" class="list-row-btn" id="btn-go-floors">
          <div class="list-row-main">
            <div class="list-row-title">Edit Floors & Route Order</div>
            <div class="small muted">${state.locations.length} total (${state.locations.filter((l) => l.active).length} active)</div>
          </div>
          <span aria-hidden="true" style="font-size:1.3rem;font-weight:700">›</span>
        </button>

        <button type="button" class="list-row-btn" id="btn-go-items">
          <div class="list-row-main">
            <div class="list-row-title">Edit Items & Categories</div>
            <div class="small muted">${state.items.length} items across ${state.categories.length} categories</div>
          </div>
          <span aria-hidden="true" style="font-size:1.3rem;font-weight:700">›</span>
        </button>
      </section>

      <section class="card card-stack" data-testid="recent-changes-card">
        <div class="section-header-row" style="padding:0">
          <h3 class="section-heading" style="margin:0">Recent Changes (Undo)</h3>
          ${activeHistoryCount > 0 ? `<span class="small muted">${activeHistoryCount} undoable</span>` : ''}
        </div>
        ${historyPreviewHtml}
      </section>

      <section class="card card-stack" data-testid="appearance-card">
        <h3 class="section-heading" style="margin-top:0">Appearance</h3>
        <div class="seg-control" role="radiogroup" aria-label="App theme">
          ${[
            ['dark', 'Dark'],
            ['light', 'Light'],
            ['auto', 'Auto'],
          ]
            .map(([id, label]) => {
              const cur = state.settings?.themeMode || 'dark';
              return `<button type="button" role="radio" aria-checked="${cur === id ? 'true' : 'false'}" class="seg-btn${cur === id ? ' is-active' : ''}" data-set-theme="${id}">${label}</button>`;
            })
            .join('')}
        </div>
        <div class="small muted">Dark Liquid Glass is the default. Pick Light anytime, or Auto to match your iPhone.</div>
      </section>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Floor Screen</h3>
        <label class="toggle-setting-row" for="toggle-minimal-floor">
          <div style="min-width:0;flex:1">
            <div style="font-weight:650;font-size:0.95rem">Liquid Glass minimal view</div>
            <div class="small muted">Puts Needed &amp; Reminders on top, Date-first Milk rows below, compact Flavia strip, and hides Sugar &amp; Nespresso checkboxes.</div>
          </div>
          <input type="checkbox" id="toggle-minimal-floor" class="toggle-checkbox" ${state.settings.minimalFloorView ? 'checked' : ''}>
        </label>
      </section>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Alerts</h3>

        <div class="field">
          <div class="field-label">Expiring soon warning (days)</div>
          <div class="small muted">Items expiring within this many days show in "Expiring soon" (default 3).</div>
          <div class="counter-controls" style="margin-top:4px">
            <button type="button" class="step-btn" id="btn-exp-days-minus" aria-label="Decrease expiring soon days">−</button>
            <input type="text" inputmode="numeric" pattern="[0-9]*" id="input-exp-days" class="count-input" value="${state.settings.expiringSoonDays}" aria-label="Expiring soon days">
            <button type="button" class="step-btn" id="btn-exp-days-plus" aria-label="Increase expiring soon days">+</button>
          </div>
        </div>
      </section>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Backup & Restore</h3>
        <div class="small muted">Last backup: <strong>${escapeHtml(lastBackupText)}</strong></div>
        <div class="small muted">Saves one file containing all floors, counts, expiration dates, photos, reminders, items, and contacts.</div>
        <button type="button" class="btn btn-primary btn-block" id="btn-backup-now">Save Backup File</button>
        <button type="button" class="btn btn-secondary btn-block" id="btn-restore-pick">Restore from Backup File</button>
        <input type="file" id="restore-file-input" class="sr-only-input" accept=".json,application/json">
        ${undoRestoreHtml}
      </section>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">App Info</h3>
        <div class="small">App version: <strong>${escapeHtml(APP_VERSION)}</strong> (data format v${DATA_VERSION})</div>
        <div class="small">Offline mode: <strong>${escapeHtml(offlineText)}</strong></div>
        <div class="small">Phone storage: <strong>${escapeHtml(storageText)}</strong></div>
        <button type="button" class="btn btn-secondary btn-compact" id="btn-check-update">Check for App Update</button>
      </section>
    `,
    bind(root) {
      root.querySelector('#btn-go-floors').addEventListener('click', () => navigate('settings-floors'));
      root.querySelector('#btn-go-items').addEventListener('click', () => navigate('settings-items'));
      root.querySelectorAll('[data-set-theme]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const mode = btn.dataset.setTheme;
          state.settings.themeMode = mode;
          if (typeof applyThemeMode === 'function') applyThemeMode(mode);
          await commit();
          rerender();
        });
      });
      root.querySelector('#toggle-minimal-floor')?.addEventListener('change', async (e) => {
        state.settings.minimalFloorView = Boolean(e.target.checked);
        await commit();
        showToast(
          state.settings.minimalFloorView
            ? 'Minimal floor view on'
            : 'Full supply checkboxes restored'
        );
      });
      root.querySelector('#btn-backup-banner')?.addEventListener('click', () => {
        root.querySelector('#btn-backup-now')?.click();
      });

      const handleUndoHistory = async (histId) => {
        const res = undoHistoryEntry(state, histId);
        if (!res.ok) {
          showToast('Could not undo that change');
          return false;
        }
        await commit();
        showToast(`Undone: ${res.entry.label}`);
        return true;
      };

      root.querySelectorAll('[data-undo-history]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (await handleUndoHistory(btn.dataset.undoHistory)) {
            rerender();
          }
        });
      });

      root.querySelector('#btn-view-all-history')?.addEventListener('click', () => {
        const renderAll = () => {
          const all = Array.isArray(state.actionHistory) ? state.actionHistory : [];
          return all.length
            ? `<div class="history-list">${all.map(renderHistoryRowHtml).join('')}</div>`
            : `<div class="small muted">No recent changes left.</div>`;
        };
        openModal({
          title: 'Recent Changes (Undo)',
          bodyHtml: `
            <div class="card-stack">
              <div id="all-history-body">${renderAll()}</div>
              <button type="button" class="btn btn-primary btn-block" id="hist-modal-done">Done</button>
            </div>
          `,
          onMount(modalRoot, close) {
            const bindRows = () => {
              modalRoot.querySelectorAll('[data-undo-history]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                  if (await handleUndoHistory(btn.dataset.undoHistory)) {
                    rerender();
                    modalRoot.querySelector('#all-history-body').innerHTML = renderAll();
                    bindRows();
                  }
                });
              });
            };
            bindRows();
            modalRoot.querySelector('#hist-modal-done').addEventListener('click', close);
          },
        });
      });

      root.querySelector('#btn-clear-history')?.addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Clear change history?',
          message: 'This only clears the Undo list. Your floors, counts, and dates stay untouched.',
          confirmLabel: 'Clear History',
        });
        if (!ok) return;
        clearActionHistory(state);
        await commit();
        showToast('History cleared');
        rerender();
      });

      const setExpDays = async (nextVal) => {
        state.settings.expiringSoonDays = Math.max(0, Math.floor(Number(nextVal) || 0));
        await commit();
        rerender();
      };

      root.querySelector('#btn-exp-days-minus').addEventListener('click', () => {
        setExpDays(state.settings.expiringSoonDays - 1);
      });
      root.querySelector('#btn-exp-days-plus').addEventListener('click', () => {
        setExpDays(state.settings.expiringSoonDays + 1);
      });
      root.querySelector('#input-exp-days').addEventListener('change', (e) => {
        const cleaned = e.target.value.replace(/[^0-9]/g, '');
        setExpDays(cleaned === '' ? 0 : Number(cleaned));
      });

      root.querySelector('#btn-backup-now').addEventListener('click', async () => {
        const result = await shareOrDownloadBackup(state, new Date());
        if (result.cancelled) {
          showToast('Backup cancelled');
          return;
        }
        state.lastBackupAt = new Date().toISOString();
        await commit();
        showToast(
          result.method === 'share'
            ? 'Backup ready — choose Save to Files'
            : `Downloaded ${result.filename}`
        );
        rerender();
      });

      const fileInput = root.querySelector('#restore-file-input');
      root.querySelector('#btn-restore-pick').addEventListener('click', () => {
        fileInput.value = '';
        fileInput.click();
      });

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;

        let parsed;
        try {
          parsed = JSON.parse(await file.text());
        } catch {
          openModal({
            title: 'Could not read backup file',
            bodyHtml: `
              <p style="margin:0">That file could not be read as a valid Pantry Route backup. Nothing was changed.</p>
              <button type="button" class="btn btn-primary btn-block" id="err-ok">OK</button>
            `,
            onMount: (m, close) => m.querySelector('#err-ok').addEventListener('click', close),
          });
          return;
        }

        const validation = validateBackupPayload(parsed);
        if (!validation.valid) {
          openModal({
            title: 'Invalid backup file',
            bodyHtml: `
              <p style="margin:0">${escapeHtml(validation.error)} Nothing was changed.</p>
              <button type="button" class="btn btn-primary btn-block" id="err-ok">OK</button>
            `,
            onMount: (m, close) => m.querySelector('#err-ok').addEventListener('click', close),
          });
          return;
        }

        const exportedDesc = validation.exportedAt
          ? formatLocalDateTime(validation.exportedAt, new Date())
          : 'Unknown date';

        const ok = await confirmAction({
          title: 'Replace all current data?',
          message:
            `This backup was saved ${exportedDesc} and contains ` +
            `${validation.summary.floorsCount} floors, ${validation.summary.itemsCount} items, and ${validation.summary.contactsCount} contacts. ` +
            `Restoring will replace all current data on this phone (a temporary safety copy will be kept so you can undo).`,
          confirmLabel: 'Replace Current Data',
          cancelLabel: 'Cancel',
          dangerous: true,
        });

        if (!ok) return;

        await saveRestoreSafetyCopy(state, new Date());
        await replaceState(validation.data);
        await refreshSafetyCopy();
        showToast('Backup restored');
        rerender();
      });

      const undoBtn = root.querySelector('#btn-undo-restore');
      if (undoBtn && safetyCopy) {
        undoBtn.addEventListener('click', async () => {
          const ok = await confirmAction({
            title: 'Undo last restore?',
            message: 'Bring back the data you had right before restoring that backup?',
            confirmLabel: 'Restore Previous Data',
            cancelLabel: 'Keep Current',
            dangerous: false,
          });
          if (!ok) return;

          await replaceState(safetyCopy.data);
          await clearRestoreSafetyCopy();
          await refreshSafetyCopy();
          showToast('Previous data restored');
          rerender();
        });
      }

      root.querySelector('#btn-check-update').addEventListener('click', async () => {
        if (typeof checkForUpdates === 'function') await checkForUpdates();
      });
    },
  };
}

/**
 * Sub-screen: Manage Machine Types
 */
export function renderManageMachineTypesScreen({ state, commit, rerender }) {
  const openTypeModal = (existing = null) => {
    const defaultIds = new Set(existing?.defaultItemIds || []);
    const machineItems = state.items.filter((it) => {
      const cat = state.categories.find((c) => c.id === it.categoryId);
      return Boolean(it.requiresMachine || cat?.requiresMachine || defaultIds.has(it.id));
    });

    openModal({
      title: existing ? `Edit ${existing.name}` : 'Add Machine Type',
      bodyHtml: `
        <form id="mt-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="mt-name">Type name</label>
            <input id="mt-name" type="text" class="input" required value="${escapeHtml(existing?.name || '')}" placeholder="For example: Keurig">
          </div>
          <div class="card-stack">
            <div class="field-label">Default items used by this machine type</div>
            ${machineItems
              .map(
                (it) => `
                  <label class="switch-row" style="min-height:42px;border-bottom:1px solid var(--border)">
                    <span class="small">${escapeHtml(it.name)}</span>
                    <input type="checkbox" class="switch-input" data-mt-item="${escapeHtml(it.id)}" ${defaultIds.has(it.id) ? 'checked' : ''}>
                  </label>
                `
              )
              .join('')}
          </div>
          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Machine Type' : 'Add Machine Type'}</button>
        </form>
      `,
      onMount(modalRoot, close) {
        modalRoot.querySelector('#mt-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#mt-name').value.trim();
          if (!name) return;
          const itemIds = Array.from(modalRoot.querySelectorAll('[data-mt-item]:checked')).map(
            (el) => el.dataset.mtItem
          );
          if (existing) {
            existing.name = name;
            existing.defaultItemIds = itemIds;
            showToast('Machine type saved');
          } else {
            state.machineTypes.push({
              id: generateId('mt'),
              name,
              defaultItemIds: itemIds,
            });
            showToast('Machine type added');
          }
          await commit();
          close();
          rerender();
        });
      },
    });
  };

  const rowsHtml = state.machineTypes
    .map((mt) => {
      const count = mt.defaultItemIds.length;
      return `
        <div class="card card-stack">
          <div>
            <div style="font-weight:700">${escapeHtml(mt.name)}</div>
            <div class="small muted">${count} default ${count === 1 ? 'item' : 'items'}</div>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-mt="${escapeHtml(mt.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-compact" data-del-mt="${escapeHtml(mt.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');

  return {
    title: 'Machine Types',
    subtitle: 'Editable list of machine templates',
    backTo: 'settings',
    html: `
      <button type="button" class="btn btn-primary btn-block" id="btn-add-mt">+ Add Machine Type</button>
      <div class="card-stack">${rowsHtml}</div>
    `,
    bind(root) {
      root.querySelector('#btn-add-mt').addEventListener('click', () => openTypeModal(null));
      root.querySelectorAll('[data-edit-mt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mt = state.machineTypes.find((m) => m.id === btn.dataset.editMt);
          if (mt) openTypeModal(mt);
        });
      });
      root.querySelectorAll('[data-del-mt]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const mt = state.machineTypes.find((m) => m.id === btn.dataset.delMt);
          if (!mt) return;
          const ok = await confirmAction({
            title: 'Delete machine type?',
            message: `Remove "${mt.name}" from Machine Types? Existing floor machines keep their details.`,
            confirmLabel: 'Delete Type',
          });
          if (!ok) return;
          state.machineTypes = state.machineTypes.filter((m) => m.id !== mt.id);
          await commit();
          showToast('Machine type deleted');
          rerender();
        });
      });
    },
  };
}

/**
 * Sub-screen: Manage Floors & Route Order
 */
export function renderManageFloorsScreen({ state, navigate, commit, rerender }) {
  const openAddFloorModal = () => {
    openModal({
      title: 'Add Floor',
      bodyHtml: `
        <form id="add-floor-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="new-floor-name">Floor or room name</label>
            <input id="new-floor-name" type="text" class="input" required placeholder="For example: 22 or 21 - Room 2150">
          </div>
          <label class="switch-row">
            <span>Active on checklists</span>
            <input id="new-floor-active" type="checkbox" class="switch-input" checked>
          </label>
          <div class="field">
            <label class="field-label" for="new-floor-cart">Needs cart?</label>
            <select id="new-floor-cart" class="select">
              <option value="unsure" selected>Not sure yet</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
          <button type="submit" class="btn btn-primary btn-block">Add Floor</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        modalRoot.querySelector('#add-floor-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#new-floor-name').value.trim();
          if (!name) return;
          const active = modalRoot.querySelector('#new-floor-active').checked;
          const needsCart = modalRoot.querySelector('#new-floor-cart').value;

          state.locations.push(
            createLocation({
              id: generateId('loc'),
              name,
              active,
              inactiveNote: active ? '' : 'Not open yet',
              needsCart,
              disabledItemIds: ['item-skim-milk', 'item-coconut-milk', ...SNACK_ITEM_IDS],
            })
          );
          await commit();
          close();
          showToast('Floor added');
          rerender();
        });
      },
    });
  };

  const rowsHtml = state.locations
    .map((loc, index) => {
      const inactiveBadge = !loc.active
        ? `<span class="pill pill-orange">${escapeHtml(loc.inactiveNote || 'Inactive')}</span>`
        : `<span class="pill pill-green">Active</span>`;
      const cartBadge =
        loc.needsCart === 'yes' ? `<span class="pill pill-info">Cart</span>` : '';
      const machineCount = loc.machines?.length || 0;

      return `
        <div class="card card-stack">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <div style="min-width:0">
              <div class="list-row-title">${escapeHtml(formatLocationTitle(loc))}</div>
              <div class="pill-row" style="margin-top:6px">
                ${inactiveBadge}
                ${cartBadge}
                <span class="pill pill-gray">${machineCount} ${machineCount === 1 ? 'machine' : 'machines'}</span>
              </div>
            </div>
            <label style="display:flex;flex-direction:column;align-items:center;gap:4px">
              <span class="small muted">Active</span>
              <input type="checkbox" class="switch-input" data-toggle-active="${escapeHtml(loc.id)}" ${loc.active ? 'checked' : ''} aria-label="Active ${escapeHtml(formatLocationTitle(loc))}">
            </label>
          </div>

          <div class="btn-row">
            <button type="button" class="btn-icon" data-move-floor="${index}" data-delta="-1" ${index === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(formatLocationTitle(loc))} up">↑</button>
            <button type="button" class="btn-icon" data-move-floor="${index}" data-delta="1" ${index === state.locations.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(formatLocationTitle(loc))} down">↓</button>
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-floor="${escapeHtml(loc.id)}">Edit Floor & Items</button>
          </div>
        </div>
      `;
    })
    .join('');

  return {
    title: 'Edit Floors & Order',
    subtitle: 'Route starts at top and goes down',
    backTo: 'settings',
    html: `
      <button type="button" class="btn btn-primary btn-block" id="btn-add-floor">+ Add Floor</button>
      <div class="small muted">Use ↑ and ↓ to match your exact walking order. Inactive floors stay hidden until switched on.</div>
      <div class="card-stack">${rowsHtml}</div>
    `,
    bind(root) {
      root.querySelector('#btn-add-floor').addEventListener('click', openAddFloorModal);

      root.querySelectorAll('[data-toggle-active]').forEach((input) => {
        input.addEventListener('change', async () => {
          const loc = state.locations.find((l) => l.id === input.dataset.toggleActive);
          if (!loc) return;
          loc.active = Boolean(input.checked);
          await commit();
          showToast(loc.active ? `${formatLocationTitle(loc)} turned on` : `${formatLocationTitle(loc)} hidden`);
          rerender();
        });
      });

      root.querySelectorAll('[data-move-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const idx = Number(btn.dataset.moveFloor);
          const delta = Number(btn.dataset.delta);
          if (moveArrayItem(state.locations, idx, delta)) {
            await commit();
            rerender();
            window.scrollTo(0, scrollY);
          }
        });
      });

      root.querySelectorAll('[data-edit-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`settings-floor:${btn.dataset.editFloor}`));
      });
    },
  };
}

/**
 * Sub-screen: Edit Single Floor Details & Enabled Items
 */
export function renderEditFloorScreen({
  state,
  floorId,
  navigate,
  commit,
  rerender,
}) {
  const floor = state.locations.find((loc) => loc.id === floorId);
  if (!floor) {
    return {
      title: 'Floor Not Found',
      backTo: 'settings-floors',
      html: `<div class="card">Floor not found.</div>`,
      bind() {},
    };
  }

  const categoryMap = buildCategoryMap(state.categories);

  const itemTogglesHtml = state.categories
    .map((cat) => {
      const catItems = state.items.filter((it) => it.categoryId === cat.id);
      if (!catItems.length) return '';

      const rows = catItems
        .map((item) => {
          const isEnabled = isItemEnabledOnLocation(floor, item, categoryMap);

          return `
            <label class="switch-row" style="padding:8px 0;border-bottom:1px solid var(--border)">
              <div>
                <div style="font-weight:700">${escapeHtml(item.name)}</div>
                <div class="small muted">${escapeHtml(item.unit || 'units')}</div>
              </div>
              <input
                type="checkbox"
                class="switch-input"
                data-floor-item-toggle="${escapeHtml(item.id)}"
                ${isEnabled ? 'checked' : ''}
              >
            </label>
          `;
        })
        .join('');

      return `
        <div class="card-stack">
          <div class="section-heading">${escapeHtml(cat.name)}</div>
          ${rows}
        </div>
      `;
    })
    .join('');

  return {
    title: `Edit: ${formatLocationTitle(floor)}`,
    subtitle: 'Floor details and items',
    backTo: 'settings-floors',
    html: `
      <form id="edit-floor-form" class="card card-stack">
        <div class="field">
          <label class="field-label" for="ef-name">Floor name</label>
          <input id="ef-name" type="text" class="input" required value="${escapeHtml(floor.name)}">
        </div>

        <label class="switch-row">
          <div>
            <div class="field-label">Active (show on checklists)</div>
            <div class="small muted">Turn off if this floor is not open yet.</div>
          </div>
          <input id="ef-active" type="checkbox" class="switch-input" ${floor.active ? 'checked' : ''}>
        </label>

        <div class="field">
          <label class="field-label" for="ef-inactive-note">Status note when inactive (optional)</label>
          <input id="ef-inactive-note" type="text" class="input" value="${escapeHtml(floor.inactiveNote || '')}" placeholder="For example: Not open yet">
        </div>

        <div class="field">
          <label class="field-label" for="ef-cart">Needs cart?</label>
          <select id="ef-cart" class="select">
            <option value="unsure" ${floor.needsCart === 'unsure' ? 'selected' : ''}>Not sure yet</option>
            <option value="yes" ${floor.needsCart === 'yes' ? 'selected' : ''}>Yes</option>
            <option value="no" ${floor.needsCart === 'no' ? 'selected' : ''}>No</option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="ef-espresso-schedule">Espresso &amp; powders schedule</label>
          <select id="ef-espresso-schedule" class="select">
            <option value="daily" ${(floor.espressoPowderSchedule || 'daily') === 'daily' ? 'selected' : ''}>Both runs (Daily)</option>
            <option value="last_run" ${floor.espressoPowderSchedule === 'last_run' ? 'selected' : ''}>Last run only (12:00 PM)</option>
            <option value="weekly" ${floor.espressoPowderSchedule === 'weekly' ? 'selected' : ''}>About weekly (Big containers)</option>
          </select>
          <div class="small muted">Choose Last run to hide during Morning walk, or Weekly so big-container checks stay green all week.</div>
        </div>

        <button type="submit" class="btn btn-primary btn-block">Save Floor Details</button>
      </form>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Items Used on This Floor</h3>
        <div class="small muted">Turn items on or off for this floor.</div>
        ${itemTogglesHtml}
      </section>

      <div class="card card-stack">
        <button type="button" class="btn btn-secondary btn-block" id="btn-open-checklist">Open Floor Checklist</button>
        <button type="button" class="btn btn-danger btn-block" id="btn-delete-floor">Delete This Floor</button>
      </div>
    `,
    bind(root) {
      root.querySelector('#edit-floor-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = root.querySelector('#ef-name').value.trim();
        if (!name) return;

        floor.name = name;
        floor.active = root.querySelector('#ef-active').checked;
        floor.inactiveNote = root.querySelector('#ef-inactive-note').value.trim();
        floor.needsCart = root.querySelector('#ef-cart').value;
        floor.hasFruitCheck = false;
        floor.cleanTimerMinutes = 0;
        const schedSel = root.querySelector('#ef-espresso-schedule')?.value;
        floor.espressoPowderSchedule =
          schedSel === 'last_run' || schedSel === 'weekly' ? schedSel : 'daily';

        await commit();
        showToast('Floor saved');
        rerender();
      });

      root.querySelectorAll('[data-floor-item-toggle]').forEach((input) => {
        input.addEventListener('change', async () => {
          const itemId = input.dataset.floorItemToggle;
          if (!Array.isArray(floor.enabledItemIds)) floor.enabledItemIds = [];

          if (input.checked) {
            floor.disabledItemIds = floor.disabledItemIds.filter((id) => id !== itemId);
            if (!floor.enabledItemIds.includes(itemId)) {
              floor.enabledItemIds.push(itemId);
            }
          } else {
            floor.enabledItemIds = floor.enabledItemIds.filter((id) => id !== itemId);
            if (!floor.disabledItemIds.includes(itemId)) {
              floor.disabledItemIds.push(itemId);
            }
          }
          await commit();
        });
      });

      root.querySelector('#btn-open-checklist').addEventListener('click', () => {
        navigate(`floor:${floor.id}`);
      });

      root.querySelector('#btn-delete-floor').addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Delete floor?',
          message: `Permanently delete ${formatLocationTitle(floor)} and all of its saved counts, machines, expiration dates, and notes?`,
          confirmLabel: 'Delete Floor',
        });
        if (!ok) return;
        state.locations = state.locations.filter((l) => l.id !== floor.id);
        delete state.cleaning[floor.id];
        await commit();
        showToast('Floor deleted');
        navigate('settings-floors');
      });
    },
  };
}

/**
 * Sub-screen: Manage Shared Items & Categories
 */
export function renderManageItemsScreen({ state, commit, rerender }) {
  const openCategoryModal = (existing = null) => {
    openModal({
      title: existing ? 'Edit Category' : 'Add Category',
      bodyHtml: `
        <form id="cat-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="cat-name">Category name</label>
            <input id="cat-name" type="text" class="input" required value="${escapeHtml(existing?.name || '')}" placeholder="For example: Tea or Syrups">
          </div>
          <label class="switch-row">
            <div>
              <div class="field-label">Only on floors with a matching machine?</div>
              <div class="small muted">Hides items automatically if no machine on a floor uses them.</div>
            </div>
            <input id="cat-machine" type="checkbox" class="switch-input" ${existing?.requiresMachine ? 'checked' : ''}>
          </label>
          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Category' : 'Add Category'}</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        modalRoot.querySelector('#cat-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#cat-name').value.trim();
          if (!name) return;
          const requiresMachine = modalRoot.querySelector('#cat-machine').checked;

          if (existing) {
            existing.name = name;
            existing.requiresMachine = requiresMachine;
            showToast('Category updated');
          } else {
            state.categories.push({
              id: generateId('cat'),
              name,
              requiresMachine,
              requiresEspresso: false,
            });
            showToast('Category added');
          }
          await commit();
          close();
          rerender();
        });
      },
    });
  };

  const openItemModal = (existing = null, defaultCatId = null) => {
    const catId = existing?.categoryId || defaultCatId || state.categories[0]?.id || '';
    const timing = existing?.bringTiming || 'finishing';
    const currentTrackStyle =
      existing?.trackMode === 'level'
        ? 'level'
        : existing?.allowHalfSteps
        ? 'count_half'
        : 'count';

    openModal({
      title: existing ? 'Edit Item' : 'Add Item',
      bodyHtml: `
        <form id="item-form" class="card-stack">
          <div class="field">
            <label class="field-label" for="it-name">Item name</label>
            <input id="it-name" type="text" class="input" required value="${escapeHtml(existing?.name || '')}" placeholder="For example: Chamomile Tea">
          </div>

          <div class="field">
            <label class="field-label" for="it-cat">Category</label>
            <select id="it-cat" class="select">
              ${state.categories
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${c.id === catId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="it-track-style">How to track</label>
            <select id="it-track-style" class="select">
              <option value="count" ${currentTrackStyle === 'count' ? 'selected' : ''}>Count (whole numbers: 0, 1, 2...)</option>
              <option value="count_half" ${currentTrackStyle === 'count_half' ? 'selected' : ''}>Count with half steps (0.5, 1, 1.5...)</option>
              <option value="level" ${currentTrackStyle === 'level' ? 'selected' : ''}>Level (Empty, 1/4, 1/2, 3/4, Full)</option>
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="it-unit">Unit (how you count it)</label>
            <input id="it-unit" type="text" class="input" required value="${escapeHtml(existing?.unit || 'boxes')}" placeholder="jugs, bags, boxes, sleeves, packs, tanks">
          </div>

          <div class="field">
            <label class="field-label" for="it-timing">Bring timing</label>
            <select id="it-timing" class="select">
              ${BRING_TIMINGS.map(
                (t) =>
                  `<option value="${escapeHtml(t.id)}" ${t.id === timing ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
              ).join('')}
            </select>
          </div>

          <label class="switch-row">
            <div>
              <div class="field-label">Track expiration dates?</div>
              <div class="small muted">Turn on for milk or fresh items with dates.</div>
            </div>
            <input id="it-exp" type="checkbox" class="switch-input" ${existing?.tracksExpiration ? 'checked' : ''}>
          </label>

          <label class="switch-row">
            <div>
              <div class="field-label">Only show when a machine uses it?</div>
              <div class="small muted">Off = shows on every floor by default.</div>
            </div>
            <input id="it-req-mach" type="checkbox" class="switch-input" ${existing?.requiresMachine ? 'checked' : ''}>
          </label>

          <div class="form-grid-2" id="it-count-defaults" ${currentTrackStyle === 'level' ? 'hidden' : ''}>
            <div class="field">
              <label class="field-label" for="it-target">Default target</label>
              <input id="it-target" type="text" inputmode="decimal" class="input" value="${existing?.defaultTarget ?? DEFAULT_TARGET_COUNT}">
            </div>
            <div class="field">
              <label class="field-label" for="it-low">Default low level</label>
              <input id="it-low" type="text" inputmode="decimal" class="input" value="${existing?.defaultLowAt ?? DEFAULT_LOW_LEVEL}">
            </div>
          </div>

          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Item' : 'Add Item'}</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        const trackSel = modalRoot.querySelector('#it-track-style');
        const countDefs = modalRoot.querySelector('#it-count-defaults');
        trackSel.addEventListener('change', () => {
          countDefs.hidden = trackSel.value === 'level';
        });

        modalRoot.querySelector('#item-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#it-name').value.trim();
          const categoryId = modalRoot.querySelector('#it-cat').value;
          const style = trackSel.value;
          const trackMode = style === 'level' ? 'level' : 'count';
          const allowHalfSteps = style === 'count_half';
          const unit = modalRoot.querySelector('#it-unit').value.trim() || 'units';
          const bringTiming = modalRoot.querySelector('#it-timing').value;
          const tracksExpiration = modalRoot.querySelector('#it-exp').checked;
          const requiresMachine = modalRoot.querySelector('#it-req-mach').checked;

          const defaultTarget =
            trackMode === 'level'
              ? DEFAULT_LEVEL_TARGET
              : Math.max(0, Number(modalRoot.querySelector('#it-target').value) || DEFAULT_TARGET_COUNT);
          const defaultLowAt =
            trackMode === 'level'
              ? DEFAULT_LEVEL_LOW
              : Math.max(0, Number(modalRoot.querySelector('#it-low').value) || DEFAULT_LOW_LEVEL);

          if (!name) return;

          if (existing) {
            existing.name = name;
            existing.categoryId = categoryId;
            existing.trackMode = trackMode;
            existing.allowHalfSteps = allowHalfSteps;
            existing.unit = unit;
            existing.bringTiming = bringTiming;
            existing.tracksExpiration = tracksExpiration;
            existing.requiresMachine = requiresMachine;
            existing.defaultTarget = defaultTarget;
            existing.defaultLowAt = defaultLowAt;
            existing.isExample = false;
            showToast('Item updated');
          } else {
            state.items.push({
              id: generateId('item'),
              name,
              categoryId,
              unit,
              trackMode,
              allowHalfSteps,
              tracksExpiration,
              requiresMachine,
              bringTiming,
              defaultTarget,
              defaultLowAt,
              isExample: false,
            });
            showToast('Item added (starts "not counted yet" on all floors)');
          }

          await commit();
          close();
          rerender();
        });
      },
    });
  };

  const categoriesHtml = state.categories
    .map((cat, idx) => {
      const count = state.items.filter((it) => it.categoryId === cat.id).length;
      return `
        <div class="card card-stack">
          <div>
            <div style="font-weight:700">${escapeHtml(cat.name)}</div>
            <div class="small muted">${count} ${count === 1 ? 'item' : 'items'}${cat.requiresMachine ? ' • Machine items' : ''}</div>
          </div>
          <div class="btn-row">
            <button type="button" class="btn-icon" data-move-cat="${idx}" data-delta="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(cat.name)} up">↑</button>
            <button type="button" class="btn-icon" data-move-cat="${idx}" data-delta="1" ${idx === state.categories.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(cat.name)} down">↓</button>
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-cat="${escapeHtml(cat.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-compact" data-del-cat="${escapeHtml(cat.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');

  const itemsByCatHtml = state.categories
    .map((cat) => {
      const catItems = state.items.filter((it) => it.categoryId === cat.id);
      const timingLabel = (t) => BRING_TIMINGS.find((x) => x.id === t)?.label || 'Finishing (12:00 PM)';

      const itemCards = catItems.length
        ? catItems
            .map((item) => {
              const modeLabel =
                item.trackMode === 'level'
                  ? 'Level'
                  : item.allowHalfSteps
                  ? 'Count (0.5 steps)'
                  : 'Count';
              const expBadge = item.tracksExpiration ? `<span class="pill pill-info">Tracks dates</span>` : '';
              const exBadge = item.isExample ? `<span class="pill pill-orange">Example</span>` : '';
              return `
                <div class="card card-stack">
                  <div>
                    <div class="item-name">${escapeHtml(item.name)}</div>
                    <div class="pill-row" style="margin-top:6px">
                      ${exBadge}
                      <span class="pill">${escapeHtml(modeLabel)}</span>
                      <span class="pill">${escapeHtml(item.unit)}</span>
                      <span class="pill">${escapeHtml(timingLabel(item.bringTiming))}</span>
                      ${expBadge}
                    </div>
                  </div>
                  <div class="btn-row">
                    <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-item="${escapeHtml(item.id)}">Edit / Rename</button>
                    <button type="button" class="btn btn-danger btn-compact" data-del-item="${escapeHtml(item.id)}">Delete</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="card small muted">No items in ${escapeHtml(cat.name)} yet.</div>`;

      return `
        <section class="card-stack">
          <div class="section-heading">
            <span>${escapeHtml(cat.name)} (${catItems.length})</span>
            <button type="button" class="btn btn-secondary btn-compact" data-add-item-cat="${escapeHtml(cat.id)}">+ Add to ${escapeHtml(cat.name)}</button>
          </div>
          ${itemCards}
        </section>
      `;
    })
    .join('');

  return {
    title: 'Items & Categories',
    subtitle: 'Shared across all floors',
    backTo: 'settings',
    html: `
      <div class="btn-row">
        <button type="button" class="btn btn-primary" style="flex:1" id="btn-add-item">+ Add Item</button>
        <button type="button" class="btn btn-secondary" style="flex:1" id="btn-add-cat">+ Add Category</button>
      </div>

      <section class="card-stack">
        <h3 class="section-heading">Categories</h3>
        ${categoriesHtml}
      </section>

      <section class="card-stack">
        <h3 class="section-heading">All Items</h3>
        ${itemsByCatHtml}
      </section>
    `,
    bind(root) {
      root.querySelector('#btn-add-item').addEventListener('click', () => openItemModal(null, null));
      root.querySelector('#btn-add-cat').addEventListener('click', () => openCategoryModal(null));

      root.querySelectorAll('[data-add-item-cat]').forEach((btn) => {
        btn.addEventListener('click', () => openItemModal(null, btn.dataset.addItemCat));
      });

      root.querySelectorAll('[data-edit-item]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = state.items.find((it) => it.id === btn.dataset.editItem);
          if (item) openItemModal(item);
        });
      });

      root.querySelectorAll('[data-del-item]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = state.items.find((it) => it.id === btn.dataset.delItem);
          if (!item) return;
          const ok = await confirmAction({
            title: 'Delete item?',
            message: `Remove "${item.name}" from the shared item list and all floors?`,
            confirmLabel: 'Delete Item',
          });
          if (!ok) return;

          state.items = state.items.filter((it) => it.id !== item.id);
          for (const loc of state.locations) {
            delete loc.inventory[item.id];
            loc.disabledItemIds = loc.disabledItemIds.filter((id) => id !== item.id);
            loc.expirations = loc.expirations.filter((e) => e.itemId !== item.id);
            for (const m of loc.machines || []) {
              m.usedItemIds = m.usedItemIds.filter((id) => id !== item.id);
            }
          }
          await commit();
          showToast('Item deleted');
          rerender();
        });
      });

      root.querySelectorAll('[data-move-cat]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const idx = Number(btn.dataset.moveCat);
          const delta = Number(btn.dataset.delta);
          if (moveArrayItem(state.categories, idx, delta)) {
            await commit();
            rerender();
            window.scrollTo(0, scrollY);
          }
        });
      });

      root.querySelectorAll('[data-edit-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cat = state.categories.find((c) => c.id === btn.dataset.editCat);
          if (cat) openCategoryModal(cat);
        });
      });

      root.querySelectorAll('[data-del-cat]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const cat = state.categories.find((c) => c.id === btn.dataset.delCat);
          if (!cat) return;

          const itemsInCat = state.items.filter((it) => it.categoryId === cat.id);
          if (itemsInCat.length > 0) {
            openModal({
              title: 'Category is not empty',
              bodyHtml: `
                <p style="margin:0">"${escapeHtml(cat.name)}" still has ${itemsInCat.length} ${itemsInCat.length === 1 ? 'item' : 'items'}. Move or delete those items first before deleting this category.</p>
                <button type="button" class="btn btn-primary btn-block" id="cat-not-empty-ok">OK</button>
              `,
              onMount: (m, close) =>
                m.querySelector('#cat-not-empty-ok').addEventListener('click', close),
            });
            return;
          }

          const ok = await confirmAction({
            title: 'Delete category?',
            message: `Remove empty category "${cat.name}"?`,
            confirmLabel: 'Delete Category',
          });
          if (!ok) return;

          state.categories = state.categories.filter((c) => c.id !== cat.id);
          await commit();
          showToast('Category deleted');
          rerender();
        });
      });
    },
  };
}
