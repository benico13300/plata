'use strict';

/* ==========================================================================
   Plata — gestion de comptes personnels
   Un seul fichier : données, calculs, affichage, administration.
   ========================================================================== */

/* ---------- Constantes ---------- */
const LEGACY_KEY = 'plata.local.v1';   // anciennes données (avant Firebase), lues une seule fois pour l'import
// Délai du rappel de sauvegarde (en jours) : 0 = rappel désactivé. Réglage synchronisé dans le cloud.
const BACKUP_DELAY_CHOICES = [0, 3, 7, 14, 30];
function validBackupDays(value) { return BACKUP_DELAY_CHOICES.includes(value) ? value : 7; }
const PREFS_KEY = 'plata.prefs.v1';    // préférences d'affichage propres à chaque appareil
const IS_WINDOWS = /Windows/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.userAgent);
const ACCOUNT_SEEDS = [
  { id: 'checking', name: 'Compte courant', kind: 'Compte courant', icon: '▤', balance: 0 },
  { id: 'savings', name: 'Livret épargne', kind: 'Épargne', icon: '◈', balance: 0 }
];
const ACCOUNT_ICONS = { 'Compte courant': '▤', 'Épargne': '◈', 'Autre compte': '◫' };
const DEFAULT_CATEGORIES = ['Salaire', 'Revenus locatifs', 'Remboursement', 'Autres revenus', 'Logement', 'Alimentation', 'Transport', 'Assurance', 'Impôts', 'Abonnements', 'Santé', 'Loisirs', 'Autres dépenses'];
const TYPE_INFO = {
  income: { label: 'Entrée d’argent', icon: '↙', category: 'Salaire' },
  card: { label: 'Carte bancaire', icon: '▣', category: 'Alimentation' },
  'direct-debit': { label: 'Prélèvement', icon: '↗', category: 'Logement' },
  withdrawal: { label: 'Retrait', icon: '↗', category: 'Autres dépenses' },
  check: { label: 'Chèque', icon: '▭', category: 'Autres dépenses' },
  transfer: { label: 'Virement', icon: '⇄', category: 'Virement' },
  savings: { label: 'Épargne', icon: '◈', category: 'Épargne' }
};
// Symboles des types d'opération : tracés schématiques (24×24, trait uniquement, couleur héritée du texte).
const TYPE_SVG = {
  income: '<path d="M12 3.5v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="M3 10h18"/><path d="M6.5 14.8h4"/>',
  'direct-debit': '<rect x="4" y="5" width="16" height="15" rx="2.6"/><path d="M4 10h16"/><path d="M8.2 3v4M15.8 3v4"/><path d="M9.5 16.6l5-4.2"/><path d="M11.2 12.4h3.3v3.3"/>',
  withdrawal: '<rect x="3" y="7" width="18" height="10.5" rx="2.2"/><circle cx="12" cy="12.2" r="2.6"/><path d="M6.4 12.2h.01M17.6 12.2h.01"/>',
  check: '<rect x="3" y="6" width="18" height="12" rx="2.2"/><path d="M6.5 10h6M6.5 13.5h3.6"/><path d="M13.6 14.6c1-1.6 1.8-1.6 2.4-.3.5 1.1 1.3 1.1 1.9 0"/>',
  transfer: '<path d="M4 8h14.5"/><path d="M15 4.5 18.5 8 15 11.5"/><path d="M20 16H5.5"/><path d="M9 12.5 5.5 16 9 19.5"/>',
  savings: '<path d="M5 12.6c0-3.4 3-6.1 7-6.1 1.3 0 2.5.3 3.5.8l3-1.3v3.4c1 .9 1.5 2 1.5 3.2 0 1.3-.6 2.4-1.5 3.3V19h-3v-1.5c-.7.2-1.5.4-2.4.4h-.7c-.9 0-1.7-.1-2.4-.4V19H7.5v-2.9C6 15.2 5 14 5 12.6z"/><path d="M9.4 9.2h3"/><circle cx="15.4" cy="11.4" r=".6"/>'
};
function typeIconHTML(type, size) {
  return `<svg class="type-svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TYPE_SVG[type] || TYPE_SVG.card}</svg>`;
}
const COLOR_CLASSES = { red: 'row-red', yellow: 'row-yellow', blue: 'row-blue' }; // couleur de ligne choisie à la saisie
const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const dateFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const weekdayFormatter = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

/* ---------- Petits outils ---------- */
const $ = id => document.getElementById(id);
const sameName = (a, b) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');
function money(value) { return euro.format(value || 0); }
function toMonthKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; }
function operationDate(operation) { return new Date(`${operation.date}T12:00:00`); }
function escapeHTML(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
function makeId() { return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function dateEndOfMonth(date) { return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999); }
function addMonths(dateString, count) {
  const [year, month, day] = dateString.split('-').map(Number);
  const firstOfTarget = new Date(year, month - 1 + count, 1);
  const lastDay = new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth() + 1, 0).getDate();
  return `${firstOfTarget.getFullYear()}-${String(firstOfTarget.getMonth() + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/* ---------- Données ---------- */
const cloud = window.PlataCloud;
function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (error) { return {}; } }
function emptyState() {
  return { accounts: [], operations: [], categories: [...DEFAULT_CATEGORIES], places: [], placesFormatted: false, adminDefaultAccountId: loadPrefs().adminDefaultAccountId || '', lastBackupAt: loadPrefs().lastBackupAt || '', backupReminderDays: validBackupDays(loadPrefs().backupReminderDays), dismissedRecurring: [] };
}
let state = emptyState();
let displayedMonth = new Date();
displayedMonth.setDate(1);
const typeFilter = new Set(); // types d'opération affichés (vide = tous) — vue temporaire
let viewAccountId = ''; // compte cliqué dans « Vos comptes » (vue temporaire, non enregistrée)
let viewOverride = false; // true : on a quitté le compte par défaut de l'administration (tous les comptes, ou un compte cliqué)
let editingOperationId = null; // opération en cours de modification (null = nouvelle opération)

// Remet des données (ancien stockage local, sauvegarde importée) au bon format.
function normalizeState(stored) {
  const data = {
    accounts: stored.accounts.map(account => ({ ...account })),
    operations: stored.operations.map(operation => ({ ...operation })),
    categories: Array.isArray(stored.categories) ? stored.categories.filter(c => typeof c === 'string' && c.trim()) : [...DEFAULT_CATEGORIES],
    places: Array.isArray(stored.places) ? stored.places.filter(p => typeof p === 'string' && p.trim()) : [],
    adminDefaultAccountId: typeof stored.adminDefaultAccountId === 'string' ? stored.adminDefaultAccountId : '',
    lastBackupAt: typeof stored.lastBackupAt === 'string' ? stored.lastBackupAt : '',
    backupReminderDays: validBackupDays(stored.backupReminderDays),
    dismissedRecurring: Array.isArray(stored.dismissedRecurring) ? stored.dismissedRecurring.filter(key => typeof key === 'string') : []
  };
  // Les anciens « types personnalisés » n'existent plus : l'opération redevient
  // une carte bancaire (dépense) ou une entrée d'argent (crédit), sa catégorie est conservée.
  data.operations.forEach(operation => {
    if (typeof operation.type === 'string' && operation.type.startsWith('custom-')) {
      const credit = operation.customKind === 'credit' || operation.type.startsWith('custom-credit');
      operation.type = credit ? 'income' : 'card';
      delete operation.customKind;
    }
    if (operation.category && !data.categories.some(c => sameName(c, operation.category)) && !isInternal(operation)) {
      data.categories.push(operation.category);
    }
  });
  return data;
}
function readLegacyLocal() {
  try {
    const stored = JSON.parse(localStorage.getItem(LEGACY_KEY));
    if (stored && Array.isArray(stored.accounts) && Array.isArray(stored.operations) && (stored.operations.length || stored.accounts.some(account => Number(account.balance)))) return normalizeState(stored);
  } catch (error) { console.warn('Impossible de lire les anciennes données locales.', error); }
  return null;
}

/* ---------- Synchronisation cloud (Firestore) ----------
   Chaque compte et chaque opération est un document ; les catégories et lieux sont dans un document « réglages ».
   state reste la référence pour l'affichage ; saveState() envoie uniquement ce qui a changé. */
const sync = { user: null, stop: null, loaded: {}, meta: {}, initDone: false, ready: false, error: '', synced: null };
function freshSynced() { return { accounts: new Map(), operations: new Map(), settings: '' }; }
sync.synced = freshSynced();

function stable(value) { // JSON à clés triées, pour comparer deux documents
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value === undefined ? null : value);
}
function clean(object) { return JSON.parse(JSON.stringify(object)); } // retire les undefined (refusés par Firestore)
function accountDoc(account, index) { const { id, ...rest } = account; return clean({ ...rest, order: index }); }
function operationDoc(operation) { const { id, ...rest } = operation; return clean(rest); }
function settingsDoc() { return { categories: [...state.categories], places: [...state.places], placesFormatted: state.placesFormatted === true, defaultAccountId: state.adminDefaultAccountId || '', lastBackupAt: state.lastBackupAt || '', backupReminderDays: validBackupDays(state.backupReminderDays), dismissedRecurring: [...new Set(state.dismissedRecurring || [])].sort(), schemaVersion: 1 }; }
// « Compte affiché au lancement » est synchronisé dans le cloud (valable sur le PC et le téléphone).
let defaultAccountMissingInCloud = false;
// Date de la dernière sauvegarde (JSON) : synchronisée aussi, pour ne pas rappeler la même sauvegarde sur chaque appareil.
let lastBackupNeedsPush = false;

function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ adminDefaultAccountId: state.adminDefaultAccountId || '', lastBackupAt: state.lastBackupAt || '', backupReminderDays: validBackupDays(state.backupReminderDays) })); } catch (error) { /* stockage plein ou refusé */ } }
function saveState() {
  savePrefs();
  if (!sync.user || !sync.ready) return;
  const changes = [];
  const nextAccounts = new Map(state.accounts.map((account, index) => [account.id, accountDoc(account, index)]));
  const nextOperations = new Map(state.operations.map(operation => [operation.id, operationDoc(operation)]));
  const next = { accounts: new Map(), operations: new Map(), settings: stable(settingsDoc()) };
  [['accounts', nextAccounts], ['operations', nextOperations]].forEach(([kind, docs]) => {
    docs.forEach((data, id) => {
      const json = stable(data);
      next[kind].set(id, json);
      if (sync.synced[kind].get(id) !== json) changes.push({ op: 'set', kind, id, data });
    });
    sync.synced[kind].forEach((json, id) => { if (!docs.has(id)) changes.push({ op: 'delete', kind, id }); });
  });
  if (sync.synced.settings !== next.settings) changes.push({ op: 'set', kind: 'settings', id: 'main', data: settingsDoc() });
  sync.synced = next;
  if (!changes.length) return;
  cloud.commit(changes).catch(error => { console.error('Écriture cloud refusée.', error); sync.error = 'write'; updateSyncStatus(); });
  updateSyncStatus();
}

function applyCloudChanges(kind, changes, meta) {
  sync.loaded[kind] = true;
  sync.meta[kind] = meta;
  let changed = false;
  changes.forEach(change => {
    if (kind === 'settings') {
      if (change.pending) return;
      state.categories = Array.isArray(change.data.categories) ? change.data.categories : state.categories;
      state.places = Array.isArray(change.data.places) ? change.data.places : state.places;
      state.placesFormatted = change.data.placesFormatted === true;
      if (Array.isArray(change.data.dismissedRecurring)) state.dismissedRecurring = change.data.dismissedRecurring.filter(key => typeof key === 'string');
      if (typeof change.data.defaultAccountId === 'string') { state.adminDefaultAccountId = change.data.defaultAccountId; savePrefs(); defaultAccountMissingInCloud = false; }
      else defaultAccountMissingInCloud = true; // réglage pas encore dans le cloud : le choix de cet appareil y sera envoyé
      const cloudBackup = typeof change.data.lastBackupAt === 'string' ? change.data.lastBackupAt : '';
      if (cloudBackup > (state.lastBackupAt || '')) { state.lastBackupAt = cloudBackup; savePrefs(); }
      lastBackupNeedsPush = (state.lastBackupAt || '') > cloudBackup; // la sauvegarde de cet appareil est plus récente que celle du cloud
      if (BACKUP_DELAY_CHOICES.includes(change.data.backupReminderDays)) { state.backupReminderDays = change.data.backupReminderDays; savePrefs(); }
      const cloudDoc = settingsDoc();
      cloudDoc.lastBackupAt = cloudBackup;
      if (defaultAccountMissingInCloud && state.adminDefaultAccountId) delete cloudDoc.defaultAccountId; // l'écart avec le cloud déclenchera l'envoi
      sync.synced.settings = stable(cloudDoc);
      changed = true;
      return;
    }
    const list = state[kind];
    const index = list.findIndex(item => item.id === change.id);
    if (change.type === 'removed') {
      if (index >= 0) { list.splice(index, 1); changed = true; }
      sync.synced[kind].delete(change.id);
      return;
    }
    if (change.pending) return; // écriture locale en cours : l'écran la contient déjà
    const item = { id: change.id, ...change.data };
    if (index >= 0) list[index] = item; else list.push(item);
    sync.synced[kind].set(change.id, stable(change.data));
    changed = true;
  });
  if (changed && kind === 'accounts') state.accounts.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
  const allLoaded = ['accounts', 'operations', 'settings'].every(name => sync.loaded[name]);
  if (allLoaded && !sync.initDone && ['accounts', 'operations', 'settings'].every(name => sync.meta[name] && !sync.meta[name].fromCache)) {
    sync.initDone = true;
    if (sync.meta.settings.empty && sync.meta.accounts.empty && sync.meta.operations.empty) { seedCloud(); changed = true; }
  }
  // L'écran n'apparaît qu'une fois le serveur consulté, ou si le cache de l'appareil contient déjà des données.
  const wasReady = sync.ready;
  sync.ready = allLoaded && (sync.initDone || state.accounts.length > 0);
  // Une seule fois : les lieux existants passent en « Première lettre majuscule, reste en minuscules », une fois le serveur consulté.
  if (sync.ready && !state.placesFormatted && ['accounts', 'operations', 'settings'].every(name => sync.meta[name] && !sync.meta[name].fromCache)) { formatPlacesOnce(); changed = true; }
  if (sync.ready && defaultAccountMissingInCloud) { defaultAccountMissingInCloud = false; if (state.adminDefaultAccountId) saveState(); }
  if (sync.ready && lastBackupNeedsPush) { lastBackupNeedsPush = false; saveState(); }
  if (sync.ready && (changed || !wasReady)) { unlockApp(); render(); if (!wasReady) scheduleBackupReminder(); }
  updateSyncStatus();
}

// Cloud vide : on y importe les données locales de cet appareil (une seule fois), sinon des comptes de départ.
function seedCloud() {
  const legacy = localStorage.getItem('plata.migrated') ? null : readLegacyLocal();
  if (legacy) {
    state.accounts = legacy.accounts; state.operations = legacy.operations; state.categories = legacy.categories; state.places = legacy.places;
    if (legacy.adminDefaultAccountId && !state.adminDefaultAccountId) state.adminDefaultAccountId = legacy.adminDefaultAccountId;
    try { localStorage.setItem('plata.migrated', new Date().toISOString()); } catch (error) { /* ignoré */ }
    notify(`Vos données locales ont été importées dans le cloud (${legacy.accounts.length} compte${legacy.accounts.length > 1 ? 's' : ''}, ${legacy.operations.length} opération${legacy.operations.length > 1 ? 's' : ''}).`);
  } else {
    state.accounts = ACCOUNT_SEEDS.map(account => ({ ...account }));
    state.operations = []; state.categories = [...DEFAULT_CATEGORIES]; state.places = [];
  }
  state.placesFormatted = true; // aucun lieu existant à reformater
  sync.ready = true; // saveState() a besoin de ce drapeau pour partir
  saveState();
}

function capitalizeName(value) {
  const text = String(value || '').trim().toLocaleLowerCase('fr');
  return text.charAt(0).toLocaleUpperCase('fr') + text.slice(1);
}
function formatPlacesOnce() {
  const places = [];
  state.places.forEach(place => { const name = capitalizeName(place); if (name && !places.some(item => sameName(item, name))) places.push(name); });
  state.operations.forEach(operation => { if (operation.place) operation.place = capitalizeName(operation.place); });
  state.places = places;
  state.placesFormatted = true;
  saveState();
}

function startSync() {
  stopSync();
  sync.stop = cloud.subscribe({
    onChanges: applyCloudChanges,
    onError: error => { console.error('Synchronisation interrompue.', error); sync.error = error.code || 'sync'; updateSyncStatus(); showAuth(sync.error === 'permission-denied' ? 'Accès refusé par les règles de sécurité Firestore. Vérifiez qu’elles sont bien publiées.' : 'Erreur de synchronisation. Rechargez la page.'); }
  });
}
function stopSync() {
  if (sync.stop) sync.stop();
  Object.assign(sync, { stop: null, loaded: {}, meta: {}, initDone: false, ready: false, error: '', synced: freshSynced() });
}

/* ---------- Règles de calcul ---------- */
function isInternal(operation) { return operation.type === 'transfer' || operation.type === 'savings'; }
// Sens d'une opération vu depuis le compte affiché : 'in' (entrée d'argent), 'out' (sortie) ou 'neutral'
// (virement/épargne quand tous les comptes sont affichés : l'argent change de poche sans modifier le total).
function flowOf(operation) {
  if (!isInternal(operation)) return operation.type === 'income' ? 'in' : 'out';
  const accountId = selectedAccountId();
  if (!accountId || operation.accountId === operation.destinationAccountId) return 'neutral';
  if (operation.destinationAccountId === accountId) return 'in';
  if (operation.accountId === accountId) return 'out';
  return 'neutral';
}
// Logos des banques : reconnus d'après le nom du compte (ex. « Caisse d'Épargne », « BoursoBank », « Bourso+ »).
const BANK_LOGOS = [
  { key: 'cepac', label: 'Caisse d’Épargne / CEPAC', test: /cepac|caisse\s*d.?\s*epargne/ },
  { key: 'bourso', label: 'BoursoBank', test: /bourso/ },
  { key: 'qonto', label: 'Qonto', test: /qonto/ },
  { key: 'natixis', label: 'Natixis', test: /natixis/ },
  { key: 'regard', label: 'Regard', test: /regard/ }
];
function bankLogoOf(account) {
  const name = foldText(account && account.name || '');
  return BANK_LOGOS.find(bank => bank.test.test(name)) || null;
}
function bankLogoImg(bank, cls) { return `<img class="bank-logo ${cls}" src="./logos/${bank.key}.png?v=44" alt="${escapeHTML(bank.label)}" title="${escapeHTML(bank.label)}" width="128" height="128" loading="lazy" decoding="async">`; }
function accountAvatarHTML(account) {
  const bank = bankLogoOf(account);
  return bank ? `<span class="account-avatar has-logo bank-${bank.key}">${bankLogoImg(bank, 'bank-logo-avatar')}</span>` : `<span class="account-avatar">${escapeHTML(account.icon || '▤')}</span>`;
}
function accountLabelHTML(id) { // nom du compte précédé de son logo (liste des opérations)
  const account = state.accounts.find(item => item.id === id);
  const bank = bankLogoOf(account);
  return `${bank ? `${bankLogoImg(bank, 'bank-logo-inline')} ` : ''}${escapeHTML(accountName(id))}`;
}
function accountName(id) { return state.accounts.find(account => account.id === id)?.name || 'Compte supprimé'; }
function touchesAccount(operation, accountId) {
  return operation.accountId === accountId || (isInternal(operation) && operation.destinationAccountId === accountId);
}
// Effet d'une opération sur le solde d'un compte (+ ou −).
function signedEffect(operation, accountId) {
  const amount = Number(operation.amount) || 0;
  if (operation.accountId === accountId) return operation.type === 'income' ? amount : -amount;
  if (isInternal(operation) && operation.destinationAccountId === accountId) return amount;
  return 0;
}
// planned = true : solde prévisionnel (tout) ; false : solde réalisé (opérations réalisées seulement).
function accountBalance(account, monthEnd, planned) {
  return Number(account.balance || 0) + state.operations.reduce((total, operation) => {
    if (operationDate(operation) > monthEnd || (!planned && operation.status !== 'realized')) return total;
    return total + signedEffect(operation, account.id);
  }, 0);
}
// « Compte affiché au lancement » (Administration) : un seul compte, ou tous.
function selectedAccountId() {
  if (!viewOverride && state.accounts.some(account => account.id === state.adminDefaultAccountId)) return state.adminDefaultAccountId;
  return state.accounts.some(account => account.id === viewAccountId) ? viewAccountId : '';
}
function visibleAccounts() {
  const id = selectedAccountId();
  return id ? state.accounts.filter(account => account.id === id) : state.accounts;
}
function visibleOperations() {
  const id = selectedAccountId();
  return id ? state.operations.filter(operation => touchesAccount(operation, id)) : state.operations;
}

/* ---------- Affichage : tableau de bord ---------- */
function foldText(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').trim(); }
let plannedOnly = false; // filtre « prévues uniquement » du suivi mensuel
function render() {
  const monthKey = toMonthKey(displayedMonth);
  const monthEnd = dateEndOfMonth(displayedMonth);
  $('month-label').textContent = monthFormatter.format(displayedMonth);
  $('stats-month-label').textContent = monthFormatter.format(displayedMonth);
  // Mois en cours : étiquette sombre très contrastée ; autre mois : étiquette claire et bouton « Aujourd'hui » mis en avant.
  const isCurrentMonth = monthKey === toMonthKey(new Date());
  ['month-label', 'stats-month-label', 'expenses-month-label'].forEach(id => $(id).classList.toggle('is-current', isCurrentMonth));
  ['current-month', 'stats-current-month', 'expenses-current-month'].forEach(id => { const button = $(id); if (button) button.classList.toggle('away', !isCurrentMonth); });

  const accounts = visibleAccounts();
  const monthOperations = visibleOperations().filter(operation => operation.date.startsWith(monthKey)).sort((a, b) => a.date.localeCompare(b.date));
  // Indicateur « prévues » : nombre d'opérations du mois pas encore réalisées ; un clic n'affiche qu'elles.
  const plannedCount = monthOperations.filter(operation => operation.status !== 'realized').length;
  if (plannedCount === 0 && plannedOnly) plannedOnly = false;
  $('planned-count').textContent = plannedCount;
  $('planned-label').textContent = plannedCount > 1 ? 'prévues' : 'prévue';
  $('planned-indicator').classList.toggle('is-active', plannedOnly);
  $('planned-indicator').classList.toggle('is-empty', plannedCount === 0);
  $('planned-indicator').disabled = plannedCount === 0;
  $('planned-indicator').setAttribute('aria-pressed', String(plannedOnly));
  // Recherche : libellé ou lieu, sur tous les mois (accents et majuscules ignorés), du plus récent au plus ancien.
  const query = foldText($('operation-search').value);
  const searching = query !== '';
  $('search-clear').classList.toggle('hidden', !searching);
  const listed = searching
    ? visibleOperations().filter(operation => foldText(operation.title).includes(query) || foldText(operation.place).includes(query)).sort((a, b) => b.date.localeCompare(a.date))
    : monthOperations;
  const byType = type => listed.filter(operation => operation.type === type).length;
  $('type-filters').innerHTML = Object.entries(TYPE_INFO).map(([type, info]) => {
    const count = byType(type);
    return `<button type="button" class="type-chip${typeFilter.has(type) ? ' is-active' : ''}${count === 0 ? ' is-empty' : ''}" data-type-filter="${type}" aria-pressed="${typeFilter.has(type)}">${typeIconHTML(type, 14)} ${escapeHTML(info.label)} <span class="chip-count">${count}</span></button>`;
  }).join('');
  const shown = listed.filter(operation => (!plannedOnly || operation.status !== 'realized') && (typeFilter.size === 0 || typeFilter.has(operation.type)));
  const filtering = typeFilter.size > 0 || plannedOnly || searching;
  $('filter-summary').classList.toggle('hidden', !filtering);
  if (filtering) {
    // Total des opérations affichées : entrées − sorties ; les virements/épargne ne comptent que s'ils sont seuls.
    const real = shown.filter(operation => flowOf(operation) !== 'neutral');
    const net = real.reduce((total, operation) => total + (flowOf(operation) === 'in' ? 1 : -1) * Number(operation.amount), 0);
    const moved = shown.filter(operation => flowOf(operation) === 'neutral').reduce((total, operation) => total + Number(operation.amount), 0);
    const totalText = real.length ? `solde ${net > 0 ? '+' : ''}${money(net)}` : shown.length ? `${money(moved)} déplacés` : '';
    $('filter-summary-text').textContent = `${searching ? `Recherche « ${$('operation-search').value.trim()} » (tous les mois) : ` : ''}${shown.length} opération${shown.length > 1 ? 's' : ''} affichée${shown.length > 1 ? 's' : ''} sur ${listed.length}${totalText ? ` · ${totalText}` : ''}`;
  }

  const forecast = accounts.reduce((total, account) => total + accountBalance(account, monthEnd, true), 0);
  const actual = accounts.reduce((total, account) => total + accountBalance(account, monthEnd, false), 0);
  $('forecast-total').textContent = money(forecast);
  $('forecast-total').closest('.summary-card').classList.toggle('is-negative', forecast < 0);
  $('actual-total').textContent = money(actual);
  $('accounts-total').textContent = money(actual);

  const upcoming = monthOperations.filter(operation => operation.status !== 'realized');
  $('upcoming-total').textContent = money(upcoming.reduce((total, operation) => total + (flowOf(operation) === 'neutral' ? 0 : (flowOf(operation) === 'in' ? 1 : -1) * Number(operation.amount)), 0));
  $('upcoming-count').textContent = upcoming.length ? `${upcoming.length} opération${upcoming.length > 1 ? 's' : ''} prévue${upcoming.length > 1 ? 's' : ''}` : 'Aucune opération prévue';

  // Quand tous les comptes sont affichés, un clic sur un compte ne garde que celui-ci.
  const canPick = !selectedAccountId() && state.accounts.length > 1;
  $('accounts-list').innerHTML = accounts.map(account => `<div class="account-row${canPick ? ' is-clickable' : ''}"${canPick ? ` role="button" tabindex="0" data-pick-account="${escapeHTML(account.id)}" aria-label="Afficher uniquement ${escapeHTML(account.name)}"` : ''}>${accountAvatarHTML(account)}<div class="account-meta"><strong>${escapeHTML(account.name)}</strong><span>Solde au ${escapeHTML(dateFormatter.format(new Date()))}</span></div><strong class="account-balance">${money(accountBalance(account, monthEnd, false))}</strong>${canPick ? '<span class="account-open" aria-hidden="true">›</span>' : ''}</div>`).join('');
  const viewing = viewAccountId !== '' && selectedAccountId() === viewAccountId;
  $('accounts-toggle').setAttribute('aria-pressed', String(viewOverride));
  $('clear-account-filter').classList.toggle('hidden', !viewing);
  $('accounts-total-label').textContent = accounts.length === 1 && state.accounts.length > 1 ? 'Solde du compte' : 'Total des comptes';
  $('accounts-total').parentElement.classList.toggle('hidden', accounts.length <= 1); // un seul compte affiché : le total répète le solde
  $('operations-title').textContent = accounts.length === 1 && state.accounts.length > 1 ? `Opérations · ${accounts[0].name}` : 'Opérations';

  const sum = list => list.reduce((total, operation) => total + Number(operation.amount), 0);
  // Un compte affiché seul compte aussi l'épargne/les virements reçus (entrées) ou envoyés (sorties).
  $('month-income').textContent = money(sum(monthOperations.filter(operation => flowOf(operation) === 'in')));
  $('month-expenses').textContent = money(sum(monthOperations.filter(operation => flowOf(operation) === 'out')));
  $('month-transfers').textContent = money(sum(monthOperations.filter(isInternal)));
  $('activity-count').textContent = `${monthOperations.length} opération${monthOperations.length === 1 ? '' : 's'}`;

  // Séparateur « mois année » quand un filtre est actif (recherche sur tous les mois, type ou prévues seulement).
  const monthHeaders = searching || typeFilter.size > 0 || plannedOnly;
  let lastMonth = '';
  $('transactions-list').innerHTML = shown.map(operation => {
    const info = TYPE_INFO[operation.type] || TYPE_INFO.card;
    const flow = flowOf(operation);
    const prefix = flow === 'in' ? '+' : flow === 'out' ? '−' : '⇄ ';
    const place = operation.place ? ` · <span class="op-place">📍 ${escapeHTML(operation.place)}</span>` : '';
    const date = operationDate(operation);
    let header = '';
    if (monthHeaders && operation.date.slice(0, 7) !== lastMonth) {
      lastMonth = operation.date.slice(0, 7);
      const label = monthFormatter.format(date);
      header = `<div class="month-separator" role="presentation"><span>${escapeHTML(label.charAt(0).toUpperCase() + label.slice(1))}</span></div>`;
    }
    const id = escapeHTML(operation.id);
    const title = escapeHTML(operation.title);
    return `${header}<article class="transaction-row${COLOR_CLASSES[operation.color] ? ` ${COLOR_CLASSES[operation.color]}` : ''}"><div class="transaction-lead"><time class="transaction-day" datetime="${escapeHTML(operation.date)}" title="${escapeHTML(dateFormatter.format(date))}"><b>${Number(operation.date.slice(8, 10))}</b><small>${escapeHTML(weekdayFormatter.format(date).replace('.', ''))}</small></time><span class="transaction-symbol" title="${escapeHTML(info.label)}">${typeIconHTML(operation.type, 20)}</span></div><div class="transaction-name"><strong>${title}</strong>${operation.reimbursable ? '<em class="reimb-badge" title="Frais remboursable : à reporter sur la note de frais">🧾 Note de frais</em>' : ''}<span>${escapeHTML(info.label)} · ${accountLabelHTML(operation.accountId)}${isInternal(operation) ? ` → ${operation.destinationAccountId ? accountLabelHTML(operation.destinationAccountId) : 'destination à définir'}` : ''}${place}</span></div><span class="transaction-category">${escapeHTML(operation.category || info.label)}</span><strong class="transaction-amount ${flow === 'in' ? 'positive' : ''}">${prefix}${money(Number(operation.amount))}</strong><button class="status-button ${operation.status === 'realized' ? 'realized' : ''}" type="button" data-toggle="${id}" title="${operation.status === 'realized' ? 'Cliquer pour repasser en prévue' : 'Cliquer pour passer en réalisée'}" aria-label="${operation.status === 'realized' ? 'Réalisée, cliquer pour marquer comme prévue' : 'Prévue, cliquer pour marquer comme réalisée'}">${operation.status === 'realized' ? '✓ Réalisée' : '◷ Prévue'}</button><span class="row-actions"><button class="row-button edit-button" type="button" data-edit="${id}" title="Modifier" aria-label="Modifier ${title}">✎</button><button class="row-button delete-button" type="button" data-delete="${id}" title="Supprimer" aria-label="Supprimer ${title}">🗑</button></span></article>`;
  }).join('');
  const filteredOut = listed.length > 0 && shown.length === 0;
  $('empty-title').textContent = filteredOut || searching ? 'Aucune opération ne correspond' : 'Rien à afficher pour le moment';
  $('empty-text').textContent = searching && !filteredOut ? 'Aucun libellé ni lieu ne contient ce texte. Essayez un autre mot.' : filteredOut ? 'Modifiez ou effacez les filtres pour voir les autres opérations.' : 'Ajoutez une opération pour commencer à suivre votre budget.';
  $('empty-state').hidden = shown.length > 0;
  $('transactions-list').hidden = shown.length === 0;

  // Listes de comptes du formulaire : le compte source suit l'affichage choisi ;
  // le compte destinataire d'un virement propose toujours tous les comptes.
  const optionsFor = list => list.map(account => `<option value="${escapeHTML(account.id)}">${escapeHTML(account.name)}</option>`).join('');
  if (!$('operation-dialog').open) { // un formulaire en cours de saisie n'est pas réinitialisé par une synchronisation
    $('source-account').innerHTML = optionsFor(accounts);
    $('destination-account').innerHTML = optionsFor(state.accounts);
    renderCategories();
    renderPlaceOptions();
  }
  renderStats();
  renderExpenses();
  renderAdmin();
  if ($('dashboard').classList.contains('recurring-active')) renderRecurring();
}

/* ---------- Formulaire d'opération ---------- */
function renderCategories() {
  const type = $('operation-type').value;
  const select = $('operation-category');
  const previous = select.value;
  const editing = editingOperationId && state.operations.find(operation => operation.id === editingOperationId);
  $('category-field').classList.toggle('hidden', isInternal({ type }));
  $('place-field').classList.toggle('hidden', isInternal({ type }));
  updatePlaceOther();
  const choices = editing && editing.category && !isInternal(editing) && !state.categories.includes(editing.category) ? [...state.categories, editing.category].sort(compareNames) : [...state.categories].sort(compareNames);
  select.innerHTML = choices.map(category => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`).join('');
  const suggested = TYPE_INFO[type]?.category;
  if (suggested && state.categories.includes(suggested)) select.value = suggested;
  else if (previous && choices.includes(previous)) select.value = previous;
}
function updateTypeFields() {
  const type = $('operation-type').value;
  const internal = isInternal({ type });
  $('destination-account-field').classList.toggle('hidden', !internal);
  $('reimbursable-field').classList.toggle('hidden', internal || type === 'income'); // seules les dépenses sont remboursables
  if (!editingOperationId) {
    $('operation-recurring').disabled = internal;
    $('operation-recurring').checked = false;
    $('occurrences-field').classList.add('hidden');
  }
  $('type-hint').textContent = internal ? 'Choisissez le compte de destination. Ce mouvement ne modifie pas la trésorerie totale.' : type === 'income' ? 'Une entrée augmente automatiquement le solde du compte choisi.' : 'Cette opération diminue automatiquement le solde du compte choisi.';
  renderCategories();
}

// Lieu : liste issue de l'administration, ou saisie libre via « Autre lieu ».
const PLACE_OTHER = '__other__';
function renderPlaceOptions(selected) {
  const select = $('operation-place');
  const keep = selected !== undefined ? selected : select.value;
  select.innerHTML = '<option value="">— Aucun lieu —</option>' + state.places.map(place => `<option value="${escapeHTML(place)}">${escapeHTML(place)}</option>`).join('') + `<option value="${PLACE_OTHER}">Autre lieu (saisie libre)…</option>`;
  select.value = [...select.options].some(option => option.value === keep) ? keep : '';
  updatePlaceOther();
}
function updatePlaceOther() {
  const other = $('operation-place').value === PLACE_OTHER;
  const internal = isInternal({ type: $('operation-type').value });
  $('place-other-field').classList.toggle('hidden', !other || internal);
  $('place-save-field').classList.toggle('hidden', !other || internal);
}
function chosenPlace() {
  if (isInternal({ type: $('operation-type').value })) return '';
  const value = $('operation-place').value;
  return value === PLACE_OTHER ? $('operation-place-other').value.trim() : value;
}

// Mêmes opérations d'une série à partir d'une date (pour modifier ou supprimer « les suivantes »).
function followingInSeries(operation) {
  if (!operation.seriesId) return [];
  return state.operations.filter(other => other.id !== operation.id && other.seriesId === operation.seriesId && other.date > operation.date && other.title === operation.title && other.accountId === operation.accountId && other.type === operation.type);
}

function openOperationDialog(operation) {
  editingOperationId = operation ? operation.id : null;
  $('operation-form').reset();
  const now = new Date();
  $('operation-date').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  $('operation-place-other').value = '';
  $('operation-place-save').checked = true;
  $('occurrences-field').classList.add('hidden');
  $('recurring-field').classList.toggle('hidden', Boolean(operation));
  $('series-field').classList.add('hidden');
  $('operation-dialog-title').textContent = operation ? 'Modifier l’opération' : 'Nouvelle opération';
  $('operation-submit').textContent = 'Enregistrer';
  $('operation-submit-next').classList.toggle('hidden', Boolean(operation)); // saisie à la chaîne : nouvelles opérations seulement
  renderPlaceOptions('');
  if (!$('operation-dialog').open) $('operation-dialog').showModal();
  updateTypeFields();
  if (!operation) return;
  $('operation-type').value = operation.type;
  updateTypeFields();
  $('operation-amount').value = Number(operation.amount);
  $('operation-date').value = operation.date;
  if (![...$('source-account').options].some(option => option.value === operation.accountId)) $('source-account').add(new Option(accountName(operation.accountId), operation.accountId));
  $('source-account').value = operation.accountId;
  if (operation.destinationAccountId) $('destination-account').value = operation.destinationAccountId;
  if (!isInternal(operation)) $('operation-category').value = operation.category || '';
  $('operation-title').value = operation.title;
  $('operation-realized').checked = operation.status === 'realized';
  $('operation-reimbursable').checked = operation.reimbursable === true;
  const colorInput = document.querySelector(`input[name="operation-color"][value="${COLOR_CLASSES[operation.color] ? operation.color : ''}"]`);
  if (colorInput) colorInput.checked = true;
  if (operation.place) {
    if (state.places.includes(operation.place)) { renderPlaceOptions(operation.place); }
    else { renderPlaceOptions(PLACE_OTHER); $('operation-place-other').value = operation.place; $('operation-place-save').checked = false; }
  }
  const following = followingInSeries(operation);
  $('series-field').classList.toggle('hidden', following.length === 0);
  $('series-label').textContent = `Appliquer aussi aux ${following.length} occurrence${following.length > 1 ? 's' : ''} suivante${following.length > 1 ? 's' : ''} de la série`;
}
function submitOperation(event) {
  event.preventDefault();
  const type = $('operation-type').value;
  const internal = isInternal({ type });
  const editing = editingOperationId ? state.operations.find(operation => operation.id === editingOperationId) : null;
  const addAnother = !editing && Boolean(event.submitter) && event.submitter.id === 'operation-submit-next';
  const recurring = !editing && $('operation-recurring').checked;
  const count = recurring ? Number($('operation-occurrences').value) : 1;
  const date = $('operation-date').value;
  const amount = Math.round(Number($('operation-amount').value) * 100) / 100;
  const sourceId = $('source-account').value;
  const destinationId = $('destination-account').value;
  if (!date || !(amount > 0) || !sourceId || (internal && (!destinationId || sourceId === destinationId))) {
    alert('Vérifiez les informations saisies et choisissez deux comptes différents pour un virement ou une épargne.');
    return;
  }
  if (recurring && !(Number.isInteger(count) && count >= 2 && count <= 120)) {
    alert('Le nombre d’occurrences doit être compris entre 2 et 120.');
    return;
  }
  let place = chosenPlace();
  if (place && $('operation-place').value === PLACE_OTHER) {
    const known = state.places.find(item => sameName(item, place));
    if (known) place = known; // même lieu déjà dans la liste : on reprend son orthographe
    else if ($('operation-place-save').checked) state.places.push(place);
  }
  const common = {
    type, amount,
    accountId: sourceId,
    destinationAccountId: internal ? destinationId : null,
    category: internal ? TYPE_INFO[type].label : $('operation-category').value,
    place,
    title: $('operation-title').value.trim().toLocaleUpperCase('fr'),
    color: (document.querySelector('input[name="operation-color"]:checked') || {}).value || '',
    reimbursable: !internal && type !== 'income' && $('operation-reimbursable').checked
  };
  if (editing) {
    const following = $('operation-apply-series').checked ? followingInSeries(editing) : [];
    Object.assign(editing, common, { date, status: $('operation-realized').checked ? 'realized' : 'planned' });
    following.forEach(operation => Object.assign(operation, common, { date: operation.date, status: operation.status }));
  } else {
    const seriesId = recurring ? makeId() : null;
    for (let index = 0; index < count; index += 1) {
      state.operations.push({ id: makeId(), ...common, date: addMonths(date, index), status: $('operation-realized').checked && index === 0 ? 'realized' : 'planned', seriesId });
    }
  }
  editingOperationId = null;
  saveState();
  if (addAnother) {
    render();
    restartOperationEntry({ type, sourceId, destinationId, date, realized: $('operation-realized').checked }, `${common.title || TYPE_INFO[type].label} · ${money(amount)}`);
    return;
  }
  $('operation-dialog').close();
  render();
}
// Saisie à la chaîne : la fenêtre reste ouverte sur un formulaire neuf ; on garde le type, le compte, la date et le statut « réalisée ».
function restartOperationEntry(keep, savedLabel) {
  openOperationDialog();
  $('operation-type').value = keep.type;
  updateTypeFields();
  $('source-account').value = keep.sourceId;
  if (keep.destinationId) $('destination-account').value = keep.destinationId;
  $('operation-date').value = keep.date;
  $('operation-realized').checked = keep.realized;
  $('type-hint').textContent = `✓ Enregistré : ${savedLabel}. Saisissez l’opération suivante.`;
  $('operation-dialog').scrollTop = 0;
  $('operation-amount').focus();
}
function deleteOperation(operationId) {
  const operation = state.operations.find(item => item.id === operationId);
  if (!operation || !confirm(`Supprimer l’opération « ${operation.title} » ?`)) return;
  const following = followingInSeries(operation);
  const ids = new Set([operation.id]);
  if (following.length && confirm(`Supprimer aussi les ${following.length} occurrence${following.length > 1 ? 's' : ''} suivante${following.length > 1 ? 's' : ''} de cette série ?\n\nOK : tout supprimer — Annuler : seulement celle-ci.`)) following.forEach(item => ids.add(item.id));
  state.operations = state.operations.filter(item => !ids.has(item.id));
  saveState(); render();
}

/* ---------- Comptes (dialogues) ---------- */
function showBalancesDialog() {
  $('balance-fields').innerHTML = state.accounts.map(account => `<label class="field">${escapeHTML(account.name)} (€)<input type="number" step="0.01" data-balance="${escapeHTML(account.id)}" value="${Number(account.balance || 0).toFixed(2)}" required></label>`).join('');
  $('balances-dialog').showModal();
}
function openEditAccount(accountId) {
  const account = state.accounts.find(item => item.id === accountId);
  if (!account) return;
  $('edit-account-id').value = account.id;
  $('edit-account-name').value = account.name;
  $('edit-account-kind').value = account.kind || 'Autre compte';
  $('edit-account-dialog').showModal();
}

/* ---------- Administration ---------- */
// Écrans : tableau de bord (« dash »), statistiques (« stats »), opérations récurrentes (« recurring ») et administration (« admin »).
function showView(name) {
  $('dashboard').classList.toggle('admin-active', name === 'admin');
  $('dashboard').classList.toggle('recurring-active', name === 'recurring');
  $('dashboard').classList.toggle('stats-active', name === 'stats');
  $('dashboard').classList.toggle('expenses-active', name === 'expenses');
  $('expenses-nav-link').classList.toggle('active', name === 'expenses');
  $('stats-nav-link').classList.toggle('active', name === 'stats');
  $('admin-nav-link').classList.toggle('active', name === 'admin');
  $('recurring-nav-link').classList.toggle('active', name === 'recurring');
  $('nav-dashboard').classList.toggle('active', name === 'dash');
  if (name === 'admin') renderAdmin();
  if (name === 'recurring') renderRecurring();
}
function setAdminView(active) { showView(active ? 'admin' : 'dash'); }
function viewFromHash() { return location.hash === '#admin' ? 'admin' : location.hash === '#recurring' ? 'recurring' : location.hash === '#statistiques' ? 'stats' : location.hash === '#note-de-frais' ? 'expenses' : 'dash'; }
function renderAdmin() {
  renderBackupInfo();
  const current = selectedAccountId();
  $('admin-default-account').innerHTML = '<option value="">Tous les comptes</option>' + state.accounts.map(account => `<option value="${escapeHTML(account.id)}">${escapeHTML(account.name)}</option>`).join('');
  $('admin-default-account').value = current;

  $('admin-account-list').innerHTML = state.accounts.map(account => `<li data-account-id="${escapeHTML(account.id)}"><button type="button" class="drag-handle" data-drag-account="${escapeHTML(account.id)}" aria-label="Déplacer le compte ${escapeHTML(account.name)} (glisser, ou flèches haut/bas du clavier)" title="Glisser pour changer l’ordre">⋮⋮</button>${bankLogoOf(account) ? `<span class="account-avatar has-logo admin-logo bank-${bankLogoOf(account).key}">${bankLogoImg(bankLogoOf(account), 'bank-logo-avatar')}</span>` : `<span class="account-avatar admin-logo">${escapeHTML(account.icon || '▤')}</span>`}<span class="account-info"><strong>${escapeHTML(account.name)}</strong><br><small>${escapeHTML(account.kind || 'Autre compte')} · ${money(Number(account.balance) || 0)}</small></span><span class="admin-row-actions"><button type="button" data-edit-account="${escapeHTML(account.id)}" aria-label="Modifier le compte ${escapeHTML(account.name)}">Modifier</button></span></li>`).join('');

  categoriesAdmin.render();
  placesAdmin.render();
}

/* ---------- Écouteurs ---------- */
function changeMonth(offset) { displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() + offset, 1); render(); }

$('previous-month').addEventListener('click', () => changeMonth(-1));
$('next-month').addEventListener('click', () => changeMonth(1));
$('current-month').addEventListener('click', () => { displayedMonth = new Date(); displayedMonth.setDate(1); render(); });
$('stats-previous-month').addEventListener('click', () => changeMonth(-1));
$('stats-next-month').addEventListener('click', () => changeMonth(1));
$('stats-current-month').addEventListener('click', () => { displayedMonth = new Date(); displayedMonth.setDate(1); render(); });
$('open-operation').addEventListener('click', () => openOperationDialog());
$('empty-add').addEventListener('click', () => openOperationDialog());
$('operation-place').addEventListener('change', () => { updatePlaceOther(); if ($('operation-place').value === PLACE_OTHER) $('operation-place-other').focus(); });
const closeOperationDialog = () => { editingOperationId = null; $('operation-dialog').close(); };
$('close-dialog').addEventListener('click', closeOperationDialog);
$('cancel-dialog').addEventListener('click', closeOperationDialog);
$('operation-dialog').addEventListener('cancel', () => { editingOperationId = null; });
$('operation-type').addEventListener('change', updateTypeFields);
$('operation-recurring').addEventListener('change', event => $('occurrences-field').classList.toggle('hidden', !event.target.checked));
$('operation-form').addEventListener('submit', submitOperation);
$('planned-indicator').addEventListener('click', () => { plannedOnly = !plannedOnly; render(); });

$('transactions-list').addEventListener('click', event => {
  const toggleButton = event.target.closest('[data-toggle]');
  const editButton = event.target.closest('[data-edit]');
  const deleteButton = event.target.closest('[data-delete]');
  if (toggleButton) {
    const operation = state.operations.find(item => item.id === toggleButton.dataset.toggle);
    if (operation) operation.status = operation.status === 'realized' ? 'planned' : 'realized';
    saveState(); render();
  } else if (editButton) {
    const operation = state.operations.find(item => item.id === editButton.dataset.edit);
    if (operation) openOperationDialog(operation);
  } else if (deleteButton) {
    deleteOperation(deleteButton.dataset.delete);
  }
});

// Filtre par type d'opération
$('type-filters').addEventListener('click', event => {
  const chip = event.target.closest('[data-type-filter]');
  if (!chip) return;
  const type = chip.dataset.typeFilter;
  if (typeFilter.has(type)) typeFilter.delete(type); else typeFilter.add(type);
  render();
});
$('clear-filters').addEventListener('click', () => { typeFilter.clear(); plannedOnly = false; $('operation-search').value = ''; render(); });
$('operation-search').addEventListener('input', render);
$('search-clear').addEventListener('click', () => { $('operation-search').value = ''; render(); $('operation-search').focus(); });

// Vue sur un seul compte
function pickAccount(id) { viewAccountId = id; viewOverride = true; render(); }
// Un clic sur « Vos comptes » affiche tous les comptes ; un second clic revient au compte par défaut de l'administration.
// Libellé : saisie forcée en majuscules (le curseur reste en place, accents conservés : é → É).
$('operation-title').addEventListener('input', event => {
  const field = event.target, start = field.selectionStart, end = field.selectionEnd, upper = field.value.toLocaleUpperCase('fr');
  if (upper !== field.value) { field.value = upper; try { field.setSelectionRange(start, end); } catch (error) { /* champ sans sélection */ } }
});
$('accounts-toggle').addEventListener('click', () => { viewOverride = !viewOverride; viewAccountId = ''; render(); });
$('accounts-list').addEventListener('click', event => {
  const row = event.target.closest('[data-pick-account]');
  if (row) pickAccount(row.dataset.pickAccount);
});
$('accounts-list').addEventListener('keydown', event => {
  const row = event.target.closest('[data-pick-account]');
  if (row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); pickAccount(row.dataset.pickAccount); }
});
$('clear-account-filter').addEventListener('click', () => pickAccount(''));

// Soldes initiaux
$('close-balances').addEventListener('click', () => $('balances-dialog').close());
$('cancel-balances').addEventListener('click', () => $('balances-dialog').close());
$('balances-form').addEventListener('submit', event => {
  event.preventDefault();
  document.querySelectorAll('[data-balance]').forEach(input => {
    const account = state.accounts.find(item => item.id === input.dataset.balance);
    if (account) account.balance = Math.round(Number(input.value) * 100) / 100;
  });
  saveState(); $('balances-dialog').close(); render();
});

// Nouveau compte
$('close-new-account').addEventListener('click', () => $('new-account-dialog').close());
$('cancel-new-account').addEventListener('click', () => $('new-account-dialog').close());
$('new-account-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('new-account-name').value.trim();
  const kind = $('new-account-kind').value;
  if (!name) return;
  if (state.accounts.some(account => sameName(account.name, name))) { alert('Un compte porte déjà ce nom.'); return; }
  state.accounts.push({ id: `account-${makeId()}`, name, kind, icon: ACCOUNT_ICONS[kind] || '▤', balance: Math.round(Number($('new-account-balance').value || 0) * 100) / 100 });
  saveState(); $('new-account-dialog').close(); render();
});

// Modifier un compte
$('close-edit-account').addEventListener('click', () => $('edit-account-dialog').close());
$('cancel-edit-account').addEventListener('click', () => $('edit-account-dialog').close());
$('edit-account-form').addEventListener('submit', event => {
  event.preventDefault();
  const account = state.accounts.find(item => item.id === $('edit-account-id').value);
  const name = $('edit-account-name').value.trim();
  const kind = $('edit-account-kind').value;
  if (!account || !name) return;
  if (state.accounts.some(item => item.id !== account.id && sameName(item.name, name))) { alert('Un compte porte déjà ce nom.'); return; }
  account.name = name; account.kind = kind; account.icon = ACCOUNT_ICONS[kind] || '▤';
  saveState(); $('edit-account-dialog').close(); render();
});

// Administration : navigation
$('admin-nav-link').addEventListener('click', event => { event.preventDefault(); history.replaceState(null, '', '#admin'); setAdminView(true); window.scrollTo(0, 0); });
$('admin-back').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); setAdminView(false); });
$('expenses-nav-link').addEventListener('click', event => { event.preventDefault(); history.replaceState(null, '', '#note-de-frais'); showView('expenses'); window.scrollTo(0, 0); });
$('stats-nav-link').addEventListener('click', event => { event.preventDefault(); history.replaceState(null, '', '#statistiques'); showView('stats'); window.scrollTo(0, 0); });
$('expenses-back').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); showView('dash'); });
$('expenses-previous-month').addEventListener('click', () => changeMonth(-1));
$('expenses-next-month').addEventListener('click', () => changeMonth(1));
$('expenses-current-month').addEventListener('click', () => { displayedMonth = new Date(); displayedMonth.setDate(1); render(); });
$('expenses-list').addEventListener('click', event => {
  const button = event.target.closest('[data-edit]');
  const operation = button && state.operations.find(item => item.id === button.dataset.edit);
  if (operation) openOperationDialog(operation);
});
$('stats-back').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); showView('dash'); });
$('recurring-nav-link').addEventListener('click', event => { event.preventDefault(); history.replaceState(null, '', '#recurring'); showView('recurring'); window.scrollTo(0, 0); });
$('recurring-back').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); showView('dash'); });
document.querySelectorAll('.sidebar .nav-link:not(#admin-nav-link):not(#recurring-nav-link):not(#stats-nav-link):not(#expenses-nav-link)').forEach(link => link.addEventListener('click', () => showView('dash')));
window.addEventListener('hashchange', () => showView(viewFromHash()));

// Administration : compte affiché et comptes
$('admin-default-account').addEventListener('change', event => { state.adminDefaultAccountId = event.target.value; saveState(); render(); });
$('admin-add-account').addEventListener('click', () => { $('new-account-form').reset(); $('new-account-balance').value = '0.00'; $('new-account-dialog').showModal(); });
$('admin-edit-balances').addEventListener('click', showBalancesDialog);
$('admin-account-list').addEventListener('click', event => {
  const edit = event.target.closest('[data-edit-account]');
  if (edit) openEditAccount(edit.dataset.editAccount);
});

// Administration : changer l'ordre des comptes en faisant glisser la poignée (souris, doigt ou flèches du clavier).
function moveAccount(id, targetIndex) {
  const from = state.accounts.findIndex(account => account.id === id);
  const to = Math.max(0, Math.min(state.accounts.length - 1, targetIndex));
  if (from < 0 || from === to) return false;
  const [account] = state.accounts.splice(from, 1);
  state.accounts.splice(to, 0, account);
  return true;
}
(function setupAccountDrag() {
  const list = $('admin-account-list');
  let drag = null;
  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-drag-account]');
    if (!handle || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const row = handle.closest('li');
    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    drag = { id: handle.dataset.dragAccount, row, handle, pointerId: event.pointerId };
    row.classList.add('dragging');
  });
  list.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const rows = [...list.querySelectorAll('li')];
    // La ligne survolée (hors ligne tenue) détermine la nouvelle position.
    const over = rows.find(row => row !== drag.row && event.clientY >= row.getBoundingClientRect().top && event.clientY <= row.getBoundingClientRect().bottom);
    if (!over) return;
    const index = rows.indexOf(over);
    if (moveAccount(drag.id, index)) {
      // On déplace la ligne dans le DOM sans tout reconstruire, pour garder la capture du doigt.
      if (index > rows.indexOf(drag.row)) over.after(drag.row); else over.before(drag.row);
    }
  });
  const finish = event => {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    drag.row.classList.remove('dragging');
    drag = null;
    saveState(); render();
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
  list.addEventListener('keydown', event => {
    const handle = event.target.closest('[data-drag-account]');
    if (!handle || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const id = handle.dataset.dragAccount;
    const index = state.accounts.findIndex(account => account.id === id);
    if (!moveAccount(id, index + (event.key === 'ArrowUp' ? -1 : 1))) return;
    saveState(); render();
    list.querySelector(`[data-drag-account="${CSS.escape(id)}"]`)?.focus();
  });
})();

// Administration : listes modifiables (catégories, lieux) — ajouter, modifier, supprimer.
// Tri alphabétique français (sans tenir compte des majuscules ni des accents).
const compareNames = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' });
function createListAdmin(cfg) {
  const list = $(cfg.listId);
  let editing = null;
  const items = () => state[cfg.stateKey];
  const usage = name => state.operations.filter(operation => operation[cfg.opKey] === name).length;
  function renderList() {
    if (cfg.sorted) items().sort(compareNames);
    list.innerHTML = items().map((name, index) => {
      if (name === editing) {
        return `<li class="editing"><input type="text" maxlength="60" value="${escapeHTML(name)}" data-item-input aria-label="Nouveau nom : ${escapeHTML(name)}"><span class="admin-row-actions"><button type="button" data-save-item="${index}">Enregistrer</button><button type="button" class="muted" data-cancel-item>Annuler</button></span></li>`;
      }
      const used = usage(name);
      return `<li><span>${escapeHTML(name)}${used ? ` <small>· ${used} opération${used > 1 ? 's' : ''}</small>` : ''}</span><span class="admin-row-actions"><button type="button" data-edit-item="${index}" aria-label="Modifier : ${escapeHTML(name)}">Modifier</button><button type="button" data-remove-item="${index}" aria-label="Supprimer : ${escapeHTML(name)}">Supprimer</button></span></li>`;
    }).join('');
  }
  $(cfg.formId).addEventListener('submit', event => {
    event.preventDefault();
    const input = $(cfg.inputId);
    const name = input.value.trim();
    if (!name) return;
    if (items().some(item => sameName(item, name))) { alert(cfg.exists); return; }
    items().push(name);
    if (cfg.sorted) items().sort(compareNames);
    saveState(); input.value = ''; render();
  });
  list.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-item]');
    const save = event.target.closest('[data-save-item]');
    const cancel = event.target.closest('[data-cancel-item]');
    const remove = event.target.closest('[data-remove-item]');
    if (edit) {
      editing = items()[Number(edit.dataset.editItem)];
      renderList();
      list.querySelector('input')?.focus();
    } else if (cancel) {
      editing = null; renderList();
    } else if (save) {
      const index = Number(save.dataset.saveItem);
      const oldName = items()[index];
      const newName = save.closest('li').querySelector('input').value.trim();
      if (!newName) return;
      if (items().some((item, i) => i !== index && sameName(item, newName))) { alert(cfg.exists); return; }
      items()[index] = newName;
      if (cfg.sorted) items().sort(compareNames);
      // Les opérations déjà saisies suivent le nouveau nom.
      state.operations.forEach(operation => { if (operation[cfg.opKey] === oldName) operation[cfg.opKey] = newName; });
      editing = null;
      saveState(); render();
    } else if (remove) {
      const index = Number(remove.dataset.removeItem);
      if (!confirm(cfg.confirmDelete(items()[index]))) return;
      items().splice(index, 1);
      saveState(); render();
    }
  });
  list.addEventListener('keydown', event => {
    if (!event.target.matches('[data-item-input]')) return;
    if (event.key === 'Enter') { event.preventDefault(); event.target.closest('li').querySelector('[data-save-item]').click(); }
    if (event.key === 'Escape') { editing = null; renderList(); }
  });
  return { render: renderList };
}
const categoriesAdmin = createListAdmin({ sorted: true, stateKey: 'categories', opKey: 'category', listId: 'admin-category-list', formId: 'admin-category-form', inputId: 'admin-category-name', exists: 'Cette catégorie existe déjà.', confirmDelete: name => `Supprimer la catégorie « ${name} » de la liste ? Les opérations existantes seront conservées.` });
const placesAdmin = createListAdmin({ stateKey: 'places', opKey: 'place', listId: 'admin-place-list', formId: 'admin-place-form', inputId: 'admin-place-name', exists: 'Ce lieu existe déjà.', confirmDelete: name => `Supprimer le lieu « ${name} » de la liste ? Les opérations existantes seront conservées.` });


/* ---------- Connexion, statut de synchronisation, sauvegarde ---------- */
function showAuth(message, { canSignIn = false, locked = false } = {}) {
  document.body.classList.add('app-locked');
  $('auth-message').textContent = message;
  $('sign-in').classList.toggle('hidden', !canSignIn);
  $('sign-in').disabled = false;
  $('faceid-unlock').classList.toggle('hidden', !locked);
  $('faceid-unlock').disabled = false;
  $('faceid-leave').classList.toggle('hidden', !locked);
}
/* ---------- Rappel de sauvegarde ---------- */
// Délai du rappel : state.backupReminderDays (réglable dans l'admin, 7 jours par défaut, 0 = désactivé)
const BACKUP_SNOOZE_HOURS = 24;     // « Plus tard » : pas de nouveau rappel avant 24 h (sur cet appareil)
const BACKUP_SNOOZE_KEY = 'plata.backupSnooze';
function backupAgeDays() {
  const time = Date.parse(state.lastBackupAt || '');
  return Number.isFinite(time) ? Math.floor((Date.now() - time) / 86400000) : null;
}
function backupAgeText() {
  const days = backupAgeDays();
  if (days === null) return 'Aucune sauvegarde n’a encore été enregistrée.';
  return `Dernière sauvegarde : ${new Date(state.lastBackupAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} (${days <= 0 ? 'aujourd’hui' : days === 1 ? 'hier' : `il y a ${days} jours`}).`;
}
function renderBackupInfo() {
  const info = $('backup-last');
  info.textContent = backupAgeText();
  const days = backupAgeDays();
  const limit = validBackupDays(state.backupReminderDays);
  info.classList.toggle('is-old', days === null || (limit > 0 && days >= limit));
  $('backup-days').value = String(limit);
}
function backupReminderDue() {
  const limit = validBackupDays(state.backupReminderDays);
  if (limit === 0) return false;
  if (!state.accounts.length && !state.operations.length) return false;
  const days = backupAgeDays();
  if (days !== null && days < limit) return false;
  let snoozedUntil = 0;
  try { snoozedUntil = Date.parse(localStorage.getItem(BACKUP_SNOOZE_KEY) || '') || 0; } catch (error) { /* ignoré */ }
  return Date.now() >= snoozedUntil;
}
let backupReminderShown = false;
function scheduleBackupReminder() {
  if (backupReminderShown) return;
  backupReminderShown = true; // une seule vérification par ouverture de l'application
  setTimeout(() => {
    if (document.body.classList.contains('app-locked') || document.querySelector('dialog[open]') || !backupReminderDue()) return;
    const days = backupAgeDays();
    $('backup-dialog-text').textContent = days === null
      ? 'Vous n’avez encore jamais exporté de sauvegarde. Un fichier de secours protège vos comptes et vos opérations en cas de problème.'
      : `Votre dernière sauvegarde date de ${days} jour${days > 1 ? 's' : ''}. Pensez à en exporter une nouvelle pour protéger vos comptes et vos opérations.`;
    if (typeof $('backup-dialog').showModal === 'function') $('backup-dialog').showModal();
  }, 900);
}
function snoozeBackupReminder() { try { localStorage.setItem(BACKUP_SNOOZE_KEY, new Date(Date.now() + BACKUP_SNOOZE_HOURS * 3600000).toISOString()); } catch (error) { /* ignoré */ } }
$('backup-days').addEventListener('change', event => { state.backupReminderDays = validBackupDays(Number(event.target.value)); saveState(); renderBackupInfo(); });
$('backup-dialog').addEventListener('close', snoozeBackupReminder);
$('backup-later').addEventListener('click', () => $('backup-dialog').close());
$('backup-close').addEventListener('click', () => $('backup-dialog').close());
$('backup-go').addEventListener('click', () => {
  $('backup-dialog').close();
  if (location.hash !== '#admin') location.hash = '#admin'; // le changement d'adresse affiche la page admin
  showView('admin');
  const card = $('backup-card');
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('flash-card'); void card.offsetWidth; card.classList.add('flash-card'); // petit halo pour repérer la commande
});

function unlockApp() { document.body.classList.remove('app-locked'); }
let toastTimer = null;
function notify(text) {
  const toast = $('toast');
  toast.textContent = text;
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 9000);
}
function syncStatus() {
  if (!sync.user) return { level: 'off', text: 'Non connecté' };
  if (sync.error) return { level: 'error', text: 'Erreur de synchronisation' };
  const pending = Object.values(sync.meta).some(meta => meta && meta.pending);
  if (!navigator.onLine) return { level: 'offline', text: IS_WINDOWS ? (pending ? 'Hors ligne · modifications en attente' : 'Hors ligne · données de cet appareil') : 'Hors ligne' };
  if (pending) return { level: 'saving', text: 'Synchronisation…' };
  return { level: 'ok', text: 'Synchronisé' };
}
function updateSyncStatus() {
  const status = syncStatus();
  ['sync-status', 'sync-status-footer', 'admin-sync-status'].forEach(id => {
    const element = $(id);
    if (!element) return;
    element.dataset.level = status.level;
    element.querySelector('.sync-text').textContent = status.text;
  });
  $('admin-user').textContent = sync.user ? sync.user.email : '—';
  const offline = sync.user && !navigator.onLine;
  $('offline-banner').classList.toggle('hidden', !offline);
  $('offline-banner').textContent = IS_WINDOWS
    ? 'Mode hors ligne : vous pouvez consulter et saisir. Vos modifications seront synchronisées au retour du réseau.'
    : 'Hors ligne : sur téléphone, Plata nécessite une connexion. Ne fermez pas l’application, vos modifications seraient perdues.';
  if (sync.user && !sync.ready && !sync.error) {
    showAuth(navigator.onLine ? 'Synchronisation en cours…' : (IS_WINDOWS ? 'Hors ligne et aucune donnée sur cet appareil : connectez-vous une première fois au réseau.' : 'Une connexion Internet est nécessaire sur téléphone.'));
  }
}
window.addEventListener('online', updateSyncStatus);
window.addEventListener('offline', updateSyncStatus);
window.addEventListener('beforeunload', event => {
  // Sur téléphone, rien n'est conservé localement : on prévient si des modifications n'ont pas encore atteint le cloud.
  if (!IS_WINDOWS && Object.values(sync.meta).some(meta => meta && meta.pending)) { event.preventDefault(); event.returnValue = ''; }
});

const AUTH_MESSAGES = {
  unauthorized: 'Ce compte Google n’est pas autorisé à accéder à Plata.',
  'auth/popup-closed-by-user': 'Connexion annulée.',
  'auth/cancelled-popup-request': 'Connexion annulée.',
  'auth/popup-blocked': 'La fenêtre de connexion Google a été bloquée. Ouvrez Plata directement dans Safari (pas depuis une autre application), autorisez les fenêtres surgissantes, puis réessayez.',
  'auth/operation-not-supported-in-this-environment': 'Connexion impossible dans ce navigateur intégré. Ouvrez Plata directement dans Safari, puis réessayez.',
  'auth/network-request-failed': 'Pas de connexion réseau : réessayez une fois en ligne.',
  'auth/unauthorized-domain': 'Ce site n’est pas dans les « domaines autorisés » de Firebase Authentication.'
};
// Téléphone uniquement (Windows reste connecté : le mode hors ligne l'exige).
// sessionStorage disparaît quand l'application est fermée, pas au rechargement : le témoin « plata.session » signifie
// « déverrouillé depuis l'ouverture de l'application ». Une connexion retrouvée sans ce témoin vient d'une session précédente :
//  - avec Face ID activé : on affiche l'écran de verrouillage et on ne charge aucune donnée avant la vérification ;
//  - sans Face ID : on ferme la session Google (reconnexion nécessaire).
const SESSION_KEY = 'plata.session';
function sessionActive() { try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch (error) { return false; } }
function markSession(active) { try { if (active) sessionStorage.setItem(SESSION_KEY, '1'); else sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* stockage de session indisponible */ } }

/* Face ID : clé d'accès (WebAuthn) liée à l'appareil, vérifiée sur place. C'est un verrou local de l'application :
   il protège l'ouverture de Plata, mais la vérification n'est pas faite par un serveur. */
const FACEID_KEY = 'plata.faceid';
const FACEID_LATER_KEY = 'plata.faceid.later';
function faceIdId() { try { return localStorage.getItem(FACEID_KEY) || ''; } catch (error) { return ''; } }
function toBase64(buffer) { let text = ''; new Uint8Array(buffer).forEach(byte => { text += String.fromCharCode(byte); }); return btoa(text); }
function fromBase64(text) { return Uint8Array.from(atob(text), char => char.charCodeAt(0)); }
async function faceIdAvailable() {
  if (IS_WINDOWS) return false;
  try { return !!(window.PublicKeyCredential && navigator.credentials && await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (error) { return false; }
}
async function faceIdRegister() {
  const credential = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'Plata', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'plata', displayName: 'Plata' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000
  } });
  localStorage.setItem(FACEID_KEY, toBase64(credential.rawId));
}
async function faceIdVerify() {
  const assertion = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rpId: location.hostname,
    allowCredentials: [{ type: 'public-key', id: fromBase64(faceIdId()), transports: ['internal'] }],
    userVerification: 'required',
    timeout: 60000
  } });
  // Octet 32 des données d'authentification : bit 0x04 = « utilisateur vérifié » (visage ou code de l'appareil).
  if (!(new Uint8Array(assertion.response.authenticatorData)[32] & 0x04)) throw new Error('not-verified');
}

let closedNotice = '';
let lockedUser = null;
let faceIdAutoTried = false;
function onAuthChange(user, error) {
  if (user && !IS_WINDOWS && !sessionActive()) { // sur Windows la session reste ouverte (mode hors ligne)
    if (faceIdId()) { // verrouillé : rien n'est chargé tant que Face ID n'a pas réussi
      lockedUser = user;
      stopSync();
      sync.user = null;
      state = emptyState();
      showAuth('Plata est verrouillé.', { locked: true });
      updateSyncStatus();
      if (!faceIdAutoTried) { faceIdAutoTried = true; setTimeout(() => unlockWithFaceId({ automatic: true }), 0); } // un seul geste : la fenêtre Face ID s'ouvre d'elle-même
      return;
    }
    closedNotice = 'Vous avez été déconnecté à la fermeture de l’application. Reconnectez-vous pour continuer.';
    cloud.signOut();
    return;
  }
  if (!user) {
    lockedUser = null;
    faceIdAutoTried = false;
    markSession(false);
    stopSync();
    sync.user = null;
    state = emptyState();
    showAuth(error ? (AUTH_MESSAGES[error] || `Connexion impossible (${error}).`) : (closedNotice || 'Connectez-vous avec votre compte Google pour accéder à vos comptes.'), { canSignIn: true });
    closedNotice = '';
    updateSyncStatus();
    refreshFaceIdUi();
    return;
  }
  lockedUser = null;
  sync.user = user;
  showAuth('Synchronisation en cours…');
  startSync();
  updateSyncStatus();
  refreshFaceIdUi();
}
$('sign-in').addEventListener('click', async () => {
  $('sign-in').disabled = true;
  markSession(true); // avant la connexion : le témoin doit exister quand Firebase annonce l'utilisateur
  try { await cloud.signIn(); } catch (error) {
    markSession(false); showAuth(AUTH_MESSAGES[error.code] || `Connexion impossible (${error.code || error.message}).`, { canSignIn: true }); }
});

// Écran de verrouillage : Face ID pour rouvrir, ou déconnexion complète.
let faceIdBusy = false;
async function unlockWithFaceId({ automatic = false } = {}) {
  if (faceIdBusy || !lockedUser) return;
  faceIdBusy = true;
  $('faceid-unlock').disabled = true;
  try {
    await faceIdVerify();
    markSession(true);
    onAuthChange(lockedUser);
  } catch (error) {
    // Lancement automatique refusé par le navigateur (pas de geste de l'utilisateur) : on laisse simplement le bouton.
    const cancelled = error && (error.name === 'NotAllowedError' || error.name === 'AbortError');
    showAuth(automatic ? 'Plata est verrouillé.' : cancelled ? 'Face ID annulé ou non reconnu. Réessayez.' : 'Face ID n’a pas pu être vérifié. Réessayez, ou déconnectez-vous pour vous reconnecter avec Google.', { locked: true });
  } finally { faceIdBusy = false; }
}
$('faceid-unlock').addEventListener('click', () => unlockWithFaceId());
$('faceid-leave').addEventListener('click', () => { cloud.signOut(); });

// Activation / désactivation de Face ID (bandeau après la connexion, et section Administration).
async function refreshFaceIdUi() {
  const available = !!sync.user && await faceIdAvailable();
  const enabled = !!faceIdId();
  let later = false;
  try { later = sessionStorage.getItem(FACEID_LATER_KEY) === '1'; } catch (error) { /* stockage indisponible */ }
  $('faceid-banner').classList.toggle('hidden', !(available && !enabled && !later));
  $('faceid-card').classList.toggle('hidden', !available);
  $('faceid-toggle').textContent = enabled ? 'Désactiver Face ID' : 'Activer Face ID';
  $('faceid-note').textContent = enabled
    ? 'Face ID est activé : à chaque ouverture de Plata sur ce téléphone, il vous est demandé à la place du mot de passe Google. C’est un verrou local à l’application.'
    : 'Désactivé : à la fermeture de l’application, vous êtes déconnecté et devez vous reconnecter avec Google.';
}
async function toggleFaceId() {
  try {
    if (faceIdId()) { localStorage.removeItem(FACEID_KEY); notify('Face ID désactivé.'); }
    else { await faceIdRegister(); notify('Face ID activé.'); }
  } catch (error) {
    notify('Face ID n’a pas pu être activé.');
  }
  refreshFaceIdUi();
}
$('faceid-enable').addEventListener('click', toggleFaceId);
$('faceid-toggle').addEventListener('click', toggleFaceId);
$('faceid-later').addEventListener('click', () => {
  try { sessionStorage.setItem(FACEID_LATER_KEY, '1'); } catch (error) { /* stockage indisponible */ }
  refreshFaceIdUi();
});
// Mode sombre : choix mémorisé sur cet appareil (localStorage), appliqué très tôt par un petit script dans index.html.
function applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101411' : '#f6f7f4');
  const toggle = $('theme-toggle');
  toggle.setAttribute('aria-pressed', String(dark));
  const label = dark ? 'Revenir au mode clair' : 'Activer le mode sombre';
  toggle.title = label; toggle.setAttribute('aria-label', label);
  toggle.querySelector('.theme-label').textContent = dark ? 'Mode clair' : 'Mode sombre';
}
applyTheme((() => { try { return localStorage.getItem('plata.theme') === 'dark'; } catch { return false; } })());
$('theme-toggle').addEventListener('click', () => {
  const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
  applyTheme(dark);
  try { localStorage.setItem('plata.theme', dark ? 'dark' : 'light'); } catch { /* stockage indisponible : le choix vaut pour cette session */ }
});
$('sign-out').addEventListener('click', () => {
  if (confirm('Se déconnecter de Plata ?')) cloud.signOut();
});

// Sauvegardes : export JSON (complet) et CSV (opérations), import JSON (restauration).
function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const todayStamp = () => new Date().toISOString().slice(0, 10);
function exportJson() {
  const data = {
    application: 'Plata', format: 1, exportedAt: new Date().toISOString(),
    accounts: state.accounts.map(({ order, ...account }) => account),
    operations: state.operations, categories: state.categories, places: state.places
  };
  download(`plata-sauvegarde-${todayStamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
  state.lastBackupAt = new Date().toISOString(); saveState(); renderBackupInfo();
  notify(`Sauvegarde exportée : ${state.accounts.length} compte(s), ${state.operations.length} opération(s).`);
}
function exportCsv() {
  const cell = value => { const text = String(value ?? ''); return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
  const header = ['Date', 'Type', 'Libellé', 'Montant', 'Sens', 'Compte', 'Compte destinataire', 'Catégorie', 'Lieu', 'Statut', 'Frais remboursable'];
  const rows = [...state.operations].sort((a, b) => a.date.localeCompare(b.date)).map(operation => [
    operation.date, (TYPE_INFO[operation.type] || TYPE_INFO.card).label, operation.title,
    Number(operation.amount).toFixed(2).replace('.', ','),
    operation.type === 'income' ? 'Entrée' : isInternal(operation) ? 'Mouvement interne' : 'Sortie',
    accountName(operation.accountId), isInternal(operation) && operation.destinationAccountId ? accountName(operation.destinationAccountId) : '',
    isInternal(operation) ? '' : operation.category || '', operation.place || '',
    operation.status === 'realized' ? 'Réalisée' : 'Prévue', operation.reimbursable ? 'Oui' : ''
  ]);
  // BOM + séparateur « ; » : s'ouvre directement dans Excel en français.
  download(`plata-operations-${todayStamp()}.csv`, '﻿' + [header, ...rows].map(row => row.map(cell).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  notify(`${rows.length} opération(s) exportée(s) en CSV.`);
}
async function importJson(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (error) { alert('Ce fichier n’est pas une sauvegarde Plata valide (JSON illisible).'); return; }
  const valid = data && Array.isArray(data.accounts) && Array.isArray(data.operations)
    && data.accounts.every(account => account && account.id && account.name)
    && data.operations.every(operation => operation && operation.id && operation.type && operation.date && operation.accountId && Number.isFinite(Number(operation.amount)));
  if (!valid) { alert('Ce fichier n’est pas une sauvegarde Plata valide.'); return; }
  const incoming = normalizeState(data);
  if (!confirm(`Restaurer cette sauvegarde ?\n\nElle REMPLACE toutes les données actuelles (${state.accounts.length} compte(s), ${state.operations.length} opération(s)) par ${incoming.accounts.length} compte(s) et ${incoming.operations.length} opération(s).\n\nPensez à exporter une sauvegarde de l’état actuel avant.`)) return;
  state.accounts = incoming.accounts; state.operations = incoming.operations; state.categories = incoming.categories; state.places = incoming.places;
  viewAccountId = ''; viewOverride = false;
  saveState(); render();
  notify('Sauvegarde restaurée.');
}
$('export-json').addEventListener('click', exportJson);
$('export-csv').addEventListener('click', exportCsv);
$('import-json').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; if (file) importJson(file); });

/* ---------- Statistiques : dépenses par catégorie, mois affiché comparé au mois précédent ---------- */
function expensesByCategory(monthKey) {
  const totals = new Map();
  visibleOperations().forEach(operation => {
    if (isInternal(operation) || operation.type === 'income' || !operation.date.startsWith(monthKey)) return;
    const name = operation.category || 'Sans catégorie';
    totals.set(name, (totals.get(name) || 0) + Number(operation.amount));
  });
  return totals;
}
function renderStats() {
  const previousDate = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() - 1, 1);
  const current = expensesByCategory(toMonthKey(displayedMonth));
  const previous = expensesByCategory(toMonthKey(previousDate));
  const total = map => [...map.values()].reduce((sum, value) => sum + value, 0);
  const currentTotal = total(current); const previousTotal = total(previous);
  const currentLabel = monthFormatter.format(displayedMonth); const previousLabel = monthFormatter.format(previousDate);
  $('stats-badge').textContent = currentLabel;
  $('legend-current').textContent = currentLabel;
  $('legend-previous').textContent = previousLabel;
  const empty = currentTotal === 0 && previousTotal === 0;
  $('stats-intro').textContent = empty ? 'Aucune dépense ce mois-ci ni le mois précédent.'
    : `Dépenses prévues et réalisées : ${money(currentTotal)} en ${currentLabel}, ${money(previousTotal)} le mois précédent${Math.abs(currentTotal - previousTotal) < 0.005 && previousTotal > 0 ? ' (identique)' : previousTotal > 0 ? ` (${currentTotal >= previousTotal ? '+' : '−'}${money(Math.abs(currentTotal - previousTotal))}, ${currentTotal >= previousTotal ? '+' : '−'}${Math.round(Math.abs(currentTotal - previousTotal) / previousTotal * 100)} %)` : ''}.`;
  document.querySelector('.stats-legend').classList.toggle('hidden', empty);
  const names = [...new Set([...current.keys(), ...previous.keys()])]
    .sort((a, b) => (current.get(b) || 0) - (current.get(a) || 0) || (previous.get(b) || 0) - (previous.get(a) || 0));
  const rows = names.slice(0, 8).map(name => ({ name, now: current.get(name) || 0, before: previous.get(name) || 0 }));
  if (names.length > 8) {
    const rest = names.slice(8);
    rows.push({ name: `Autres catégories (${rest.length})`, now: rest.reduce((sum, name) => sum + (current.get(name) || 0), 0), before: rest.reduce((sum, name) => sum + (previous.get(name) || 0), 0) });
  }
  const scale = Math.max(1, ...rows.map(row => Math.max(row.now, row.before)));
  const width = value => value > 0 ? Math.max(2, Math.round(value / scale * 100)) : 0;
  $('stats-list').innerHTML = rows.map(row => {
    const diff = row.now - row.before;
    const delta = row.before === 0 && row.now > 0 ? ['new', 'nouveau'] : Math.abs(diff) < 0.005 ? ['same', 'stable'] : diff > 0 ? ['up', `▲ +${money(diff)}`] : ['down', `▼ −${money(-diff)}`];
    return `<div class="stats-row"><div class="stats-name"><strong>${escapeHTML(row.name)}</strong><span class="stats-delta ${delta[0]}">${escapeHTML(delta[1])}</span></div><div class="bar-line"><div class="bar current" style="width:${width(row.now)}%"></div><em>${money(row.now)}</em></div><div class="bar-line"><div class="bar previous" style="width:${width(row.before)}%"></div><em>${money(row.before)}</em></div></div>`;
  }).join('');
}

/* ---------- Note de frais : dépenses « Frais remboursable » du mois, tous comptes confondus ---------- */
function renderExpenses() {
  const monthKey = toMonthKey(displayedMonth);
  const label = monthFormatter.format(displayedMonth);
  const items = state.operations.filter(operation => operation.reimbursable === true && !isInternal(operation) && operation.type !== 'income' && operation.date.startsWith(monthKey))
    .sort((a, b) => a.date.localeCompare(b.date));
  const total = items.reduce((sum, operation) => sum + Number(operation.amount), 0);
  $('expenses-month-label').textContent = label;
  $('expenses-badge').textContent = `${items.length} frais`;
  $('expenses-total').textContent = money(total);
  const planned = items.filter(operation => operation.status !== 'realized').length;
  $('expenses-intro').textContent = items.length
    ? `${items.length} dépense${items.length > 1 ? 's' : ''} à reporter sur la note de frais de ${label}${planned ? ` (dont ${planned} pas encore réalisée${planned > 1 ? 's' : ''})` : ''}.`
    : `Aucun frais remboursable en ${label}. Cochez « Frais remboursable » à la saisie d’une dépense pour la retrouver ici.`;
  $('expenses-list').innerHTML = items.map(operation => {
    const id = escapeHTML(operation.id);
    return `<article class="expense-row"><time datetime="${escapeHTML(operation.date)}">${escapeHTML(dateFormatter.format(operationDate(operation)))}</time><div class="expense-name"><strong>${escapeHTML(operation.title)}</strong><span>${escapeHTML([operation.category, operation.place, accountName(operation.accountId)].filter(Boolean).join(' · '))}</span></div><span class="expense-status${operation.status === 'realized' ? ' realized' : ''}">${operation.status === 'realized' ? '✓ Réalisée' : '◷ Prévue'}</span><strong class="expense-amount">${money(Number(operation.amount))}</strong><button class="row-button edit-button" type="button" data-edit="${id}" title="Modifier" aria-label="Modifier ${escapeHTML(operation.title)}">✎</button></article>`;
  }).join('');
  const byCategory = new Map();
  items.forEach(operation => { const name = operation.category || 'Sans catégorie'; byCategory.set(name, (byCategory.get(name) || 0) + Number(operation.amount)); });
  $('expenses-categories').innerHTML = byCategory.size > 1
    ? `<p class="eyebrow">PAR CATÉGORIE</p>${[...byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([name, value]) => `<div class="expenses-category"><span>${escapeHTML(name)}</span><strong>${money(value)}</strong></div>`).join('')}`
    : '';
}

/* ---------- Opérations récurrentes (séries) ---------- */
const pad2 = number => String(number).padStart(2, '0');
function seriesList() {
  const map = new Map();
  state.operations.forEach(operation => { if (operation.seriesId) { if (!map.has(operation.seriesId)) map.set(operation.seriesId, []); map.get(operation.seriesId).push(operation); } });
  return [...map.entries()].map(([id, operations]) => ({ id, operations: operations.sort((a, b) => a.date.localeCompare(b.date)) }))
    .sort((a, b) => seriesReference(a.operations).title.localeCompare(seriesReference(b.operations).title, 'fr'));
}
// Opération de référence d'une série : la prochaine à venir, sinon la dernière.
function seriesReference(operations) {
  return operations.find(operation => operation.status !== 'realized') || operations[operations.length - 1];
}
// Opérations qui reviennent sur au moins 3 mois (même type, compte et libellé) sans appartenir à une série.
let detectedCache = [];
function detectedKey(operation) { return `${operation.type}|${operation.accountId}|${foldText(operation.title)}`; }
function detectedList() {
  const groups = new Map();
  state.operations.forEach(operation => {
    if (operation.seriesId || !operation.title) return;
    const key = detectedKey(operation);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(operation);
  });
  const dismissed = new Set(state.dismissedRecurring || []);
  return [...groups.entries()].filter(([key]) => !dismissed.has(key)).map(([, operations]) => operations).filter(operations => new Set(operations.map(operation => operation.date.slice(0, 7))).size >= 3)
    .map(operations => operations.sort((a, b) => a.date.localeCompare(b.date))).sort((a, b) => b.length - a.length);
}
function seriesCardHTML(operations, action) {
  const ref = seriesReference(operations);
  const info = TYPE_INFO[ref.type] || TYPE_INFO.card;
  const amounts = operations.map(operation => Number(operation.amount));
  const variable = Math.min(...amounts) !== Math.max(...amounts);
  const realized = operations.filter(operation => operation.status === 'realized').length;
  const detail = [info.label, accountName(ref.accountId), isInternal(ref) ? '' : ref.category, ref.place].filter(Boolean).map(escapeHTML).join(' · ');
  const first = dateFormatter.format(operationDate(operations[0])); const last = dateFormatter.format(operationDate(operations[operations.length - 1]));
  return `<article class="series-card${COLOR_CLASSES[ref.color] ? ` ${COLOR_CLASSES[ref.color]}` : ''}"><div class="series-head"><strong>${escapeHTML(ref.title)}</strong><span class="series-amount">${ref.type === 'income' ? '+' : '−'}${money(Number(ref.amount))}</span></div><div class="series-meta">${detail}</div><div class="series-meta">${operations.length} occurrences · du ${escapeHTML(first)} au ${escapeHTML(last)} · ${realized} réalisée${realized > 1 ? 's' : ''}, ${operations.length - realized} prévue${operations.length - realized > 1 ? 's' : ''}${variable ? ` · montants variables (${money(Math.min(...amounts))} à ${money(Math.max(...amounts))})` : ''}</div><div class="series-actions-row">${action}</div></article>`;
}
function renderRecurring() {
  const list = seriesList();
  $('recurring-series').innerHTML = list.length
    ? list.map(series => seriesCardHTML(series.operations, `<button class="button button-primary" type="button" data-edit-series="${escapeHTML(series.id)}">Modifier la série</button>`)).join('')
    : '<p class="series-empty">Aucune série pour le moment. Créez-en une avec « Créer plusieurs occurrences mensuelles » dans une opération, ou à partir des récurrences détectées ci-dessous.</p>';
  detectedCache = detectedList();
  $('recurring-detected').innerHTML = detectedCache.length
    ? detectedCache.map((operations, index) => seriesCardHTML(operations, `<button class="button button-secondary" type="button" data-make-series="${index}">Créer la série</button><button class="button button-danger-soft" type="button" data-dismiss-detected="${index}" title="Retirer cette proposition de la liste">Supprimer</button>`)).join('')
    : '<p class="series-empty">Aucune récurrence détectée.</p>';
  const hidden = (state.dismissedRecurring || []).length;
  $('recurring-restore-row').classList.toggle('hidden', !hidden);
  $('recurring-restore-text').textContent = `${hidden} proposition${hidden > 1 ? 's' : ''} supprimée${hidden > 1 ? 's' : ''}.`;
}
let editingSeriesId = null;
function openSeriesDialog(id) {
  const operations = state.operations.filter(operation => operation.seriesId === id).sort((a, b) => a.date.localeCompare(b.date));
  if (!operations.length) return;
  editingSeriesId = id;
  const ref = seriesReference(operations);
  const internal = isInternal(ref);
  const planned = operations.filter(operation => operation.status !== 'realized').length;
  $('series-summary').textContent = `${operations.length} occurrences (${operations.length - planned} réalisée${operations.length - planned > 1 ? 's' : ''}, ${planned} prévue${planned > 1 ? 's' : ''}) · ${(TYPE_INFO[ref.type] || TYPE_INFO.card).label} · ${accountName(ref.accountId)}`;
  $('series-title').value = ref.title;
  $('series-amount').value = Number(ref.amount);
  $('series-day').value = Number(ref.date.slice(8, 10));
  const categories = ref.category && !internal && !state.categories.some(name => sameName(name, ref.category)) ? [...state.categories, ref.category].sort(compareNames) : [...state.categories].sort(compareNames);
  $('series-category').innerHTML = categories.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  $('series-category').value = ref.category || '';
  const places = ref.place && !state.places.some(name => sameName(name, ref.place)) ? [...state.places, ref.place] : state.places;
  $('series-place').innerHTML = '<option value="">— Aucun lieu —</option>' + places.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  $('series-place').value = ref.place || '';
  $('series-category-field').classList.toggle('hidden', internal);
  $('series-place-field').classList.toggle('hidden', internal);
  const colorInput = document.querySelector(`input[name="series-color"][value="${COLOR_CLASSES[ref.color] ? ref.color : ''}"]`);
  if (colorInput) colorInput.checked = true;
  $('series-scope').value = planned ? 'planned' : 'all';
  $('series-extend').value = 0;
  $('series-delete-planned').disabled = planned === 0;
  $('series-dialog').showModal();
}
function submitSeries(event) {
  event.preventDefault();
  const operations = state.operations.filter(operation => operation.seriesId === editingSeriesId).sort((a, b) => a.date.localeCompare(b.date));
  if (!operations.length) { $('series-dialog').close(); return; }
  const ref = seriesReference(operations);
  const internal = isInternal(ref);
  const title = $('series-title').value.trim();
  const amount = Math.round(Number($('series-amount').value) * 100) / 100;
  const day = Number($('series-day').value);
  const extend = Math.max(0, Math.min(60, Math.floor(Number($('series-extend').value) || 0)));
  if (!title || !(amount > 0) || ($('series-day').value !== '' && !(day >= 1 && day <= 31))) { alert('Vérifiez le libellé, le montant (supérieur à 0) et le jour du mois (1 à 31).'); return; }
  const category = internal ? ref.category : $('series-category').value;
  const place = internal ? '' : $('series-place').value;
  const color = (document.querySelector('input[name="series-color"]:checked') || {}).value || '';
  const targets = $('series-scope').value === 'all' ? operations : operations.filter(operation => operation.status !== 'realized');
  targets.forEach(operation => {
    Object.assign(operation, { title, amount, category, color });
    if (!internal) operation.place = place;
    if (day >= 1) {
      const [year, month] = operation.date.split('-').map(Number);
      operation.date = `${year}-${pad2(month)}-${pad2(Math.min(day, new Date(year, month, 0).getDate()))}`;
    }
  });
  if (extend > 0) {
    const last = [...operations].sort((a, b) => a.date.localeCompare(b.date))[operations.length - 1];
    for (let index = 1; index <= extend; index += 1) {
      let date = addMonths(last.date, index);
      if (day >= 1) { const [year, month] = date.split('-').map(Number); date = `${year}-${pad2(month)}-${pad2(Math.min(day, new Date(year, month, 0).getDate()))}`; }
      state.operations.push({ id: makeId(), type: ref.type, amount, accountId: ref.accountId, destinationAccountId: ref.destinationAccountId || null, category, place, title, color, date, status: 'planned', seriesId: editingSeriesId });
    }
  }
  saveState(); $('series-dialog').close(); render();
  notify(`Série « ${title} » mise à jour : ${targets.length} occurrence${targets.length > 1 ? 's' : ''} modifiée${targets.length > 1 ? 's' : ''}${extend ? `, ${extend} ajoutée${extend > 1 ? 's' : ''}` : ''}.`);
}
$('recurring-series').addEventListener('click', event => { const button = event.target.closest('[data-edit-series]'); if (button) openSeriesDialog(button.dataset.editSeries); });
$('recurring-detected').addEventListener('click', event => {
  const button = event.target.closest('[data-make-series]');
  const operations = button && detectedCache[Number(button.dataset.makeSeries)];
  if (!operations) return;
  const id = makeId();
  operations.forEach(operation => { operation.seriesId = id; });
  saveState(); render(); notify(`Série « ${operations[0].title} » créée (${operations.length} occurrences).`);
});
$('recurring-detected').addEventListener('click', event => {
  const button = event.target.closest('[data-dismiss-detected]');
  const operations = button && detectedCache[Number(button.dataset.dismissDetected)];
  if (!operations) return;
  state.dismissedRecurring = [...new Set([...(state.dismissedRecurring || []), detectedKey(operations[0])])];
  saveState(); render(); notify(`Proposition « ${operations[0].title} » supprimée. Aucune opération n’a été touchée.`);
});
$('recurring-restore').addEventListener('click', () => { state.dismissedRecurring = []; saveState(); render(); });
$('series-form').addEventListener('submit', submitSeries);
['close-series', 'cancel-series'].forEach(id => $(id).addEventListener('click', () => $('series-dialog').close()));
$('series-delete-planned').addEventListener('click', () => {
  const planned = state.operations.filter(operation => operation.seriesId === editingSeriesId && operation.status !== 'realized');
  if (!planned.length || !confirm(`Supprimer les ${planned.length} occurrence(s) prévue(s) de cette série ? Les opérations réalisées sont conservées.`)) return;
  const ids = new Set(planned.map(operation => operation.id));
  state.operations = state.operations.filter(operation => !ids.has(operation.id));
  saveState(); $('series-dialog').close(); render();
  notify(`${planned.length} occurrence(s) prévue(s) supprimée(s).`);
});
$('series-detach').addEventListener('click', () => {
  const operations = state.operations.filter(operation => operation.seriesId === editingSeriesId);
  if (!operations.length || !confirm('Dissoudre la série ? Toutes les opérations sont conservées mais ne sont plus reliées entre elles.')) return;
  operations.forEach(operation => { operation.seriesId = null; });
  saveState(); $('series-dialog').close(); render();
});

/* ---------- Démarrage ---------- */
showView(viewFromHash());
if (!cloud) {
  showAuth('Le module de connexion n’a pas pu être chargé. Vérifiez votre connexion et rechargez la page.');
} else {
  cloud.init({ persistent: IS_WINDOWS });
  cloud.onAuth(onAuthChange);
}
// Mode hors ligne : uniquement sur Windows. Sur téléphone, le service worker ne met rien en cache.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register(IS_WINDOWS ? './sw.js?offline=1' : './sw.js').catch(error => console.warn('Service worker non enregistré.', error)));
}
