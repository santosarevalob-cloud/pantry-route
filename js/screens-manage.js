import { APP_VERSION, DATA_VERSION } from './version.js';
import { formatLocalDateTime } from './dates.js';
import {
  buildCategoryMap,
  formatLocationTitle,
  generateId,
} from './logic.js';
import {
  BRING_TIMINGS,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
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
    backTo: 'home',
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

  return {
    title: 'Settings',
    subtitle: `Version ${APP_VERSION}`,
    backTo: 'home',
    html: `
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

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Alerts & Cleaning Rules</h3>

        <div class="field">
          <div class="field-label">Expiring soon warning (days)</div>
          <div class="small muted">Items expiring within this many days show in "Expiring soon".</div>
          <div class="counter-controls" style="margin-top:4px">
            <button type="button" class="step-btn" id="btn-exp-days-minus" aria-label="Decrease expiring soon days">−</button>
            <input type="text" inputmode="numeric" pattern="[0-9]*" id="input-exp-days" class="count-input" value="${state.settings.expiringSoonDays}" aria-label="Expiring soon days">
            <button type="button" class="step-btn" id="btn-exp-days-plus" aria-label="Increase expiring soon days">+</button>
          </div>
        </div>

        <label class="switch-row" style="padding-top:8px;border-top:1px solid var(--border)">
          <div>
            <div class="field-label">Show weekly deep clean every day</div>
            <div class="small muted">Normally it only shows on Fridays.</div>
          </div>
          <input type="checkbox" class="switch-input" id="toggle-always-weekly" ${state.settings.alwaysShowWeeklyClean ? 'checked' : ''}>
        </label>
      </section>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Backup & Restore</h3>
        <div class="small muted">Last backup: <strong>${escapeHtml(lastBackupText)}</strong></div>
        <div class="small muted">Saves one file containing all floors, counts, expiration dates, cleaning logs, items, and contacts.</div>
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

      const setExpDays = async (nextVal) => {
        const clean = Math.max(0, Math.floor(Number(nextVal) || 0));
        state.settings.expiringSoonDays = clean;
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

      root.querySelector('#toggle-always-weekly').addEventListener('change', async (e) => {
        state.settings.alwaysShowWeeklyClean = Boolean(e.target.checked);
        await commit();
        showToast(
          state.settings.alwaysShowWeeklyClean
            ? 'Weekly deep clean shown every day'
            : 'Weekly deep clean shown on Fridays only'
        );
      });

      // Backup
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

      // Restore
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
          const text = await file.text();
          parsed = JSON.parse(text);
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
        if (typeof checkForUpdates === 'function') {
          await checkForUpdates();
        }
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
          <label class="switch-row">
            <span>Has espresso machine?</span>
            <input id="new-floor-espresso" type="checkbox" class="switch-input" checked>
          </label>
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
          const hasEspresso = modalRoot.querySelector('#new-floor-espresso').checked;

          state.locations.push(
            createLocation({
              id: generateId('loc'),
              name,
              active,
              inactiveNote: active ? '' : 'Not open yet',
              needsCart,
              hasEspresso,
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
        ? `<span class="pill pill-warn">${escapeHtml(loc.inactiveNote || 'Inactive')}</span>`
        : `<span class="pill pill-ok">Active</span>`;
      const cartBadge =
        loc.needsCart === 'yes' ? `<span class="pill pill-info">Cart</span>` : '';
      const espressoBadge = !loc.hasEspresso
        ? `<span class="pill">No espresso</span>`
        : '';

      return `
        <div class="card card-stack">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <div style="min-width:0">
              <div class="list-row-title">${escapeHtml(formatLocationTitle(loc))}</div>
              <div class="pill-row" style="margin-top:6px">
                ${inactiveBadge}
                ${cartBadge}
                ${espressoBadge}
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
      <div class="small muted">Use ↑ and ↓ to match your exact walking order. Inactive floors stay hidden from checklists until switched on.</div>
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
          const lockedByNoEspresso = Boolean(cat.requiresEspresso && !floor.hasEspresso);
          const isTurnedOn = !floor.disabledItemIds.includes(item.id);
          return `
            <label class="switch-row" style="padding:8px 0;border-bottom:1px solid var(--border)">
              <div>
                <div style="font-weight:700">${escapeHtml(item.name)}</div>
                ${
                  lockedByNoEspresso
                    ? `<div class="small muted">Automatically hidden because "Has espresso" is No</div>`
                    : `<div class="small muted">${escapeHtml(item.unit || 'units')}</div>`
                }
              </div>
              <input
                type="checkbox"
                class="switch-input"
                data-floor-item-toggle="${escapeHtml(item.id)}"
                ${isTurnedOn && !lockedByNoEspresso ? 'checked' : ''}
                ${lockedByNoEspresso ? 'disabled' : ''}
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

        <label class="switch-row">
          <div>
            <div class="field-label">Has espresso?</div>
            <div class="small muted">If No, espresso bean items hide automatically on this floor.</div>
          </div>
          <input id="ef-espresso" type="checkbox" class="switch-input" ${floor.hasEspresso ? 'checked' : ''}>
        </label>

        <div class="field">
          <label class="field-label" for="ef-brand">Espresso brand (optional)</label>
          <input id="ef-brand" type="text" class="input" value="${escapeHtml(floor.espressoBrand || '')}" placeholder="Leave blank if unknown">
        </div>

        <div class="field">
          <label class="field-label" for="ef-machine">Machine name (optional)</label>
          <input id="ef-machine" type="text" class="input" value="${escapeHtml(floor.machineName || '')}" placeholder="Leave blank if unknown">
        </div>

        <button type="submit" class="btn btn-primary btn-block">Save Floor Details</button>
      </form>

      <section class="card card-stack">
        <h3 class="section-heading" style="margin-top:0">Items Used on This Floor</h3>
        <div class="small muted">Turn off any item that this floor does not carry.</div>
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
        floor.hasEspresso = root.querySelector('#ef-espresso').checked;
        floor.espressoBrand = root.querySelector('#ef-brand').value.trim();
        floor.machineName = root.querySelector('#ef-machine').value.trim();

        await commit();
        showToast('Floor saved');
        rerender();
      });

      // Live toggle espresso flag too so item list locks/unlocks immediately
      root.querySelector('#ef-espresso').addEventListener('change', async (e) => {
        floor.hasEspresso = Boolean(e.target.checked);
        await commit();
        rerender();
      });

      root.querySelectorAll('[data-floor-item-toggle]').forEach((input) => {
        input.addEventListener('change', async () => {
          const itemId = input.dataset.floorItemToggle;
          const cat = categoryMap.get(state.items.find((i) => i.id === itemId)?.categoryId);
          if (cat?.requiresEspresso && !floor.hasEspresso) return;

          if (input.checked) {
            floor.disabledItemIds = floor.disabledItemIds.filter((id) => id !== itemId);
          } else if (!floor.disabledItemIds.includes(itemId)) {
            floor.disabledItemIds.push(itemId);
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
          message: `Permanently delete ${formatLocationTitle(floor)} and all of its saved counts, expiration dates, and notes?`,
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
              <div class="field-label">Only on espresso floors?</div>
              <div class="small muted">Automatically hides this category on floors marked "Has espresso: No".</div>
            </div>
            <input id="cat-espresso" type="checkbox" class="switch-input" ${existing?.requiresEspresso ? 'checked' : ''}>
          </label>
          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Category' : 'Add Category'}</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        modalRoot.querySelector('#cat-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#cat-name').value.trim();
          if (!name) return;
          const requiresEspresso = modalRoot.querySelector('#cat-espresso').checked;

          if (existing) {
            existing.name = name;
            existing.requiresEspresso = requiresEspresso;
            showToast('Category updated');
          } else {
            state.categories.push({
              id: generateId('cat'),
              name,
              requiresEspresso,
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
    const timing = existing?.bringTiming || 'midday';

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
            <label class="field-label" for="it-unit">Unit (how you count it)</label>
            <input id="it-unit" type="text" class="input" required value="${escapeHtml(existing?.unit || 'boxes')}" placeholder="jugs, bags, boxes, sleeves, tanks">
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

          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="it-target">Default target</label>
              <input id="it-target" type="text" inputmode="numeric" pattern="[0-9]*" class="input" value="${existing?.defaultTarget ?? DEFAULT_TARGET_COUNT}">
            </div>
            <div class="field">
              <label class="field-label" for="it-low">Default low level</label>
              <input id="it-low" type="text" inputmode="numeric" pattern="[0-9]*" class="input" value="${existing?.defaultLowAt ?? DEFAULT_LOW_LEVEL}">
            </div>
          </div>

          <button type="submit" class="btn btn-primary btn-block">${existing ? 'Save Item' : 'Add Item'}</button>
        </form>
      `,
      onMount: (modalRoot, close) => {
        modalRoot.querySelector('#item-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalRoot.querySelector('#it-name').value.trim();
          const categoryId = modalRoot.querySelector('#it-cat').value;
          const unit = modalRoot.querySelector('#it-unit').value.trim() || 'units';
          const bringTiming = modalRoot.querySelector('#it-timing').value;
          const tracksExpiration = modalRoot.querySelector('#it-exp').checked;
          const defaultTarget = Math.max(
            0,
            Math.floor(Number(modalRoot.querySelector('#it-target').value.replace(/[^0-9]/g, '') || DEFAULT_TARGET_COUNT))
          );
          const defaultLowAt = Math.max(
            0,
            Math.floor(Number(modalRoot.querySelector('#it-low').value.replace(/[^0-9]/g, '') || DEFAULT_LOW_LEVEL))
          );

          if (!name) return;

          if (existing) {
            existing.name = name;
            existing.categoryId = categoryId;
            existing.unit = unit;
            existing.bringTiming = bringTiming;
            existing.tracksExpiration = tracksExpiration;
            existing.defaultTarget = defaultTarget;
            existing.defaultLowAt = defaultLowAt;
            existing.isExample = false; // Cleared once replaced with real item info
            showToast('Item updated');
          } else {
            state.items.push({
              id: generateId('item'),
              name,
              categoryId,
              unit,
              tracksExpiration,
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
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <div>
              <div style="font-weight:700">${escapeHtml(cat.name)}</div>
              <div class="small muted">${count} ${count === 1 ? 'item' : 'items'}${cat.requiresEspresso ? ' • Espresso floors only' : ''}</div>
            </div>
          </div>
          <div class="btn-row">
            <button type="button" class="btn-icon" data-move-cat="${idx}" data-delta="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(cat.name)} up">↑</button>
            <button type="button" class="btn-icon" data-move-cat="${idx}" data-delta="1" ${idx === state.categories.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(cat.name)} down">↓</button>
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" data-edit-cat="${escapeHtml(cat.id)}">Rename</button>
            <button type="button" class="btn btn-danger btn-compact" data-del-cat="${escapeHtml(cat.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');

  const itemsByCatHtml = state.categories
    .map((cat) => {
      const catItems = state.items.filter((it) => it.categoryId === cat.id);
      const timingLabel = (t) => BRING_TIMINGS.find((x) => x.id === t)?.label || 'Midday';

      const itemCards = catItems.length
        ? catItems
            .map((item) => {
              const exBadge = item.isExample ? `<span class="pill pill-warn">Example</span>` : '';
              const expBadge = item.tracksExpiration ? `<span class="pill pill-info">Tracks dates</span>` : '';
              return `
                <div class="card card-stack">
                  <div>
                    <div class="item-name">${escapeHtml(item.name)}</div>
                    <div class="pill-row" style="margin-top:6px">
                      ${exBadge}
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
      <div class="banner banner-info">
        <div class="banner-title">Starter items are marked "Example"</div>
        <div class="small">Tap <strong>Edit / Rename</strong> on any starter item to swap in your real brands, or add new teas and supplies anytime.</div>
      </div>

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
