import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  getBackupReminderStatus,
  getLocalDateString,
  isDailyCleanDone,
  isWeeklyCleanDone,
  shouldShowWeeklyClean,
} from './dates.js';
import {
  addLocationExpiration,
  buildCategoryMap,
  buildItemMap,
  computeAlerts,
  computeBringList,
  deleteLocationExpiration,
  fillAllLocationItemsToTarget,
  fillItemToTarget,
  formatLocationTitle,
  getItemStockStatus,
  getLocationItemEntry,
  isItemEnabledOnLocation,
  setLocationItemCount,
  setLocationItemThresholds,
  stepLocationItemCount,
  toggleDailyClean,
  toggleWeeklyClean,
} from './logic.js';
import { confirmAction, escapeHtml, ICONS, openModal, showToast } from './ui-helpers.js';

/**
 * Screen 1: Home
 */
export function renderHomeScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);
  const bring = computeBringList(state);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const dailyDoneCount = activeFloors.filter((loc) =>
    isDailyCleanDone(state.cleaning[loc.id], now)
  ).length;
  const backupReminder = getBackupReminderStatus(state.lastBackupAt, state.createdAt, now, 7);

  let alertHeadline = 'All clear';
  let alertCardClass = 'banner banner-ok';
  if (alerts.totalCount > 0) {
    alertHeadline = `${alerts.totalCount} ${alerts.totalCount === 1 ? 'alert' : 'alerts'} to check`;
    alertCardClass =
      alerts.expired.length > 0 || alerts.out.length > 0
        ? 'banner banner-danger'
        : 'banner banner-warn';
  }

  const backupBannerHtml = backupReminder.overdue
    ? `
      <div class="banner banner-warn" data-testid="backup-reminder">
        <div class="banner-title">Backup reminder</div>
        <div class="small">
          ${
            backupReminder.neverBackedUp
              ? `You started using Pantry Route ${backupReminder.daysAgo} days ago and haven't saved a backup yet.`
              : `Your last backup was ${backupReminder.daysAgo} days ago.`
          }
          Save a copy to Files so you never lose your route setup.
        </div>
        <button type="button" class="btn btn-primary btn-compact" data-nav="settings">
          Go to Backup in Settings
        </button>
      </div>
    `
    : '';

  return {
    title: 'Pantry Route',
    subtitle: '',
    html: `
      <div class="home-date">${escapeHtml(formatTodayHeading(now))}</div>

      ${backupBannerHtml}

      <button type="button" class="${alertCardClass} home-alert-hero" data-nav="alerts">
        <div>
          <div class="banner-title">${escapeHtml(alertHeadline)}</div>
          <div class="pill-row" style="margin-top:8px">
            <span class="pill ${alerts.expired.length ? 'pill-danger' : ''}">Expired: ${alerts.expired.length}</span>
            <span class="pill ${alerts.expiringSoon.length ? 'pill-warn' : ''}">Expiring: ${alerts.expiringSoon.length}</span>
            <span class="pill ${alerts.out.length ? 'pill-danger' : ''}">Out: ${alerts.out.length}</span>
            <span class="pill ${alerts.low.length ? 'pill-warn' : ''}">Low: ${alerts.low.length}</span>
          </div>
        </div>
        <div class="home-alert-number">${alerts.totalCount}</div>
      </button>

      <div class="home-grid">
        <button type="button" class="home-tile" data-nav="floors">
          <div class="home-tile-title">Floors</div>
          <div class="home-tile-sub">${activeFloors.length} active floors in route order</div>
        </button>

        <button type="button" class="home-tile" data-nav="bring">
          <div class="home-tile-title">Bring List</div>
          <div class="home-tile-sub">${
            bring.remainingLines > 0
              ? `${bring.remainingLines} to pick up`
              : 'Nothing needed right now'
          }</div>
        </button>

        <button type="button" class="home-tile" data-nav="cleaning">
          <div class="home-tile-title">Cleaning</div>
          <div class="home-tile-sub">${dailyDoneCount} of ${activeFloors.length} done today</div>
        </button>

        <button type="button" class="home-tile" data-nav="alerts">
          <div class="home-tile-title">Alerts</div>
          <div class="home-tile-sub">${alerts.totalCount} active ${alerts.totalCount === 1 ? 'alert' : 'alerts'}</div>
        </button>

        <button type="button" class="home-tile" data-nav="contacts">
          <div class="home-tile-title">Contacts</div>
          <div class="home-tile-sub">${
            state.contacts.length
              ? `${state.contacts.length} tech ${state.contacts.length === 1 ? 'number' : 'numbers'}`
              : 'Tech phone numbers'
          }</div>
        </button>

        <button type="button" class="home-tile" data-nav="settings">
          <div class="home-tile-title">Settings</div>
          <div class="home-tile-sub">Floors, items, backup</div>
        </button>
      </div>
    `,
    bind(root) {
      root.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(btn.dataset.nav));
      });
    },
  };
}

/**
 * Screen 2: Floors List
 */
export function renderFloorsScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const inactiveCount = state.locations.length - activeFloors.length;

  const rowsHtml = activeFloors.length
    ? activeFloors
        .map((loc) => {
          const count = alerts.countsByLocation[loc.id] || 0;
          const lastChecked = loc.lastCheckedAt
            ? formatLocalDateTime(loc.lastCheckedAt, now)
            : 'Not checked yet';

          const alertPill =
            count > 0
              ? `<span class="pill pill-danger">${count} ${count === 1 ? 'alert' : 'alerts'}</span>`
              : `<span class="pill pill-ok">0 alerts</span>`;

          const cartPill =
            loc.needsCart === 'yes'
              ? `<span class="pill pill-info">${ICONS.cart} Cart</span>`
              : '';

          const espressoLabel = loc.hasEspresso
            ? loc.espressoBrand
              ? `Espresso: ${loc.espressoBrand}`
              : 'Espresso'
            : 'No espresso';

          return `
            <button type="button" class="list-row-btn" data-open-floor="${escapeHtml(loc.id)}">
              <div class="list-row-main">
                <div class="list-row-title">${escapeHtml(formatLocationTitle(loc))}</div>
                <div class="small muted">Last checked: ${escapeHtml(lastChecked)}</div>
                <div class="pill-row">
                  ${alertPill}
                  ${cartPill}
                  <span class="pill">${escapeHtml(espressoLabel)}</span>
                </div>
              </div>
              <span aria-hidden="true" style="font-size:1.3rem;font-weight:700;color:var(--text-muted)">›</span>
            </button>
          `;
        })
        .join('')
    : `<div class="card">No active floors. Turn on a floor in Settings.</div>`;

  const inactiveNoteHtml =
    inactiveCount > 0
      ? `
        <div class="card card-stack">
          <div class="small muted">${inactiveCount} inactive ${inactiveCount === 1 ? 'floor is' : 'floors are'} hidden (for example, "Not open yet").</div>
          <button type="button" class="btn btn-secondary btn-compact" id="btn-manage-floors">Manage Floors in Settings</button>
        </div>
      `
      : '';

  return {
    title: 'Floors',
    subtitle: `${activeFloors.length} active in route order`,
    html: `
      <div class="card-stack">${rowsHtml}</div>
      ${inactiveNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });
      const manageBtn = root.querySelector('#btn-manage-floors');
      if (manageBtn) {
        manageBtn.addEventListener('click', () => navigate('settings-floors'));
      }
    },
  };
}

/**
 * Screen 3: Floor Checklist
 */
export function renderFloorDetailScreen({
  state,
  floorId,
  now,
  navigate,
  commit,
  rerender,
}) {
  const floor = state.locations.find((loc) => loc.id === floorId);
  if (!floor) {
    return {
      title: 'Floor Not Found',
      backTo: 'floors',
      html: `<div class="card">This floor could not be found.</div>`,
      bind() {},
    };
  }

  const categoryMap = buildCategoryMap(state.categories);
  const itemMap = buildItemMap(state.items);
  const expiringSoonDays = state.settings.expiringSoonDays;

  const cartText =
    floor.needsCart === 'yes'
      ? 'Needs cart: Yes'
      : floor.needsCart === 'no'
      ? 'Needs cart: No'
      : 'Needs cart: Not sure yet';

  const espressoText = floor.hasEspresso
    ? floor.espressoBrand
      ? `Espresso: Yes (${floor.espressoBrand})`
      : 'Espresso: Yes'
    : 'Espresso: No (beans hidden)';

  const machineText = floor.machineName ? `Machine: ${floor.machineName}` : '';

  // Expiration tracking section
  const expTrackingItems = state.items.filter(
    (item) => item.tracksExpiration && isItemEnabledOnLocation(floor, item, categoryMap)
  );

  const expListHtml = floor.expirations.length
    ? floor.expirations
        .map((exp) => {
          const item = itemMap.get(exp.itemId);
          const itemName = item ? item.name : 'Removed item';
          const status = classifyExpiration(exp.date, expiringSoonDays, now);
          let rowClass = 'exp-row';
          let pill = '<span class="pill pill-ok">OK</span>';

          if (status?.status === 'expired') {
            rowClass = 'exp-row is-expired';
            pill = `<span class="pill pill-danger">EXPIRED</span>`;
          } else if (status?.status === 'expiring_soon') {
            rowClass = 'exp-row is-soon';
            pill = `<span class="pill pill-warn">EXPIRING</span>`;
          }

          const qtyLabel = exp.qty ? ` • Qty: ${exp.qty}` : '';
          const statusText = status ? status.label : '';

          return `
            <div class="${rowClass}">
              <div style="min-width:0;flex:1">
                <div style="font-weight:700">${escapeHtml(itemName)} — ${escapeHtml(formatLocalDate(exp.date))}${escapeHtml(qtyLabel)}</div>
                <div class="small muted">${escapeHtml(statusText)}</div>
              </div>
              <div class="btn-row" style="align-items:center;flex-wrap:nowrap">
                ${pill}
                <button type="button" class="btn btn-danger btn-compact" data-del-exp="${escapeHtml(exp.id)}" aria-label="Delete expiration date">Delete</button>
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="small muted">No milk or expiration dates tracked on this floor yet.</div>`;

  const addExpFormHtml = expTrackingItems.length
    ? `
      <form id="add-exp-form" class="card-stack" style="margin-top:8px;padding-top:12px;border-top:1px solid var(--border)">
        <div class="field-label">Add expiration date</div>
        <div class="field">
          <label class="small muted" for="exp-item-select">Item</label>
          <select id="exp-item-select" class="select">
            ${expTrackingItems
              .map((it) => `<option value="${escapeHtml(it.id)}">${escapeHtml(it.name)}</option>`)
              .join('')}
          </select>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label class="small muted" for="exp-date-input">Date</label>
            <input id="exp-date-input" type="date" class="input" required value="${escapeHtml(getLocalDateString(now))}">
          </div>
          <div class="field">
            <label class="small muted" for="exp-qty-input">Qty (optional)</label>
            <input id="exp-qty-input" type="text" inputmode="numeric" pattern="[0-9]*" class="input" placeholder="Optional">
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Add Expiration Date</button>
      </form>
    `
    : `<div class="small muted">No expiration-tracked items are enabled on this floor.</div>`;

  // Category & item groups
  const categoriesHtml = state.categories
    .map((cat) => {
      const catItems = state.items.filter(
        (item) => item.categoryId === cat.id && isItemEnabledOnLocation(floor, item, categoryMap)
      );
      if (catItems.length === 0) return '';

      const itemsHtml = catItems
        .map((item) => {
          const entry = getLocationItemEntry(floor, item);
          const status = getItemStockStatus(entry);

          let cardClass = 'item-card';
          let statusBadge = `<span class="pill">Not counted</span>`;
          if (status === 'out') {
            cardClass += ' status-out';
            statusBadge = `<span class="pill pill-danger">OUT</span>`;
          } else if (status === 'low') {
            cardClass += ' status-low';
            statusBadge = `<span class="pill pill-warn">LOW</span>`;
          } else if (status === 'ok') {
            statusBadge =
              entry.count >= entry.target
                ? `<span class="pill pill-ok">Full</span>`
                : `<span class="pill pill-ok">OK</span>`;
          }

          const countVal = entry.count === null ? '' : String(entry.count);
          const exampleTag = item.isExample ? ` <span class="pill">Example</span>` : '';

          return `
            <div class="${cardClass}" data-item-card="${escapeHtml(item.id)}">
              <div class="item-top">
                <div>
                  <div class="item-name">${escapeHtml(item.name)}${exampleTag}</div>
                  <div class="item-meta">Unit: ${escapeHtml(item.unit || 'units')}</div>
                </div>
                <div class="pill-row">
                  <span data-status-pill="${escapeHtml(item.id)}">${statusBadge}</span>
                  <button type="button" class="btn btn-secondary btn-compact" data-edit-thresholds="${escapeHtml(item.id)}">
                    Target ${entry.target} • Low ≤ ${entry.lowAt}
                  </button>
                </div>
              </div>

              <div class="counter-row">
                <div class="counter-controls">
                  <button type="button" class="step-btn" data-step="-1" data-item-id="${escapeHtml(item.id)}" aria-label="Decrease ${escapeHtml(item.name)}">−</button>
                  <input
                    type="text"
                    inputmode="numeric"
                    pattern="[0-9]*"
                    class="count-input"
                    data-count-input="${escapeHtml(item.id)}"
                    value="${escapeHtml(countVal)}"
                    placeholder="—"
                    aria-label="Count for ${escapeHtml(item.name)}"
                  >
                  <button type="button" class="step-btn" data-step="1" data-item-id="${escapeHtml(item.id)}" aria-label="Increase ${escapeHtml(item.name)}">+</button>
                </div>
                <button type="button" class="fill-btn" data-fill-item="${escapeHtml(item.id)}">
                  Filled to ${entry.target}
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <section class="card-stack">
          <h3 class="section-heading">${escapeHtml(cat.name)}</h3>
          ${itemsHtml}
        </section>
      `;
    })
    .join('');

  const notesLastEdited = floor.notesUpdatedAt
    ? `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, now)}`
    : 'Not edited yet';

  return {
    title: formatLocationTitle(floor),
    subtitle: floor.lastCheckedAt
      ? `Last checked: ${formatLocalDateTime(floor.lastCheckedAt, now)}`
      : 'Not checked yet',
    backTo: 'floors',
    headerActionHtml: `<button type="button" class="btn btn-secondary btn-compact" id="btn-edit-this-floor">Floor Info</button>`,
    html: `
      <div class="card card-stack">
        <div class="pill-row">
          <span class="pill ${floor.needsCart === 'yes' ? 'pill-info' : ''}">${floor.needsCart === 'yes' ? ICONS.cart : ''}${escapeHtml(cartText)}</span>
          <span class="pill">${escapeHtml(espressoText)}</span>
          ${machineText ? `<span class="pill">${escapeHtml(machineText)}</span>` : ''}
        </div>
        <button type="button" class="btn btn-primary btn-block" id="btn-fill-all-floor">
          Fill Everything on This Floor to Target
        </button>
      </div>

      <section class="card card-stack" id="floor-expirations-section">
        <h3 class="section-heading" style="margin-top:0">Expiration Dates</h3>
        <div class="card-stack">${expListHtml}</div>
        ${addExpFormHtml}
      </section>

      ${categoriesHtml || '<div class="card">All items are currently turned off for this floor. Tap Floor Info to turn items on.</div>'}

      <section class="card card-stack">
        <label class="field-label" for="floor-notes-box">Floor Notes</label>
        <textarea id="floor-notes-box" class="textarea" placeholder="Add notes about keys, cabinet layout, machine quirks...">${escapeHtml(floor.notes)}</textarea>
        <div id="floor-notes-updated" class="small muted">${escapeHtml(notesLastEdited)}</div>
      </section>
    `,
    bind(root) {
      const editBtn = document.getElementById('btn-edit-this-floor');
      if (editBtn) {
        editBtn.addEventListener('click', () => navigate(`settings-floor:${floor.id}`));
      }

      // Fill all on floor to target
      root.querySelector('#btn-fill-all-floor').addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Fill everything to target?',
          message: `Set every enabled item on ${formatLocationTitle(floor)} to its target count?`,
          confirmLabel: 'Fill Everything',
          cancelLabel: 'Cancel',
          dangerous: false,
        });
        if (!ok) return;
        fillAllLocationItemsToTarget(state, floor.id, new Date());
        await commit();
        showToast('Floor filled to target');
        rerender();
      });

      // + / - buttons
      root.querySelectorAll('[data-step]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const itemId = btn.dataset.itemId;
          const delta = Number(btn.dataset.step);
          const scrollY = window.scrollY;
          stepLocationItemCount(state, floor.id, itemId, delta, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Tap count input to type exact number (update card in-place so adjacent buttons remain clickable)
      root.querySelectorAll('[data-count-input]').forEach((input) => {
        input.addEventListener('focus', () => {
          input.select();
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            input.blur();
          }
        });
        input.addEventListener('change', async () => {
          const itemId = input.dataset.countInput;
          const raw = input.value.trim();
          const cleaned = raw.replace(/[^0-9]/g, '');
          const nextCount = cleaned === '' ? null : Number(cleaned);
          input.value = nextCount === null ? '' : String(nextCount);

          setLocationItemCount(state, floor.id, itemId, nextCount, new Date());
          await commit();

          const card = root.querySelector(`[data-item-card="${CSS.escape(itemId)}"]`);
          const pillWrap = root.querySelector(`[data-status-pill="${CSS.escape(itemId)}"]`);
          const itemObj = itemMap.get(itemId);
          if (card && pillWrap && itemObj) {
            const updatedEntry = getLocationItemEntry(floor, itemObj);
            const updatedStatus = getItemStockStatus(updatedEntry);
            card.classList.remove('status-out', 'status-low');
            if (updatedStatus === 'out') {
              card.classList.add('status-out');
              pillWrap.innerHTML = '<span class="pill pill-danger">OUT</span>';
            } else if (updatedStatus === 'low') {
              card.classList.add('status-low');
              pillWrap.innerHTML = '<span class="pill pill-warn">LOW</span>';
            } else if (updatedStatus === 'ok') {
              pillWrap.innerHTML =
                updatedEntry.count >= updatedEntry.target
                  ? '<span class="pill pill-ok">Full</span>'
                  : '<span class="pill pill-ok">OK</span>';
            } else {
              pillWrap.innerHTML = '<span class="pill">Not counted</span>';
            }
          }
          const subtitleEl = document.querySelector('#app-header .header-subtitle');
          if (subtitleEl) {
            subtitleEl.textContent = `Last checked: ${formatLocalDateTime(floor.lastCheckedAt, new Date())}`;
          }
        });
      });

      // Quick "Filled to target" per item
      root.querySelectorAll('[data-fill-item]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const itemId = btn.dataset.fillItem;
          const scrollY = window.scrollY;
          fillItemToTarget(state, floor.id, itemId, new Date());
          await commit();
          showToast('Filled to target');
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Edit per-floor Target & Low level
      root.querySelectorAll('[data-edit-thresholds]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const itemId = btn.dataset.editThresholds;
          const item = itemMap.get(itemId);
          if (!item) return;
          const entry = getLocationItemEntry(floor, item);

          openModal({
            title: `${item.name} (${formatLocationTitle(floor)})`,
            bodyHtml: `
              <form id="threshold-form" class="card-stack">
                <div class="field">
                  <label class="field-label" for="th-target">Target count (when full)</label>
                  <input id="th-target" type="text" inputmode="numeric" pattern="[0-9]*" class="input" value="${entry.target}" required>
                </div>
                <div class="field">
                  <label class="field-label" for="th-low">Low level (low at or below)</label>
                  <input id="th-low" type="text" inputmode="numeric" pattern="[0-9]*" class="input" value="${entry.lowAt}" required>
                </div>
                <button type="submit" class="btn btn-primary btn-block">Save Target & Low Level</button>
                <button type="button" id="th-clear-count" class="btn btn-secondary btn-block">Reset Count to "Not counted yet"</button>
                <button type="button" id="th-hide-item" class="btn btn-danger btn-block">Turn Off on This Floor</button>
              </form>
            `,
            onMount: (modalRoot, close) => {
              modalRoot.querySelector('#threshold-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                const targetVal = Number(modalRoot.querySelector('#th-target').value.replace(/[^0-9]/g, '') || '0');
                const lowVal = Number(modalRoot.querySelector('#th-low').value.replace(/[^0-9]/g, '') || '0');
                setLocationItemThresholds(state, floor.id, itemId, targetVal, lowVal);
                await commit();
                close();
                rerender();
              });

              modalRoot.querySelector('#th-clear-count').addEventListener('click', async () => {
                setLocationItemCount(state, floor.id, itemId, null, new Date());
                await commit();
                close();
                showToast('Reset to not counted');
                rerender();
              });

              modalRoot.querySelector('#th-hide-item').addEventListener('click', async () => {
                if (!floor.disabledItemIds.includes(itemId)) {
                  floor.disabledItemIds.push(itemId);
                }
                await commit();
                close();
                showToast(`${item.name} hidden on this floor`);
                rerender();
              });
            },
          });
        });
      });

      // Add expiration date
      const expForm = root.querySelector('#add-exp-form');
      if (expForm) {
        expForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const itemId = root.querySelector('#exp-item-select').value;
          const dateVal = root.querySelector('#exp-date-input').value;
          const qtyRaw = root.querySelector('#exp-qty-input').value.trim();
          const qtyVal = qtyRaw ? Number(qtyRaw.replace(/[^0-9]/g, '')) : null;

          const added = addLocationExpiration(state, floor.id, itemId, dateVal, qtyVal, new Date());
          if (!added) {
            showToast('Please enter a valid expiration date');
            return;
          }
          await commit();
          showToast('Expiration date added');
          rerender();
        });
      }

      // Delete expiration date (confirm first)
      root.querySelectorAll('[data-del-exp]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const expId = btn.dataset.delExp;
          const exp = floor.expirations.find((x) => x.id === expId);
          const item = exp ? itemMap.get(exp.itemId) : null;
          const ok = await confirmAction({
            title: 'Delete expiration date?',
            message: `Remove ${item ? item.name : 'this'} expiration date (${exp ? formatLocalDate(exp.date) : ''})?`,
            confirmLabel: 'Delete Date',
          });
          if (!ok) return;
          deleteLocationExpiration(state, floor.id, expId);
          await commit();
          showToast('Expiration date deleted');
          rerender();
        });
      });

      // Notes auto-save without stealing keyboard focus
      const notesBox = root.querySelector('#floor-notes-box');
      const notesLabel = root.querySelector('#floor-notes-updated');
      let notesTimer = null;

      const saveNotesNow = async () => {
        floor.notes = notesBox.value;
        floor.notesUpdatedAt = new Date().toISOString();
        notesLabel.textContent = `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, new Date())}`;
        await commit();
      };

      notesBox.addEventListener('input', () => {
        if (notesTimer) clearTimeout(notesTimer);
        notesTimer = setTimeout(saveNotesNow, 350);
      });
      notesBox.addEventListener('blur', () => {
        if (notesTimer) {
          clearTimeout(notesTimer);
          notesTimer = null;
        }
        if (notesBox.value !== floor.notes || !floor.notesUpdatedAt) {
          saveNotesNow();
        }
      });
    },
  };
}

/**
 * Screen 4: Alerts
 */
export function renderAlertsScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);

  if (alerts.totalCount === 0) {
    return {
      title: 'Alerts',
      subtitle: 'Calculated fresh now',
      html: `
        <div class="banner banner-ok">
          <div class="banner-title">No alerts right now</div>
          <div class="small">All counted items and tracked expiration dates look good.</div>
        </div>
      `,
      bind() {},
    };
  }

  const renderGroup = (title, items, variantClass, renderLine) => {
    if (!items.length) return '';
    return `
      <section class="card-stack">
        <h3 class="section-heading">${escapeHtml(title)} (${items.length})</h3>
        ${items
          .map((alert) => {
            const line = renderLine(alert);
            return `
              <button type="button" class="list-row-btn ${variantClass}" data-jump-floor="${escapeHtml(alert.location.id)}">
                <div class="list-row-main">
                  <div class="list-row-title">${escapeHtml(formatLocationTitle(alert.location))} — ${escapeHtml(alert.item.name)}</div>
                  <div class="small">${escapeHtml(line)}</div>
                </div>
                <span aria-hidden="true" style="font-size:1.3rem;font-weight:700">›</span>
              </button>
            `;
          })
          .join('')}
      </section>
    `;
  };

  const expiredHtml = renderGroup('Expired', alerts.expired, 'banner-danger', (a) => {
    const qty = a.expiration.qty ? ` (Qty ${a.expiration.qty})` : '';
    return `${formatLocalDate(a.expiration.date)} • ${a.label}${qty}`;
  });

  const soonHtml = renderGroup(
    `Expiring Soon (within ${state.settings.expiringSoonDays} days)`,
    alerts.expiringSoon,
    'banner-warn',
    (a) => {
      const qty = a.expiration.qty ? ` (Qty ${a.expiration.qty})` : '';
      return `${formatLocalDate(a.expiration.date)} • ${a.label}${qty}`;
    }
  );

  const outHtml = renderGroup('Out (count is 0)', alerts.out, 'banner-danger', (a) => {
    return `Count: 0 / Target: ${a.entry.target} ${a.item.unit || ''}`.trim();
  });

  const lowHtml = renderGroup('Low', alerts.low, 'banner-warn', (a) => {
    return `Count: ${a.entry.count} / Target: ${a.entry.target} (Low ≤ ${a.entry.lowAt})`;
  });

  return {
    title: 'Alerts',
    subtitle: `${alerts.totalCount} active • Tap any alert to open floor`,
    html: `${expiredHtml}${soonHtml}${outHtml}${lowHtml}`,
    bind(root) {
      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
    },
  };
}

/**
 * Screen 5: Bring List
 */
export function renderBringScreen({ state, navigate, commit, rerender }) {
  const bring = computeBringList(state);

  if (bring.totalLines === 0) {
    return {
      title: 'Bring List',
      subtitle: 'Built from low and out items',
      html: `
        <div class="banner banner-ok">
          <div class="banner-title">Nothing to bring right now</div>
          <div class="small">When any floor item is counted as Out (0) or Low, it appears here automatically.</div>
        </div>
      `,
      bind() {},
    };
  }

  const groupsHtml = bring.groups
    .map((group) => {
      if (group.floors.length === 0) return '';

      const totalsHtml = group.totals
        .map((tot) => {
          const pickedClass = tot.allPickedUp ? ' is-picked' : '';
          const checkIcon = tot.allPickedUp ? '✓' : '';
          const unit = tot.item.unit ? ` ${tot.item.unit}` : '';
          return `
            <button type="button" class="bring-total-btn${pickedClass}" data-toggle-keys="${escapeHtml(tot.keys.join(','))}" data-all-picked="${tot.allPickedUp ? '1' : '0'}">
              <span>${escapeHtml(`${tot.totalAmount} ${tot.item.name}`)}<span class="small muted">${escapeHtml(unit)}</span></span>
              <span class="check-box" aria-hidden="true">${checkIcon}</span>
            </button>
          `;
        })
        .join('');

      const floorsHtml = group.floors
        .map((floorGroup) => {
          const cartBadge = floorGroup.needsCart
            ? `<span class="pill pill-info">${ICONS.cart} Cart</span>`
            : '';

          const rowsHtml = floorGroup.items
            .map((row) => {
              const pickedClass = row.pickedUp ? ' is-picked' : '';
              const statusTag =
                row.status === 'out'
                  ? `<span class="pill pill-danger">OUT</span>`
                  : `<span class="pill pill-warn">LOW</span>`;

              return `
                <button type="button" class="check-row${pickedClass}" data-toggle-key="${escapeHtml(row.key)}">
                  <span class="check-box" aria-hidden="true">${row.pickedUp ? '✓' : ''}</span>
                  <div class="check-body">
                    <div class="check-title">${escapeHtml(`Bring ${row.amount} ${row.item.name}`)} ${row.item.unit ? `<span class="small muted">(${escapeHtml(row.item.unit)})</span>` : ''}</div>
                    <div class="small muted">Now ${row.count} → Target ${row.target}</div>
                  </div>
                  ${statusTag}
                </button>
              `;
            })
            .join('');

          return `
            <div class="card card-stack">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-secondary btn-compact" data-jump-floor="${escapeHtml(floorGroup.location.id)}">
                  ${escapeHtml(formatLocationTitle(floorGroup.location))} ›
                </button>
                ${cartBadge}
              </div>
              <div class="card-stack">${rowsHtml}</div>
            </div>
          `;
        })
        .join('');

      return `
        <section class="card-stack">
          <h3 class="section-heading">${escapeHtml(group.label)}</h3>
          <div class="bring-totals-box">
            <div class="small" style="font-weight:700">TOTALS TO GATHER (${escapeHtml(group.label.toUpperCase())})</div>
            ${totalsHtml}
          </div>
          ${floorsHtml}
        </section>
      `;
    })
    .join('');

  return {
    title: 'Bring List',
    subtitle: `${bring.remainingLines} remaining • ${bring.pickedUpLines} picked up`,
    html: `
      <div class="btn-row">
        <button type="button" class="btn btn-secondary btn-block" id="btn-clear-picked" ${bring.pickedUpLines === 0 ? 'disabled' : ''}>
          Clear Checked Items (${bring.pickedUpLines})
        </button>
      </div>
      ${groupsHtml}
    `,
    bind(root) {
      root.querySelector('#btn-clear-picked').addEventListener('click', async () => {
        state.bringPickedUp = {};
        await commit();
        showToast('Cleared picked-up checkmarks');
        rerender();
      });

      root.querySelectorAll('[data-toggle-key]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const key = btn.dataset.toggleKey;
          if (state.bringPickedUp[key]) {
            delete state.bringPickedUp[key];
          } else {
            state.bringPickedUp[key] = true;
          }
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-toggle-keys]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const keys = btn.dataset.toggleKeys.split(',').filter(Boolean);
          const allPicked = btn.dataset.allPicked === '1';
          for (const key of keys) {
            if (allPicked) {
              delete state.bringPickedUp[key];
            } else {
              state.bringPickedUp[key] = true;
            }
          }
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
    },
  };
}

/**
 * Screen 6: Cleaning
 */
export function renderCleaningScreen({ state, now, commit, rerender }) {
  const activeFloors = state.locations.filter((loc) => loc.active);
  const dailyDoneCount = activeFloors.filter((loc) =>
    isDailyCleanDone(state.cleaning[loc.id], now)
  ).length;
  const showWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);
  const weeklyDoneCount = activeFloors.filter((loc) =>
    isWeeklyCleanDone(state.cleaning[loc.id], now)
  ).length;

  const dailyRowsHtml = activeFloors.length
    ? activeFloors
        .map((loc) => {
          const entry = state.cleaning[loc.id];
          const done = isDailyCleanDone(entry, now);
          const lastDoneText = entry?.lastDailyAt
            ? formatLocalDateTime(entry.lastDailyAt, now)
            : 'Never';

          return `
            <button type="button" class="check-row${done ? ' is-checked' : ''}" data-daily-floor="${escapeHtml(loc.id)}">
              <span class="check-box" aria-hidden="true">${done ? '✓' : ''}</span>
              <div class="check-body">
                <div class="check-title">${escapeHtml(formatLocationTitle(loc))}</div>
                <div class="small muted">Last done: ${escapeHtml(lastDoneText)}</div>
              </div>
              <span class="pill ${done ? 'pill-ok' : ''}">${done ? 'Done' : 'To do'}</span>
            </button>
          `;
        })
        .join('')
    : '<div class="card">No active floors.</div>';

  const weeklySectionHtml = showWeekly
    ? `
      <section class="card-stack">
        <h3 class="section-heading">Weekly Deep Clean (${weeklyDoneCount}/${activeFloors.length})</h3>
        <div class="small muted">Resets each Monday at local midnight.</div>
        ${activeFloors
          .map((loc) => {
            const entry = state.cleaning[loc.id];
            const done = isWeeklyCleanDone(entry, now);
            const lastDoneText = entry?.lastWeeklyAt
              ? formatLocalDateTime(entry.lastWeeklyAt, now)
              : 'Never';

            return `
              <button type="button" class="check-row${done ? ' is-checked' : ''}" data-weekly-floor="${escapeHtml(loc.id)}">
                <span class="check-box" aria-hidden="true">${done ? '✓' : ''}</span>
                <div class="check-body">
                  <div class="check-title">${escapeHtml(formatLocationTitle(loc))}</div>
                  <div class="small muted">Last deep clean: ${escapeHtml(lastDoneText)}</div>
                </div>
                <span class="pill ${done ? 'pill-ok' : ''}">${done ? 'Done' : 'To do'}</span>
              </button>
            `;
          })
          .join('')}
      </section>
    `
    : `
      <div class="card small muted">
        Weekly deep clean appears automatically on Fridays (or turn on "Show weekly deep clean every day" in Settings).
      </div>
    `;

  return {
    title: 'Cleaning',
    subtitle: `${dailyDoneCount} of ${activeFloors.length} daily cleans done today`,
    html: `
      <section class="card-stack">
        <h3 class="section-heading">Daily Clean (${dailyDoneCount}/${activeFloors.length})</h3>
        <div class="small muted">Resets automatically at midnight (local time).</div>
        ${dailyRowsHtml}
      </section>

      ${weeklySectionHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-daily-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleDailyClean(state, btn.dataset.dailyFloor, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-weekly-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleWeeklyClean(state, btn.dataset.weeklyFloor, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
    },
  };
}
